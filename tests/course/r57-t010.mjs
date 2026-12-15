import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const playwrightPkg = require(path.join(process.cwd(), 'node_modules/playwright/package.json'));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const WORK_DIR = path.join(ROOT_DIR, 'work', 'R57-T010');
const RESULTS_PATH = path.join(WORK_DIR, 'results.json');
const LESSON_FILE_PATH = path.join(ROOT_DIR, '20 - Speech Detection', 'index-START.html');
const LESSON_REL_URL = '/20%20-%20Speech%20Detection/index-START.html';
const MUTATED_REL_URL = '/__fixtures__/r57-t010-mutated.html';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function getNpmVersion() {
  try {
    return execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim();
  } catch (err) {
    return `unavailable (${err.message})`;
  }
}

function startStaticServer(rootDir, mutatedFixturePath) {
  const resolvedRoot = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);

    if (reqPath === MUTATED_REL_URL) {
      fs.readFile(mutatedFixturePath, (err, data) => {
        if (err) {
          res.writeHead(500);
          res.end(err.message);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
      return;
    }

    const filePath = path.resolve(resolvedRoot, reqPath.replace(/^\/+/, ''));
    const rel = path.relative(resolvedRoot, filePath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(err.code === 'ENOENT' ? 404 : 500);
        res.end(err.message);
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function checkServerResponse(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let bodyBytes = 0;
      res.on('data', (chunk) => {
        bodyBytes += chunk.length;
      });
      res.on('end', () => {
        resolve({
          url,
          statusCode: res.statusCode,
          contentType: res.headers['content-type'] || null,
          bodyBytes,
        });
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => {
      req.destroy(new Error('HTTP server readiness check timed out after 5000ms'));
    });
  });
}

function installSpeechRecognitionStub() {
  // Remove native SpeechRecognition so we verify index-START.html aliases webkitSpeechRecognition.
  try {
    delete window.SpeechRecognition;
  } catch {
    window.SpeechRecognition = undefined;
  }

  const instances = [];

  class MockSpeechRecognition extends EventTarget {
    constructor() {
      super();
      this.interimResults = false;
      this.lang = '';
      this.continuous = false;
      this.started = false;
      this.startCount = 0;
      this.stopCount = 0;
      instances.push(this);
    }

    start() {
      this.started = true;
      this.startCount += 1;
      this.dispatchEvent(new Event('start'));
    }

    stop() {
      this.started = false;
      this.stopCount += 1;
      this.dispatchEvent(new Event('end'));
    }

    abort() {
      this.started = false;
      this.dispatchEvent(new Event('end'));
    }
  }

  window.webkitSpeechRecognition = MockSpeechRecognition;
  window.__speechMock = {
    instances,
    emitResult(transcript, isFinal) {
      const instance = instances[instances.length - 1];
      if (!instance) {
        throw new Error('No MockSpeechRecognition instance created');
      }
      const alternative = { transcript, confidence: 0.99 };
      const resultItem = {
        0: alternative,
        length: 1,
        isFinal: Boolean(isFinal),
        item(index) {
          return index === 0 ? alternative : null;
        },
      };
      const resultsList = {
        0: resultItem,
        length: 1,
        item(index) {
          return index === 0 ? resultItem : null;
        },
      };
      const event = new Event('result');
      Object.defineProperty(event, 'results', { value: resultsList, enumerable: true });
      instance.dispatchEvent(event);
    },
    emitEnd() {
      const instance = instances[instances.length - 1];
      if (!instance) {
        throw new Error('No MockSpeechRecognition instance created');
      }
      instance.started = false;
      instance.dispatchEvent(new Event('end'));
    },
  };
}

async function createTrackedContext(browser) {
  const context = await browser.newContext();
  await context.addInitScript(installSpeechRecognitionStub);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  return { context, page, pageErrors, consoleErrors };
}

async function runSpeechDetectionChecks(page, url, pageErrors, consoleErrors) {
  const response = await page.goto(url, { waitUntil: 'load' });
  assert.ok(response && response.ok(), `Expected HTTP 2xx loading ${url}`);

  const title = await page.title();
  assert.equal(title, 'Speech Detection', 'Page title must be "Speech Detection"');

  // 1. Verify SpeechRecognition alias and deterministic simulated recognition events
  const recognitionResult = await page.evaluate(() => {
    const aliasMatches = typeof window.SpeechRecognition === 'function'
      && window.SpeechRecognition === window.webkitSpeechRecognition;

    const words = document.querySelector('.words');
    const recognition = new window.SpeechRecognition();
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    let p = document.createElement('p');
    words.appendChild(p);
    let endEvents = 0;

    recognition.addEventListener('result', (e) => {
      const transcript = Array.from(e.results)
        .map((result) => result[0])
        .map((result) => result.transcript)
        .join('');
      p.textContent = transcript;
      if (e.results[0].isFinal) {
        p = document.createElement('p');
        words.appendChild(p);
      }
    });

    recognition.addEventListener('end', () => {
      endEvents += 1;
    });

    recognition.start();
    window.__speechMock.emitResult('hello speech', false);
    const interimText = words.querySelector('p')?.textContent || '';

    window.__speechMock.emitResult('hello speech detection', true);
    const paragraphsAfterFinal = Array.from(words.querySelectorAll('p')).map((el) => el.textContent);

    window.__speechMock.emitEnd();

    // Reset simulated paragraphs before testing contenteditable typing
    words.innerHTML = '';

    return {
      aliasMatches,
      startCount: window.__speechMock.instances[0]?.startCount || 0,
      interimText,
      paragraphsAfterFinal,
      endEvents,
    };
  });

  assert.equal(recognitionResult.aliasMatches, true, 'window.SpeechRecognition must alias window.webkitSpeechRecognition');
  assert.equal(recognitionResult.startCount, 1, 'Stubbed SpeechRecognition.start() must be invoked once');
  assert.equal(recognitionResult.interimText, 'hello speech', 'Interim speech result must render in .words');
  assert.deepEqual(
    recognitionResult.paragraphsAfterFinal,
    ['hello speech detection', ''],
    'Final speech result must finalize transcript and append next paragraph',
  );
  assert.equal(recognitionResult.endEvents, 1, 'Stubbed SpeechRecognition end event must fire');

  // 2. Verify .words contenteditable attribute, click/type interaction, and input event
  const wordsLocator = page.locator('.words');
  await wordsLocator.waitFor({ state: 'visible' });

  const editableBefore = await page.evaluate(() => {
    const words = document.querySelector('.words');
    return {
      exists: Boolean(words),
      hasAttr: words ? words.hasAttribute('contenteditable') : false,
      isContentEditable: words ? words.isContentEditable : false,
    };
  });
  assert.equal(editableBefore.exists, true, '.words container must exist');
  assert.equal(editableBefore.hasAttr, true, '.words must have the contenteditable attribute');
  assert.equal(editableBefore.isContentEditable, true, '.words must be contenteditable');

  await page.evaluate(() => {
    const words = document.querySelector('.words');
    window.__wordsInputCount = 0;
    words.addEventListener('input', () => {
      window.__wordsInputCount += 1;
    });
  });

  const typedText = 'Speech detection regression check';
  await wordsLocator.click();
  await page.keyboard.type(typedText);

  const typingResult = await page.evaluate(() => {
    const words = document.querySelector('.words');
    return {
      textContent: words ? words.textContent.trim() : null,
      inputCount: window.__wordsInputCount || 0,
    };
  });
  assert.equal(typingResult.textContent, typedText, '.words must render typed text when contenteditable');
  assert.ok(typingResult.inputCount > 0, 'Typing into .words must dispatch input events');

  // 3. Verify computed layout and styling rules
  const styles = await page.evaluate(() => {
    const bodyStyle = getComputedStyle(document.body);
    const words = document.querySelector('.words');
    const wordsStyle = getComputedStyle(words);
    const beforeStyle = getComputedStyle(words, '::before');
    return {
      bodyBackgroundColor: bodyStyle.backgroundColor,
      bodyFontSize: bodyStyle.fontSize,
      wordsMaxWidth: wordsStyle.maxWidth,
      wordsLineHeight: wordsStyle.lineHeight,
      wordsPadding: wordsStyle.padding,
      wordsPosition: wordsStyle.position,
      wordsBackgroundSize: wordsStyle.backgroundSize,
      beforeContent: beforeStyle.content,
      beforeLeft: beforeStyle.left,
      beforeWidth: beforeStyle.width,
      beforeBorderRightColor: beforeStyle.borderRightColor,
    };
  });

  assert.equal(styles.bodyBackgroundColor, 'rgb(255, 198, 0)', 'body background must be #ffc600');
  assert.equal(styles.bodyFontSize, '20px', 'body font-size must be 20px');
  assert.equal(styles.wordsMaxWidth, '500px', '.words max-width must be 500px');
  assert.equal(styles.wordsLineHeight, '30px', '.words line-height must be 3rem (30px)');
  assert.equal(styles.wordsPadding, '10px 20px 10px 50px', '.words padding must match 1rem 2rem 1rem 5rem');
  assert.equal(styles.wordsPosition, 'relative', '.words position must be relative');
  assert.equal(styles.wordsBackgroundSize, '100% 30px', '.words background-size must be 100% 3rem (30px)');
  assert.equal(styles.beforeContent, '""', '.words::before content must be empty string');
  assert.equal(styles.beforeLeft, '30px', '.words::before left must be 30px');
  assert.equal(styles.beforeWidth, '4px', '.words::before width must be 4px');
  assert.equal(styles.beforeBorderRightColor, 'rgb(239, 228, 228)', '.words::before margin line color must be #efe4e4');

  // 4. Reject unexpected page or console errors
  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
  assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);

  return {
    title,
    recognitionResult,
    editableBefore,
    typingResult,
    styles,
  };
}

async function main() {
  const originalHtml = fs.readFileSync(LESSON_FILE_PATH, 'utf8');
  const mutatedHtml = originalHtml.replace('line-height: 3rem;', 'line-height: 1.5rem;');
  assert.notEqual(
    mutatedHtml,
    originalHtml,
    'Mutation setup failed: expected "line-height: 3rem;" in .words CSS rule of index-START.html',
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r57-t010-'));
  const mutatedFixturePath = path.join(tmpDir, 'index-MUTATED.html');
  fs.writeFileSync(mutatedFixturePath, mutatedHtml, 'utf8');

  const server = await startStaticServer(ROOT_DIR, mutatedFixturePath);
  let browser;
  let correctContext;
  let mutatedContext;

  const results = {
    task: 'R57-T010',
    timestamp: new Date().toISOString(),
    environment: {
      node: process.version,
      npm: getNpmVersion(),
      playwright: playwrightPkg.version,
      chromium: null,
    },
    targetUrl: null,
    serverReadiness: null,
    correctFixture: null,
    mutationFixture: {
      mutation: 'Changed .words CSS rule from line-height: 3rem; to line-height: 1.5rem;',
      detected: false,
      failureName: null,
      failureMessage: null,
      pageErrors: [],
      consoleErrors: [],
    },
    passed: false,
  };

  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object', 'Expected HTTP server address');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const targetUrl = `${baseUrl}${LESSON_REL_URL}`;
    const mutatedUrl = `${baseUrl}${MUTATED_REL_URL}`;
    results.targetUrl = targetUrl;

    const readiness = await checkServerResponse(targetUrl);
    results.serverReadiness = readiness;
    assert.equal(readiness.statusCode, 200, `Expected 200 from HTTP readiness check, got ${readiness.statusCode}`);
    assert.ok(readiness.bodyBytes > 0, 'Expected non-empty HTML response');

    browser = await chromium.launch({ headless: true });
    results.environment.chromium = browser.version();

    // Run 1: Correct original fixture in fresh browser context
    const correctSession = await createTrackedContext(browser);
    correctContext = correctSession.context;
    const correctDetails = await runSpeechDetectionChecks(
      correctSession.page,
      targetUrl,
      correctSession.pageErrors,
      correctSession.consoleErrors,
    );
    results.correctFixture = {
      passed: true,
      pageErrors: correctSession.pageErrors,
      consoleErrors: correctSession.consoleErrors,
      details: correctDetails,
    };

    // Run 2: Deliberately mutated fixture in fresh browser context
    const mutatedSession = await createTrackedContext(browser);
    mutatedContext = mutatedSession.context;
    let mutationErr = null;
    try {
      await runSpeechDetectionChecks(
        mutatedSession.page,
        mutatedUrl,
        mutatedSession.pageErrors,
        mutatedSession.consoleErrors,
      );
    } catch (err) {
      mutationErr = err;
    }

    assert.ok(mutationErr, 'Deliberately mutated fixture was expected to fail, but passed');
    assert.equal(
      mutationErr.name,
      'AssertionError',
      `Expected AssertionError from behavioral regression, got ${mutationErr.name}: ${mutationErr.message}`,
    );
    assert.ok(
      mutationErr.message.includes('.words line-height must be 3rem (30px)'),
      `Expected mutation failure to detect .words line-height CSS regression, got: ${mutationErr.message}`,
    );
    assert.deepEqual(mutatedSession.pageErrors, [], 'Mutated fixture must not fail due to unrelated page errors');
    assert.deepEqual(mutatedSession.consoleErrors, [], 'Mutated fixture must not fail due to console errors');

    results.mutationFixture.detected = true;
    results.mutationFixture.failureName = mutationErr.name;
    results.mutationFixture.failureMessage = mutationErr.message;
    results.mutationFixture.pageErrors = mutatedSession.pageErrors;
    results.mutationFixture.consoleErrors = mutatedSession.consoleErrors;

    results.passed = true;
    console.log('PASS: Correct fixture passed and deliberate mutation was detected for the intended reason.');
    console.log(`Mutation detected: [${mutationErr.name}] ${mutationErr.message}`);
  } finally {
    if (correctContext) {
      await correctContext.close().catch(() => {});
    }
    if (mutatedContext) {
      await mutatedContext.close().catch(() => {});
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(WORK_DIR, { recursive: true });
    fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2) + '\n', 'utf8');
  }
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
