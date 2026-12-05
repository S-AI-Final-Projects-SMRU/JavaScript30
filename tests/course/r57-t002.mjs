import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const playwrightPkg = require(path.join(process.cwd(), 'node_modules/playwright/package.json'));

const ROOT_DIR = process.cwd();
const WORK_DIR = path.join(ROOT_DIR, 'work', 'R57-T002');
const BASELINE_PATH = path.join(WORK_DIR, 'baseline', 'baseline-results.json');
const REGRESSION_JSON_PATH = path.join(WORK_DIR, 'regression-results.json');
const TARGET_REL = '/07%20-%20Array%20Cardio%20Day%202/index-START.html';

const VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 1280, height: 800 },
];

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

async function runViewportCheck(browser, baseUrl, viewport, baselineEntry) {
  const vpLabel = `${viewport.width}x${viewport.height}`;
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    const url = `${baseUrl}${TARGET_REL}`;
    const response = await page.goto(url, { waitUntil: 'load' });
    assert.ok(
      response && response.ok(),
      `[${vpLabel}] Expected successful HTTP response for ${url}, got ${response ? response.status() : 'null'}`
    );

    const actual = await page.evaluate(() => {
      const docEl = document.documentElement;
      const body = document.body;
      const isClippingOverflow = (val) => ['hidden', 'clip'].includes(val);
      const isScrollableOverflow = (val) => ['auto', 'scroll'].includes(val);

      const allBodyElements = Array.from(body.querySelectorAll('*'));
      const visibleElements = allBodyElements
        .filter((el) => {
          const cs = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return (
            cs.display !== 'none' &&
            cs.visibility !== 'hidden' &&
            parseFloat(cs.opacity) > 0 &&
            (r.width > 0 || r.height > 0)
          );
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          return {
            tag: el.tagName.toLowerCase(),
            text: (el.innerText || el.textContent || '').trim(),
            rect: {
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              top: r.top,
              right: r.right,
              bottom: r.bottom,
              left: r.left,
            },
            styles: {
              display: cs.display,
              position: cs.position,
              width: cs.width,
              maxWidth: cs.maxWidth,
              boxSizing: cs.boxSizing,
              overflowX: cs.overflowX,
              overflowY: cs.overflowY,
              whiteSpace: cs.whiteSpace,
            },
            extendsBeyondViewportHorizontally: r.left < 0 || r.right > window.innerWidth,
            selfClippedHorizontally:
              isClippingOverflow(cs.overflowX) && el.scrollWidth > el.clientWidth,
            selfClippedVertically:
              isClippingOverflow(cs.overflowY) && el.scrollHeight > el.clientHeight,
            selfScrollableHorizontally:
              isScrollableOverflow(cs.overflowX) && el.scrollWidth > el.clientWidth,
            selfScrollableVertically:
              isScrollableOverflow(cs.overflowY) && el.scrollHeight > el.clientHeight,
          };
        });

      const interactiveSelector =
        'a[href], button, input, select, textarea, details, summary, [tabindex], [role="button"], [role="link"]';
      const interactiveControls = Array.from(document.querySelectorAll(interactiveSelector)).map(
        (el) => ({
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type') || null,
          role: el.getAttribute('role') || null,
          text: (el.innerText || el.textContent || '').trim(),
        })
      );

      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        clientWidth: docEl.clientWidth,
        scrollWidth: docEl.scrollWidth,
        horizontalOverflow: docEl.scrollWidth > docEl.clientWidth,
        visibleTextOrder: body.innerText.trim(),
        visibleElements,
        clippedElements: visibleElements.filter(
          (item) => item.selfClippedHorizontally || item.selfClippedVertically
        ),
        scrollableElements: visibleElements.filter(
          (item) => item.selfScrollableHorizontally || item.selfScrollableVertically
        ),
        interactiveControlCount: interactiveControls.length,
        interactiveControls,
      };
    });

    const screenshotPath = path.join(WORK_DIR, `regression-${vpLabel}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });

    const baselineObserved = baselineEntry.observed;
    const expectedVisibleSequence = baselineObserved.visibleElements.map((el) => ({
      tag: el.tag,
      text: el.text,
    }));
    const actualVisibleSequence = actual.visibleElements.map((el) => ({
      tag: el.tag,
      text: el.text,
    }));
    const expectedParagraph = expectedVisibleSequence.find((el) => el.tag === 'p');
    const actualParagraph = actualVisibleSequence.find((el) => el.tag === 'p');

    const expected = {
      maxScrollWidth: baselineObserved.clientWidth,
      horizontalOverflow: false,
      anyVisibleElementExtendsBeyondViewportHorizontally: false,
      clippedElementCount: 0,
      paragraphVisibleText: expectedParagraph ? expectedParagraph.text : null,
      visibleContentOrder: expectedVisibleSequence,
      interactiveControlCount: baselineObserved.interactiveControlCount,
      pageErrorCount: 0,
      consoleErrorCount: 0,
    };

    const record = {
      viewport,
      url,
      screenshotPath,
      expected,
      actual: {
        ...actual,
        pageErrors,
        consoleErrors,
      },
      status: 'passed',
      failureReason: null,
    };

    let assertionError = null;
    try {
      assert.equal(
        actual.clientWidth,
        expected.maxScrollWidth,
        `[${vpLabel}] Viewport clientWidth mismatch: expected ${expected.maxScrollWidth} (from baseline), got ${actual.clientWidth}`
      );

      assert.ok(
        actual.scrollWidth <= expected.maxScrollWidth,
        `[${vpLabel}] Horizontal overflow detected: document.documentElement.scrollWidth (${actual.scrollWidth}) > baseline maxScrollWidth (${expected.maxScrollWidth})`
      );

      const extendingElements = actual.visibleElements.filter(
        (el) => el.extendsBeyondViewportHorizontally
      );
      assert.equal(
        extendingElements.length,
        0,
        `[${vpLabel}] Visible element(s) extend beyond viewport horizontally: ${JSON.stringify(extendingElements)}`
      );

      assert.equal(
        actual.clippedElements.length,
        0,
        `[${vpLabel}] Visible element(s) genuinely clipped by container: ${JSON.stringify(actual.clippedElements)}`
      );

      assert.ok(
        actualParagraph && actualParagraph.text === expected.paragraphVisibleText,
        `[${vpLabel}] Expected paragraph "${expected.paragraphVisibleText}" to be visible, got ${JSON.stringify(actualParagraph)}`
      );

      assert.deepEqual(
        actualVisibleSequence,
        expectedVisibleSequence,
        `[${vpLabel}] Visible content order mismatch: expected ${JSON.stringify(expectedVisibleSequence)}, got ${JSON.stringify(actualVisibleSequence)}`
      );

      assert.equal(
        actual.interactiveControlCount,
        expected.interactiveControlCount,
        `[${vpLabel}] Expected ${expected.interactiveControlCount} interactive controls, found ${actual.interactiveControlCount}: ${JSON.stringify(actual.interactiveControls)}`
      );

      assert.equal(
        pageErrors.length,
        0,
        `[${vpLabel}] Unexpected page errors: ${JSON.stringify(pageErrors)}`
      );

      assert.equal(
        consoleErrors.length,
        0,
        `[${vpLabel}] Unexpected console errors: ${JSON.stringify(consoleErrors)}`
      );
    } catch (err) {
      record.status = 'failed';
      record.failureReason = err.message;
      assertionError = err;
    }

    return { record, error: assertionError };
  } finally {
    await context.close();
  }
}

async function main() {
  assert.ok(
    fs.existsSync(BASELINE_PATH),
    `Baseline evidence not found at ${BASELINE_PATH}`
  );
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));

  fs.mkdirSync(WORK_DIR, { recursive: true });
  const server = await startStaticServer(ROOT_DIR);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const targetUrl = `${baseUrl}${TARGET_REL}`;

  let browser;
  let chromiumVersion = null;
  const results = [];
  let serverPreflight = null;
  let runError = null;
  const cleanupErrors = [];

  try {
    serverPreflight = await checkServerResponse(targetUrl);
    assert.equal(
      serverPreflight.statusCode,
      200,
      `Local server preflight failed: expected HTTP 200 for ${targetUrl}, got ${serverPreflight.statusCode}`
    );

    browser = await chromium.launch({ headless: true });
    chromiumVersion = browser.version();

    for (const vp of VIEWPORTS) {
      const baselineEntry = baseline.results.find(
        (entry) =>
          entry.testInput?.viewport?.width === vp.width &&
          entry.testInput?.viewport?.height === vp.height
      );
      assert.ok(
        baselineEntry,
        `Missing baseline entry for viewport ${vp.width}x${vp.height} in ${BASELINE_PATH}`
      );

      const { record, error } = await runViewportCheck(browser, baseUrl, vp, baselineEntry);
      results.push(record);
      if (error) {
        throw error;
      }
    }
  } catch (err) {
    runError = err;
  } finally {
    try {
      if (browser) {
        await browser.close();
      }
    } catch (browserErr) {
      cleanupErrors.push(`browser.close() failed: ${browserErr.message}`);
    } finally {
      try {
        await new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      } catch (serverErr) {
        cleanupErrors.push(`server.close() failed: ${serverErr.message}`);
      }
    }

    const report = {
      timestamp: new Date().toISOString(),
      versions: {
        node: process.version,
        npm: getNpmVersion(),
        playwright: playwrightPkg.version,
        chromium: chromiumVersion,
      },
      baselineReference: path.relative(ROOT_DIR, BASELINE_PATH),
      serverPreflight,
      results,
      cleanupErrors,
      overallStatus: runError || cleanupErrors.length > 0 ? 'failed' : 'passed',
      error: runError ? runError.message : null,
    };
    try {
      fs.writeFileSync(REGRESSION_JSON_PATH, JSON.stringify(report, null, 2));
    } catch (writeErr) {
      const writeMsg = `Failed to write ${REGRESSION_JSON_PATH}: ${writeErr.message}`;
      cleanupErrors.push(writeMsg);
      console.error(writeMsg);
    }
  }

  if (runError || cleanupErrors.length > 0) {
    if (runError) {
      console.error('Test failure:', runError);
    }
    if (cleanupErrors.length > 0) {
      console.error('Cleanup error(s):', cleanupErrors);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `R57-T002 Playwright regression check passed for viewports: ${VIEWPORTS.map((v) => `${v.width}x${v.height}`).join(', ')}`
  );
  console.log(`Evidence written to ${REGRESSION_JSON_PATH}`);
}

main();
