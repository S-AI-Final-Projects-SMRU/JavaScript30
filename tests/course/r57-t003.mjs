import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const lessonDir = path.resolve(__dirname, '../../02 - JS and CSS Clock');

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safeRelPath = reqPath === '/' ? 'index-START.html' : reqPath.replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, safeRelPath);

      if (!fullPath.startsWith(rootDir + path.sep) && fullPath !== rootDir) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      fs.readFile(fullPath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/index-START.html` });
    });
  });
}

async function withFreshPage(browser, fn) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  // Keep unrelated favicon requests deterministic offline
  await page.route('https://fav.farm/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 })
  );

  try {
    await fn(page, { pageErrors, consoleErrors });
    assert.equal(
      pageErrors.length,
      0,
      `Expected no uncaught page errors, got: ${pageErrors.map((e) => e.message).join('; ')}`
    );
  } finally {
    await context.close();
  }
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function assertOnlyExpected404ConsoleErrors(consoleErrors, expect404) {
  const unexpected = consoleErrors.filter((msg) => !msg.includes('status of 404'));
  assert.equal(
    unexpected.length,
    0,
    `Expected no unexpected console errors, got: ${unexpected.join('; ')}`
  );
  if (expect404) {
    assert.ok(consoleErrors.length >= 1, 'Expected at least one 404 resource console error');
  } else {
    assert.equal(
      consoleErrors.length,
      0,
      `Expected 0 console errors, got: ${consoleErrors.join('; ')}`
    );
  }
}

async function getClockState(page) {
  return page.evaluate(() => {
    const htmlStyle = getComputedStyle(document.documentElement);
    const statusEl = document.getElementById('bg-status');
    const statusStyle = statusEl ? getComputedStyle(statusEl) : null;
    const statusRect = statusEl ? statusEl.getBoundingClientRect() : null;
    const retryBtn = document.getElementById('retry-bg-btn');
    const hands = Array.from(document.querySelectorAll('.hand'));

    return {
      hasClock: Boolean(document.querySelector('.clock')),
      hasClockFace: Boolean(document.querySelector('.clock-face')),
      handCount: hands.length,
      handClasses: hands.map((h) => h.className),
      hasBgFallbackClass: document.documentElement.classList.contains('bg-fallback'),
      backgroundColor: htmlStyle.backgroundColor,
      backgroundImage: htmlStyle.backgroundImage,
      fontFamily: htmlStyle.fontFamily,
      statusHidden: statusEl ? statusEl.hidden : null,
      statusDisplay: statusStyle?.display,
      statusRole: statusEl?.getAttribute('role'),
      statusAriaLive: statusEl?.getAttribute('aria-live'),
      statusText: document.getElementById('bg-status-text')?.textContent?.trim() ?? '',
      statusWidth: statusRect?.width ?? 0,
      statusHeight: statusRect?.height ?? 0,
      statusBgColor: statusStyle?.backgroundColor,
      statusTextColor: statusStyle?.color,
      hasRetryButton: Boolean(retryBtn),
      retryButtonDisabled: retryBtn?.disabled ?? null,
    };
  });
}

async function run() {
  const { server, url } = await startStaticServer(lessonDir);
  let browser;
  let testError;

  try {
    browser = await chromium.launch({ headless: true });

    // 1. Healthy loading: clock DOM, sans-serif fallback, background image loaded, no error banner, 0 console/page errors
    await withFreshPage(browser, async (page, { consoleErrors }) => {
      await page.route('https://unsplash.it/**', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 })
      );

      await page.goto(url, { waitUntil: 'load' });
      const state = await getClockState(page);

      assert.equal(state.hasClock, true, 'Expected .clock element');
      assert.equal(state.hasClockFace, true, 'Expected .clock-face element');
      assert.equal(state.handCount, 3, 'Expected 3 .hand elements');
      assert.deepEqual(state.handClasses, [
        'hand hour-hand',
        'hand min-hand',
        'hand second-hand',
      ]);
      assert.equal(state.hasBgFallbackClass, false, 'Expected no bg-fallback class on healthy load');
      assert.equal(state.backgroundColor, 'rgb(1, 141, 237)', 'Expected #018DED background color');
      assert.ok(
        state.backgroundImage.includes('unsplash.it'),
        `Expected backgroundImage to reference unsplash.it, got ${state.backgroundImage}`
      );
      assert.ok(
        state.fontFamily.toLowerCase().includes('sans-serif'),
        `Expected sans-serif font fallback, got ${state.fontFamily}`
      );
      assert.equal(state.statusHidden, true, 'Expected status banner to be hidden on healthy load');
      assert.equal(state.statusDisplay, 'none', 'Expected status banner display: none when hidden');
      assert.equal(state.statusText, '', 'Expected empty status text on healthy load');
      assertOnlyExpected404ConsoleErrors(consoleErrors, false);
    });

    // 2. Failed loading: missing background image triggers readable, accessible fallback + solid #018DED
    await withFreshPage(browser, async (page, { consoleErrors }) => {
      await page.route('https://unsplash.it/**', (route) =>
        route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
      );

      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const el = document.getElementById('bg-status');
        return Boolean(el && !el.hidden);
      });

      const state = await getClockState(page);

      assert.equal(state.hasClock, true, 'Expected .clock to remain rendered');
      assert.equal(state.hasClockFace, true, 'Expected .clock-face to remain rendered');
      assert.equal(state.handCount, 3, 'Expected 3 .hand elements to remain rendered');
      assert.equal(state.hasBgFallbackClass, true, 'Expected bg-fallback class on failed image load');
      assert.equal(state.backgroundColor, 'rgb(1, 141, 237)', 'Expected solid #018DED fallback background');
      assert.equal(state.backgroundImage, 'none', 'Expected failed backgroundImage to clear to none');
      assert.ok(
        state.fontFamily.toLowerCase().includes('sans-serif'),
        `Expected sans-serif font fallback, got ${state.fontFamily}`
      );
      assert.equal(state.statusHidden, false, 'Expected status banner to be visible on error');
      assert.equal(state.statusRole, 'status', 'Expected role="status" on fallback banner');
      assert.equal(state.statusAriaLive, 'polite', 'Expected aria-live="polite" on fallback banner');
      assert.equal(
        state.statusText,
        'Background image unavailable. Showing solid #018DED fallback.',
        'Expected readable fallback status message'
      );
      assert.ok(state.statusWidth > 100 && state.statusHeight > 20, 'Expected visible status banner dimensions');
      assert.equal(state.statusTextColor, 'rgb(255, 255, 255)', 'Expected high-contrast white status text');
      assert.equal(state.hasRetryButton, true, 'Expected Retry background button');
      assert.equal(state.retryButtonDisabled, false, 'Expected Retry button to be enabled after error');
      assertOnlyExpected404ConsoleErrors(consoleErrors, true);
    });

    // 3. Failed retry: clicking Retry background while asset still returns 404 keeps fallback & error visible
    await withFreshPage(browser, async (page, { consoleErrors }) => {
      let requestCount = 0;

      await page.route('https://unsplash.it/**', (route) => {
        requestCount += 1;
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' });
      });

      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const el = document.getElementById('bg-status');
        const btn = document.getElementById('retry-bg-btn');
        return Boolean(el && !el.hidden && btn && !btn.disabled);
      });

      const requestsBeforeRetry = requestCount;
      await page.click('#retry-bg-btn');

      await page.waitForFunction(() => {
        const el = document.getElementById('bg-status');
        const text = document.getElementById('bg-status-text')?.textContent?.trim();
        const btn = document.getElementById('retry-bg-btn');
        return Boolean(
          el &&
            !el.hidden &&
            btn &&
            !btn.disabled &&
            text === 'Background image unavailable. Showing solid #018DED fallback.'
        );
      });

      const afterFailedRetry = await getClockState(page);

      assert.ok(
        requestCount > requestsBeforeRetry,
        `Expected genuine new image request on failed retry (before=${requestsBeforeRetry}, after=${requestCount})`
      );
      assert.equal(afterFailedRetry.hasBgFallbackClass, true, 'Expected bg-fallback class to remain active');
      assert.equal(afterFailedRetry.statusHidden, false, 'Expected error banner to remain visible');
      assert.equal(
        afterFailedRetry.statusText,
        'Background image unavailable. Showing solid #018DED fallback.',
        'Expected fallback error message to remain visible'
      );
      assert.equal(afterFailedRetry.retryButtonDisabled, false, 'Expected retry button to be usable again');
      assert.equal(afterFailedRetry.hasClock, true, 'Expected .clock to remain intact');
      assert.equal(afterFailedRetry.hasClockFace, true, 'Expected .clock-face to remain intact');
      assert.equal(afterFailedRetry.handCount, 3, 'Expected 3 .hand elements to remain intact');
      assertOnlyExpected404ConsoleErrors(consoleErrors, true);
    });

    // 4. Recovery: restoring asset and clicking Retry background fires a genuine Image() request and clears error
    await withFreshPage(browser, async (page, { consoleErrors }) => {
      let shouldFail = true;
      let requestCountAfterRestore = 0;

      await page.route('https://unsplash.it/**', (route) => {
        if (shouldFail) {
          return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' });
        }
        requestCountAfterRestore += 1;
        return route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 });
      });

      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const el = document.getElementById('bg-status');
        return Boolean(el && !el.hidden);
      });

      // Restore the asset and click Retry background
      shouldFail = false;
      await page.click('#retry-bg-btn');

      await page.waitForFunction(() => {
        const el = document.getElementById('bg-status');
        return Boolean(el && el.hidden && !document.documentElement.classList.contains('bg-fallback'));
      });

      const recovered = await getClockState(page);

      assert.ok(
        requestCountAfterRestore >= 1,
        `Expected genuine retry network request after restoring asset, got ${requestCountAfterRestore}`
      );
      assert.equal(recovered.hasBgFallbackClass, false, 'Expected bg-fallback class to be removed on recovery');
      assert.ok(
        recovered.backgroundImage.includes('unsplash.it'),
        `Expected backgroundImage to be restored, got ${recovered.backgroundImage}`
      );
      assert.equal(recovered.statusHidden, true, 'Expected status banner to hide on recovery');
      assert.equal(recovered.statusText, '', 'Expected status text to clear on recovery');
      assert.equal(recovered.retryButtonDisabled, false, 'Expected retry button re-enabled');
      assert.equal(recovered.hasClock, true, 'Expected .clock to remain rendered after recovery');
      assert.equal(recovered.handCount, 3, 'Expected 3 .hand elements after recovery');
      assertOnlyExpected404ConsoleErrors(consoleErrors, true);
    });

    console.log('PASS: tests/course/r57-t003.mjs (all assertions passed)');
  } catch (err) {
    testError = err;
  } finally {
    let cleanupError;
    try {
      await browser?.close();
    } catch (err) {
      cleanupError = err;
    } finally {
      try {
        await closeServer(server);
      } catch (err) {
        cleanupError ??= err;
      }
    }

    if (testError) {
      throw testError;
    }
    if (cleanupError) {
      throw cleanupError;
    }
  }
}

run().catch((err) => {
  console.error('FAIL: tests/course/r57-t003.mjs');
  console.error(err);
  process.exitCode = 1;
});
