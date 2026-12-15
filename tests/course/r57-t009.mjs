import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const WORK_DIR = path.join(ROOT_DIR, 'work', 'R57-T009');
const RESULTS_PATH = path.join(WORK_DIR, 'results.json');
const TARGET_PATH = '/23%20-%20Speech%20Synthesis/index-START.html';

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 360, height: 800 },
];
const REDUCED_MOTION_MODES = ['no-preference', 'reduce'];
const EXPECTED_CONTROLS = [
  { id: 'voices', name: 'voice', tag: 'SELECT' },
  { id: null, name: 'rate', tag: 'INPUT' },
  { id: null, name: 'pitch', tag: 'INPUT' },
  { id: null, name: 'text', tag: 'TEXTAREA' },
  { id: 'stop', name: null, tag: 'BUTTON' },
  { id: 'speak', name: null, tag: 'BUTTON' },
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function startStaticServer(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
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
        res.end(err ? err.message : 'Error');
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

function waitForServerReady(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      res.resume();
      res.on('end', () => {
        if (res.statusCode === 200) {
          resolve({ url, statusCode: res.statusCode });
        } else {
          reject(new Error(`Server readiness check returned HTTP ${res.statusCode}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => {
      req.destroy(new Error('Server readiness check timed out after 5000ms'));
    });
  });
}

async function runConfiguration(browser, baseUrl, viewport, reducedMotion) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion,
  });

  try {
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.addInitScript(() => {
      const mockVoices = [
        { name: 'Mock English US', lang: 'en-US', default: true, localService: true, voiceURI: 'Mock English US' },
        { name: 'Mock English UK', lang: 'en-GB', default: false, localService: true, voiceURI: 'Mock English UK' },
      ];
      const synthStub = {
        speaking: false,
        pending: false,
        paused: false,
        getVoices: () => mockVoices,
        speak: () => {},
        cancel: () => {},
        pause: () => {},
        resume: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      Object.defineProperty(window, 'speechSynthesis', {
        value: synthStub,
        configurable: true,
        writable: true,
      });
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.voiceinator');

    const layoutAndMotion = await page.evaluate(() => {
      const container = document.querySelector('.voiceinator');
      const containerRect = container.getBoundingClientRect();
      const allElements = Array.from(document.querySelectorAll('body, body *'));
      const animatedElements = allElements
        .map((el) => {
          const cs = getComputedStyle(el);
          return {
            tag: el.tagName,
            id: el.id || null,
            animationName: cs.animationName,
            animationDuration: cs.animationDuration,
            transitionDuration: cs.transitionDuration,
          };
        })
        .filter((item) => item.animationName !== 'none' || item.animationDuration !== '0s' || item.transitionDuration !== '0s');

      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        reducedMotionMatches: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        containerRect: {
          left: Math.round(containerRect.left),
          top: Math.round(containerRect.top),
          right: Math.round(containerRect.right),
          bottom: Math.round(containerRect.bottom),
          width: Math.round(containerRect.width),
          height: Math.round(containerRect.height),
        },
        animatedElements,
        runningAnimationsCount: document.getAnimations().length,
        hasSpeechSynthesis: typeof window.speechSynthesis === 'object' && typeof window.speechSynthesis.getVoices === 'function',
        stubbedVoiceCount: window.speechSynthesis.getVoices().length,
      };
    });

    assert.equal(layoutAndMotion.reducedMotionMatches, reducedMotion === 'reduce', 'prefers-reduced-motion media query must match context setting');
    assert.ok(layoutAndMotion.scrollWidth <= layoutAndMotion.innerWidth, `Horizontal overflow detected: scrollWidth=${layoutAndMotion.scrollWidth} > innerWidth=${layoutAndMotion.innerWidth}`);
    assert.equal(layoutAndMotion.animatedElements.length, 0, 'Static lesson page must not introduce CSS animations or transitions');
    assert.equal(layoutAndMotion.runningAnimationsCount, 0, 'Static lesson page must not have running Web Animations');
    assert.equal(layoutAndMotion.hasSpeechSynthesis, true, 'speechSynthesis stub must be present');
    assert.equal(layoutAndMotion.stubbedVoiceCount, 2, 'speechSynthesis.getVoices stub must return 2 mock voices');

    const focusResults = [];
    for (const expected of EXPECTED_CONTROLS) {
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        const container = document.querySelector('.voiceinator');
        const cRect = container.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const outlineWidthPx = parseFloat(cs.outlineWidth) || 0;
        const outlineOffsetPx = parseFloat(cs.outlineOffset) || 0;
        const totalExpand = outlineWidthPx + Math.max(0, outlineOffsetPx);
        return {
          tag: el.tagName,
          id: el.id || null,
          name: el.getAttribute('name'),
          matchesFocusVisible: el.matches(':focus-visible'),
          outlineStyle: cs.outlineStyle,
          outlineWidth: cs.outlineWidth,
          outlineWidthPx,
          outlineColor: cs.outlineColor,
          outlineOffset: cs.outlineOffset,
          inViewport: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
          outlineNotClippedByContainer:
            r.left - totalExpand >= cRect.left &&
            r.right + totalExpand <= cRect.right &&
            r.top - totalExpand >= cRect.top &&
            r.bottom + totalExpand <= cRect.bottom,
        };
      });

      assert.equal(focused.tag, expected.tag, `Expected focused tag ${expected.tag}, got ${focused.tag}`);
      assert.equal(focused.id, expected.id, `Expected focused id ${expected.id}, got ${focused.id}`);
      assert.equal(focused.name, expected.name, `Expected focused name ${expected.name}, got ${focused.name}`);
      assert.equal(focused.matchesFocusVisible, true, `Control ${expected.id || expected.name} must match :focus-visible on Tab`);
      assert.notEqual(focused.outlineStyle, 'none', `Control ${expected.id || expected.name} must have visible outlineStyle`);
      assert.ok(focused.outlineWidthPx >= 2, `Control ${expected.id || expected.name} outlineWidth must be >= 2px (got ${focused.outlineWidth})`);
      assert.equal(focused.outlineColor, 'rgb(26, 26, 26)', `Control ${expected.id || expected.name} outlineColor must be high-contrast #1a1a1a`);
      assert.equal(focused.inViewport, true, `Control ${expected.id || expected.name} must be inside viewport`);
      assert.equal(focused.outlineNotClippedByContainer, true, `Focus outline for ${expected.id || expected.name} must not be clipped by .voiceinator`);

      focusResults.push(focused);
    }

    // Verify all six controls remain usable
    await page.selectOption('#voices', '');
    await page.locator('input[name="rate"]').fill('1.5');
    await page.locator('input[name="pitch"]').fill('1.2');
    await page.locator('textarea[name="text"]').fill('Testing accessible speech controls.');
    await page.click('#stop');
    await page.click('#speak');

    const controlValues = await page.evaluate(() => ({
      voiceValue: document.querySelector('#voices').value,
      rateValue: document.querySelector('input[name="rate"]').value,
      pitchValue: document.querySelector('input[name="pitch"]').value,
      textValue: document.querySelector('textarea[name="text"]').value,
      stopText: document.querySelector('#stop').textContent.trim(),
      speakText: document.querySelector('#speak').textContent.trim(),
    }));

    assert.equal(controlValues.voiceValue, '', '#voices select must remain usable');
    assert.equal(controlValues.rateValue, '1.5', 'rate range input must accept updated value');
    assert.equal(controlValues.pitchValue, '1.2', 'pitch range input must accept updated value');
    assert.equal(controlValues.textValue, 'Testing accessible speech controls.', 'textarea must accept updated text');
    assert.equal(controlValues.stopText, 'Stop!', '#stop button text must be preserved');
    assert.equal(controlValues.speakText, 'Speak', '#speak button text must be preserved');

    let screenshotFile = null;
    if (reducedMotion === 'no-preference') {
      // Focus #speak via keyboard Tab from #stop so the screenshot captures the visible focus ring
      await page.locator('#stop').focus();
      await page.keyboard.press('Tab');
      screenshotFile = `screenshot-${viewport.width}x${viewport.height}.png`;
      await page.screenshot({ path: path.join(WORK_DIR, screenshotFile), fullPage: false });
    }

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);

    return {
      viewport: `${viewport.width}x${viewport.height}`,
      reducedMotion,
      passed: true,
      layoutAndMotion,
      focusResults,
      controlValues,
      screenshotFile,
      consoleErrors,
      pageErrors,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const server = await startStaticServer(ROOT_DIR);
  let browser;

  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}${TARGET_PATH}`;
    const readiness = await waitForServerReady(baseUrl);

    browser = await chromium.launch();
    const runs = [];

    for (const viewport of VIEWPORTS) {
      for (const reducedMotion of REDUCED_MOTION_MODES) {
        const result = await runConfiguration(browser, baseUrl, viewport, reducedMotion);
        runs.push(result);
      }
    }

    const summary = {
      task: 'R57-T009',
      ranAt: new Date().toISOString(),
      target: TARGET_PATH,
      serverReadiness: readiness,
      totalConfigurations: runs.length,
      passedConfigurations: runs.filter((r) => r.passed).length,
      allPassed: runs.every((r) => r.passed),
      runs,
    };

    fs.writeFileSync(RESULTS_PATH, JSON.stringify(summary, null, 2) + '\n');
    console.log(`R57-T009: ${summary.passedConfigurations}/${summary.totalConfigurations} configurations passed.`);
  } finally {
    if (browser) {
      await browser.close();
    }
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error('R57-T009 test failed:', err);
  process.exitCode = 1;
});
