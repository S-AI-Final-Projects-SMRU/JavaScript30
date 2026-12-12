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
const LESSON_DIR = path.join(ROOT_DIR, '10 - Hold Shift and Check Checkboxes');
const WORK_DIR = path.join(ROOT_DIR, 'work', 'R57-T004');
const RESULTS_JSON_PATH = path.join(WORK_DIR, 'regression-results.json');
const TARGET_REL = '/10%20-%20Hold%20Shift%20and%20Check%20Checkboxes/index-START.html';

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 360, height: 800 },
];

const EXPECTED_ITEMS = [
  'This is an inbox layout.',
  'Check one item',
  'Hold down your Shift key',
  'Check a lower item',
  'Everything in between should also be set to checked',
  'Try to do it without any libraries',
  'Just regular JavaScript',
  'Good Luck!',
  "Don't forget to tweet your result!",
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

async function withFreshPage(browser, url, viewport, cleanupErrors, fn) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  const onPageError = (err) => pageErrors.push(err.message);
  const onConsole = (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);

  try {
    const response = await page.goto(url, { waitUntil: 'load' });
    assert.ok(
      response && response.ok(),
      `Expected HTTP 2xx for ${url}, got ${response ? response.status() : 'null'}`
    );
    const result = await fn(page, { pageErrors, consoleErrors });
    assert.equal(
      pageErrors.length,
      0,
      `Expected zero pageerror events, got: ${JSON.stringify(pageErrors)}`
    );
    assert.equal(
      consoleErrors.length,
      0,
      `Expected zero console.error events, got: ${JSON.stringify(consoleErrors)}`
    );
    return { result, pageErrors, consoleErrors };
  } finally {
    try {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
    } catch (offErr) {
      cleanupErrors.push(`page listener detach failed: ${offErr.message}`);
    }
    try {
      await context.close();
    } catch (ctxErr) {
      cleanupErrors.push(`context.close() failed: ${ctxErr.message}`);
    }
  }
}

async function captureBaselineSnapshot(page) {
  return page.evaluate(() => {
    const docEl = document.documentElement;
    const htmlStyle = getComputedStyle(docEl);
    const inbox = document.querySelector('.inbox');
    const inboxStyle = inbox ? getComputedStyle(inbox) : null;
    const items = Array.from(document.querySelectorAll('.inbox .item'));
    const checkboxes = Array.from(document.querySelectorAll('.inbox input[type="checkbox"]'));
    const paragraphs = Array.from(document.querySelectorAll('.inbox p'));

    return {
      innerWidth: window.innerWidth,
      clientWidth: docEl.clientWidth,
      scrollWidth: docEl.scrollWidth,
      horizontalOverflow: docEl.scrollWidth > docEl.clientWidth,
      hasInbox: Boolean(inbox),
      itemCount: items.length,
      checkboxCount: checkboxes.length,
      checkedStates: checkboxes.map((cb) => cb.checked),
      labels: paragraphs.map((p) => p.textContent.trim()),
      htmlBackgroundColor: htmlStyle.backgroundColor,
      inboxMaxWidth: inboxStyle?.maxWidth ?? null,
      inboxBackgroundColor: inboxStyle?.backgroundColor ?? null,
      firstParagraphStyle: paragraphs[0]
        ? {
            backgroundColor: getComputedStyle(paragraphs[0]).backgroundColor,
            textDecorationLine: getComputedStyle(paragraphs[0]).textDecorationLine,
          }
        : null,
    };
  });
}

async function installTestEventCounter(page) {
  await page.evaluate(() => {
    const state = {
      clicks: 0,
      changes: 0,
      perCheckboxChanges: [],
      removers: [],
    };
    const checkboxes = Array.from(document.querySelectorAll('.inbox input[type="checkbox"]'));
    state.perCheckboxChanges = checkboxes.map(() => 0);

    checkboxes.forEach((cb, idx) => {
      const onClick = () => {
        state.clicks += 1;
      };
      const onChange = () => {
        state.changes += 1;
        state.perCheckboxChanges[idx] += 1;
      };
      cb.addEventListener('click', onClick);
      cb.addEventListener('change', onChange);
      state.removers.push(() => {
        cb.removeEventListener('click', onClick);
        cb.removeEventListener('change', onChange);
      });
    });

    window.__r57T004TestCounter = state;
  });
}

async function readTestEventCounter(page) {
  return page.evaluate(() => {
    const s = window.__r57T004TestCounter;
    return s
      ? { clicks: s.clicks, changes: s.changes, perCheckboxChanges: [...s.perCheckboxChanges] }
      : null;
  });
}

async function safeRemoveTestEventCounter(page, cleanupErrors) {
  try {
    if (page.isClosed()) return;
    await page.evaluate(() => {
      const s = window.__r57T004TestCounter;
      if (s && Array.isArray(s.removers)) {
        s.removers.forEach((fn) => fn());
      }
      delete window.__r57T004TestCounter;
    });
  } catch (err) {
    cleanupErrors.push(`removeTestEventCounter() failed: ${err.message}`);
  }
}

async function main() {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const server = await startStaticServer(ROOT_DIR);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const targetUrl = `${baseUrl}${TARGET_REL}`;

  let browser;
  let chromiumVersion = null;
  let serverPreflight = null;
  let baseline = null;
  const results = [];
  const cleanupErrors = [];
  let runError = null;

  try {
    serverPreflight = await checkServerResponse(targetUrl);
    assert.equal(
      serverPreflight.statusCode,
      200,
      `Local server preflight failed: expected HTTP 200 for ${targetUrl}, got ${serverPreflight.statusCode}`
    );

    browser = await chromium.launch({ headless: true });
    chromiumVersion = browser.version();

    // 1. Baseline DOM, CSS, and viewport layout checks (1280x800 and 360x800)
    for (const vp of VIEWPORTS) {
      const vpLabel = `${vp.width}x${vp.height}`;
      const expected = {
        hasInbox: true,
        itemCount: 9,
        checkboxCount: 9,
        checkedStates: Array(9).fill(false),
        labels: EXPECTED_ITEMS,
        htmlBackgroundColor: 'rgb(255, 198, 0)',
        inboxMaxWidth: '400px',
        inboxBackgroundColor: 'rgb(255, 255, 255)',
        horizontalOverflow: false,
        pageErrorCount: 0,
        consoleErrorCount: 0,
      };
      const inputs = { url: targetUrl, viewport: vp, action: 'initial load' };

      let actual = null;
      let screenshotPath = null;
      let pageErrors = [];
      let consoleErrors = [];

      try {
        const res = await withFreshPage(browser, targetUrl, vp, cleanupErrors, async (page) => {
          const snapshot = await captureBaselineSnapshot(page);
          actual = snapshot;
          screenshotPath = path.join(WORK_DIR, `initial-${vpLabel}.png`);
          await page.screenshot({ path: screenshotPath, fullPage: true });

          assert.equal(snapshot.hasInbox, expected.hasInbox, `[${vpLabel}] Expected .inbox container`);
          assert.equal(snapshot.itemCount, expected.itemCount, `[${vpLabel}] Expected 9 .item rows`);
          assert.equal(
            snapshot.checkboxCount,
            expected.checkboxCount,
            `[${vpLabel}] Expected 9 checkboxes`
          );
          assert.deepEqual(
            snapshot.checkedStates,
            expected.checkedStates,
            `[${vpLabel}] Expected all 9 checkboxes initially unchecked`
          );
          assert.deepEqual(
            snapshot.labels,
            expected.labels,
            `[${vpLabel}] Expected starter item labels to match`
          );
          assert.equal(
            snapshot.htmlBackgroundColor,
            expected.htmlBackgroundColor,
            `[${vpLabel}] Expected #ffc600 html background`
          );
          assert.equal(
            snapshot.inboxMaxWidth,
            expected.inboxMaxWidth,
            `[${vpLabel}] Expected .inbox max-width: 400px`
          );
          assert.equal(
            snapshot.inboxBackgroundColor,
            expected.inboxBackgroundColor,
            `[${vpLabel}] Expected .inbox white background`
          );
          assert.equal(
            snapshot.horizontalOverflow,
            expected.horizontalOverflow,
            `[${vpLabel}] Expected no horizontal overflow (scrollWidth=${snapshot.scrollWidth}, clientWidth=${snapshot.clientWidth})`
          );

          return snapshot;
        });

        pageErrors = res.pageErrors;
        consoleErrors = res.consoleErrors;

        if (vp.width === 1280) {
          baseline = res.result;
        }

        results.push({
          name: `baseline-layout-${vpLabel}`,
          source: 'application',
          viewport: vp,
          inputs,
          expected,
          actual,
          screenshotPath: path.relative(ROOT_DIR, screenshotPath),
          pageErrors,
          consoleErrors,
          status: 'passed',
          failureReason: null,
        });
      } catch (err) {
        results.push({
          name: `baseline-layout-${vpLabel}`,
          source: 'application',
          viewport: vp,
          inputs,
          expected,
          actual,
          screenshotPath: screenshotPath ? path.relative(ROOT_DIR, screenshotPath) : null,
          pageErrors,
          consoleErrors,
          status: 'failed',
          failureReason: err.message,
        });
        throw err;
      }
    }

    // 2. Native checkbox behavior, computed CSS, and single-event-per-interaction check
    {
      const inputs = {
        url: targetUrl,
        viewport: VIEWPORTS[0],
        actions: ['click checkbox[0]', 'click checkbox[0]', 'click checkbox[1]', 'Shift+click checkbox[4]'],
      };
      const expected = {
        afterFirstCheck: {
          checked: true,
          backgroundColor: 'rgb(249, 249, 249)',
          textDecorationLine: 'line-through',
          clicks: 1,
          changes: 1,
        },
        afterFirstUncheck: {
          checked: false,
          textDecorationLine: 'none',
          clicks: 2,
          changes: 2,
        },
        afterShiftClick: {
          states: [false, true, false, false, true, false, false, false, false],
          clicks: 4,
          changes: 4,
        },
        pageErrorCount: 0,
        consoleErrorCount: 0,
      };
      let actual = null;
      let pageErrors = [];
      let consoleErrors = [];

      try {
        const res = await withFreshPage(
          browser,
          targetUrl,
          VIEWPORTS[0],
          cleanupErrors,
          async (page) => {
            await installTestEventCounter(page);
            try {
              const checkboxes = page.locator('.inbox input[type="checkbox"]');
              const firstParagraph = page.locator('.inbox .item').nth(0).locator('p');

              await checkboxes.nth(0).click();
              await page.waitForFunction(
                () =>
                  getComputedStyle(document.querySelectorAll('.inbox p')[0]).backgroundColor ===
                  'rgb(249, 249, 249)',
                undefined,
                { timeout: 2000 }
              );

              const afterFirstCheck = {
                checked: await checkboxes.nth(0).isChecked(),
                pStyle: await firstParagraph.evaluate((el) => ({
                  backgroundColor: getComputedStyle(el).backgroundColor,
                  textDecorationLine: getComputedStyle(el).textDecorationLine,
                })),
                counts: await readTestEventCounter(page),
              };

              const checkedScreenshotPath = path.join(WORK_DIR, 'checked-1280x800.png');
              await page.screenshot({ path: checkedScreenshotPath, fullPage: true });

              assert.equal(afterFirstCheck.checked, true, 'Expected checkbox 0 to be checked');
              assert.equal(
                afterFirstCheck.pStyle.backgroundColor,
                expected.afterFirstCheck.backgroundColor,
                'Expected input:checked + p background #F9F9F9'
              );
              assert.equal(
                afterFirstCheck.pStyle.textDecorationLine,
                expected.afterFirstCheck.textDecorationLine,
                'Expected input:checked + p text-decoration line-through'
              );
              assert.equal(afterFirstCheck.counts.clicks, 1, 'Expected exactly 1 click event');
              assert.equal(afterFirstCheck.counts.changes, 1, 'Expected exactly 1 change event');

              await checkboxes.nth(0).click();
              const afterFirstUncheck = {
                checked: await checkboxes.nth(0).isChecked(),
                pDecoration: await firstParagraph.evaluate(
                  (el) => getComputedStyle(el).textDecorationLine
                ),
                counts: await readTestEventCounter(page),
              };

              assert.equal(afterFirstUncheck.checked, false, 'Expected checkbox 0 to be unchecked');
              assert.equal(
                afterFirstUncheck.pDecoration,
                expected.afterFirstUncheck.textDecorationLine,
                'Expected unchecked p text-decoration to revert to none'
              );
              assert.equal(afterFirstUncheck.counts.clicks, 2, 'Expected exactly 2 click events');
              assert.equal(afterFirstUncheck.counts.changes, 2, 'Expected exactly 2 change events');

              await checkboxes.nth(1).click();
              await checkboxes.nth(4).click({ modifiers: ['Shift'] });
              const afterShiftClick = {
                states: await page.evaluate(() =>
                  Array.from(document.querySelectorAll('.inbox input[type="checkbox"]')).map(
                    (cb) => cb.checked
                  )
                ),
                counts: await readTestEventCounter(page),
              };

              assert.deepEqual(
                afterShiftClick.states,
                expected.afterShiftClick.states,
                'Expected starter page Shift+click to toggle only clicked checkboxes without range-checking'
              );
              assert.equal(
                afterShiftClick.counts.clicks,
                4,
                'Expected exactly 1 click event per interaction (4 total)'
              );
              assert.equal(
                afterShiftClick.counts.changes,
                4,
                'Expected exactly 1 change event per interaction (4 total)'
              );

              actual = {
                afterFirstCheck,
                afterFirstUncheck,
                afterShiftClick,
                checkedScreenshotPath: path.relative(ROOT_DIR, checkedScreenshotPath),
              };
              return actual;
            } finally {
              await safeRemoveTestEventCounter(page, cleanupErrors);
            }
          }
        );

        pageErrors = res.pageErrors;
        consoleErrors = res.consoleErrors;

        results.push({
          name: 'native-checkbox-and-single-event',
          source: 'application',
          viewport: VIEWPORTS[0],
          inputs,
          expected,
          actual,
          pageErrors,
          consoleErrors,
          status: 'passed',
          failureReason: null,
        });
      } catch (err) {
        results.push({
          name: 'native-checkbox-and-single-event',
          source: 'application',
          viewport: VIEWPORTS[0],
          inputs,
          expected,
          actual,
          pageErrors,
          consoleErrors,
          status: 'failed',
          failureReason: err.message,
        });
        throw err;
      }
    }

    // 3. Repeated check/uncheck interactions and DOM stability across 3 full cycles
    {
      const cycles = 3;
      const expectedInteractions = cycles * 9 * 2;
      const inputs = {
        url: targetUrl,
        viewport: VIEWPORTS[0],
        cycles,
        interactionsPerCycle: 18,
      };
      const expected = {
        totalClicks: expectedInteractions,
        totalChanges: expectedInteractions,
        perCheckboxChanges: Array(9).fill(cycles * 2),
        itemCount: 9,
        checkboxCount: 9,
        pageErrorCount: 0,
        consoleErrorCount: 0,
      };
      let actual = null;
      let pageErrors = [];
      let consoleErrors = [];

      try {
        const res = await withFreshPage(
          browser,
          targetUrl,
          VIEWPORTS[0],
          cleanupErrors,
          async (page) => {
            await installTestEventCounter(page);
            try {
              const checkboxes = page.locator('.inbox input[type="checkbox"]');

              for (let c = 0; c < cycles; c += 1) {
                for (let i = 0; i < 9; i += 1) {
                  await checkboxes.nth(i).click();
                }
                const allChecked = await page.evaluate(() =>
                  Array.from(document.querySelectorAll('.inbox input[type="checkbox"]')).every(
                    (cb) => cb.checked
                  )
                );
                assert.equal(allChecked, true, `Cycle ${c + 1}: expected all 9 checkboxes checked`);

                for (let i = 0; i < 9; i += 1) {
                  await checkboxes.nth(i).click();
                }
                const allUnchecked = await page.evaluate(() =>
                  Array.from(document.querySelectorAll('.inbox input[type="checkbox"]')).every(
                    (cb) => !cb.checked
                  )
                );
                assert.equal(
                  allUnchecked,
                  true,
                  `Cycle ${c + 1}: expected all 9 checkboxes unchecked`
                );
              }

              const counts = await readTestEventCounter(page);
              const domCounts = await page.evaluate(() => ({
                items: document.querySelectorAll('.inbox .item').length,
                checkboxes: document.querySelectorAll('.inbox input[type="checkbox"]').length,
              }));

              actual = { cycles, expectedInteractions, counts, domCounts };

              assert.equal(
                counts.clicks,
                expected.totalClicks,
                `Expected ${expected.totalClicks} click events, got ${counts.clicks}`
              );
              assert.equal(
                counts.changes,
                expected.totalChanges,
                `Expected ${expected.totalChanges} change events, got ${counts.changes}`
              );
              assert.deepEqual(
                counts.perCheckboxChanges,
                expected.perCheckboxChanges,
                `Expected each checkbox to record ${cycles * 2} change events`
              );
              assert.equal(domCounts.items, expected.itemCount, 'Expected .item count to remain 9');
              assert.equal(
                domCounts.checkboxes,
                expected.checkboxCount,
                'Expected checkbox count to remain 9'
              );

              return actual;
            } finally {
              await safeRemoveTestEventCounter(page, cleanupErrors);
            }
          }
        );

        pageErrors = res.pageErrors;
        consoleErrors = res.consoleErrors;

        results.push({
          name: 'repeated-interactions-dom-stability',
          source: 'application',
          viewport: VIEWPORTS[0],
          inputs,
          expected,
          actual,
          pageErrors,
          consoleErrors,
          status: 'passed',
          failureReason: null,
        });
      } catch (err) {
        results.push({
          name: 'repeated-interactions-dom-stability',
          source: 'application',
          viewport: VIEWPORTS[0],
          inputs,
          expected,
          actual,
          pageErrors,
          consoleErrors,
          status: 'failed',
          failureReason: err.message,
        });
        throw err;
      }
    }

    // 4. Reload lifecycle and fresh browser context isolation
    {
      const inputs = {
        url: targetUrl,
        viewport: VIEWPORTS[0],
        actions: ['click [0, 3, 6]', 'page.reload()', 'click [2]'],
      };
      const expected = {
        checkedStatesAfterReload: Array(9).fill(false),
        itemCountAfterReload: 9,
        clicksAfterReload: 1,
        changesAfterReload: 1,
        pageErrorCount: 0,
        consoleErrorCount: 0,
      };
      let actual = null;
      let pageErrors = [];
      let consoleErrors = [];

      try {
        const res = await withFreshPage(
          browser,
          targetUrl,
          VIEWPORTS[0],
          cleanupErrors,
          async (page) => {
            const checkboxes = page.locator('.inbox input[type="checkbox"]');
            await checkboxes.nth(0).click();
            await checkboxes.nth(3).click();
            await checkboxes.nth(6).click();

            await page.reload({ waitUntil: 'load' });
            const afterReload = await captureBaselineSnapshot(page);

            assert.deepEqual(
              afterReload.checkedStates,
              expected.checkedStatesAfterReload,
              'Expected page.reload() to reset all 9 checkboxes to unchecked'
            );
            assert.equal(
              afterReload.itemCount,
              expected.itemCountAfterReload,
              'Expected 9 .item rows after reload'
            );

            await installTestEventCounter(page);
            try {
              await checkboxes.nth(2).click();
              const countsAfterReload = await readTestEventCounter(page);
              actual = { afterReload, countsAfterReload };

              assert.equal(
                countsAfterReload.clicks,
                expected.clicksAfterReload,
                'Expected 1 click event after reload'
              );
              assert.equal(
                countsAfterReload.changes,
                expected.changesAfterReload,
                'Expected 1 change event after reload'
              );
              return actual;
            } finally {
              await safeRemoveTestEventCounter(page, cleanupErrors);
            }
          }
        );

        pageErrors = res.pageErrors;
        consoleErrors = res.consoleErrors;

        results.push({
          name: 'reload-lifecycle',
          source: 'application',
          viewport: VIEWPORTS[0],
          inputs,
          expected,
          actual,
          pageErrors,
          consoleErrors,
          status: 'passed',
          failureReason: null,
        });
      } catch (err) {
        results.push({
          name: 'reload-lifecycle',
          source: 'application',
          viewport: VIEWPORTS[0],
          inputs,
          expected,
          actual,
          pageErrors,
          consoleErrors,
          status: 'failed',
          failureReason: err.message,
        });
        throw err;
      }
    }

    // 5. Isolated lifecycle harness (test-only experiment; NOT original application behavior)
    {
      const starterHtml = fs.readFileSync(path.join(LESSON_DIR, 'index-START.html'), 'utf8');
      const context = await browser.newContext({ viewport: VIEWPORTS[0] });
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];

      const onPageError = (err) => pageErrors.push(err.message);
      const onConsole = (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      };
      page.on('pageerror', onPageError);
      page.on('console', onConsole);

      const inputs = {
        note: 'Test-only isolated lifecycle harness; index-START.html has no JS initialization lifecycle.',
        viewport: VIEWPORTS[0],
        initCalls: 3,
        clickIndexWhileActive: 0,
        destroyCalls: 1,
        clickIndexAfterDestroy: 1,
        styleToggleCycles: 10,
      };
      const expected = {
        callbacksAfterThreeInitsAndOneClick: 1,
        callbacksAfterDestroyAndClick: 1,
        allStyleToggleCyclesPassed: true,
        domItemCount: 9,
        pageErrorCount: 0,
        consoleErrorCount: 0,
      };
      let actual = null;

      try {
        await page.setContent(starterHtml, { waitUntil: 'domcontentloaded' });

        // Define idempotent initHarnessCheckboxes() & destroyHarnessCheckboxes() using AbortController
        await page.evaluate(() => {
          let controller = null;
          let callbackCount = 0;

          window.destroyHarnessCheckboxes = function destroyHarnessCheckboxes() {
            if (controller) {
              controller.abort();
              controller = null;
            }
          };

          window.initHarnessCheckboxes = function initHarnessCheckboxes() {
            // Idempotent: abort any prior listener registration before attaching
            window.destroyHarnessCheckboxes();
            controller = new AbortController();
            const checkboxes = document.querySelectorAll('.inbox input[type="checkbox"]');
            checkboxes.forEach((cb) => {
              cb.addEventListener(
                'click',
                () => {
                  callbackCount += 1;
                },
                { signal: controller.signal }
              );
            });
          };

          window.getHarnessCallbackCount = function getHarnessCallbackCount() {
            return callbackCount;
          };
        });

        try {
          // Call init() three times
          await page.evaluate(() => {
            window.initHarnessCheckboxes();
            window.initHarnessCheckboxes();
            window.initHarnessCheckboxes();
          });

          // Trigger one click -> expect exactly 1 callback execution
          await page.locator('.inbox input[type="checkbox"]').nth(0).click();
          const callbacksAfterInitAndClick = await page.evaluate(() =>
            window.getHarnessCallbackCount()
          );
          assert.equal(
            callbacksAfterInitAndClick,
            expected.callbacksAfterThreeInitsAndOneClick,
            `Expected exactly 1 callback after 3 init() calls and 1 click, got ${callbacksAfterInitAndClick}`
          );

          // Call destroy() and trigger another click -> expect 0 additional callbacks
          await page.evaluate(() => {
            window.destroyHarnessCheckboxes();
          });
          await page.locator('.inbox input[type="checkbox"]').nth(1).click();
          const callbacksAfterDestroyAndClick = await page.evaluate(() =>
            window.getHarnessCallbackCount()
          );
          assert.equal(
            callbacksAfterDestroyAndClick,
            expected.callbacksAfterDestroyAndClick,
            `Expected zero additional callbacks after destroy(), got ${callbacksAfterDestroyAndClick}`
          );

          // Repeated CSS style toggle verification in isolated harness
          const styleToggleResult = await page.evaluate(() => {
            const checkboxes = Array.from(document.querySelectorAll('.inbox input[type="checkbox"]'));
            const paragraphs = Array.from(document.querySelectorAll('.inbox p'));
            const toggleCycles = 10;
            const observed = [];

            for (let i = 0; i < toggleCycles; i += 1) {
              checkboxes.forEach((cb) => {
                cb.checked = true;
              });
              const allLineThrough = paragraphs.every(
                (p) => getComputedStyle(p).textDecorationLine === 'line-through'
              );
              checkboxes.forEach((cb) => {
                cb.checked = false;
              });
              const allNone = paragraphs.every(
                (p) => getComputedStyle(p).textDecorationLine === 'none'
              );
              observed.push(allLineThrough && allNone);
            }

            return {
              toggleCycles,
              allCyclesPassed: observed.every(Boolean),
              domItemCount: document.querySelectorAll('.inbox .item').length,
            };
          });

          actual = {
            callbacksAfterInitAndClick,
            callbacksAfterDestroyAndClick,
            ...styleToggleResult,
          };

          assert.equal(
            styleToggleResult.allCyclesPassed,
            expected.allStyleToggleCyclesPassed,
            'Expected isolated harness CSS toggle cycles to apply and revert line-through cleanly'
          );
          assert.equal(
            styleToggleResult.domItemCount,
            expected.domItemCount,
            'Expected 9 items in isolated harness'
          );
          assert.equal(
            pageErrors.length,
            0,
            `Expected zero pageerror events in isolated harness, got: ${JSON.stringify(pageErrors)}`
          );
          assert.equal(
            consoleErrors.length,
            0,
            `Expected zero console.error events in isolated harness, got: ${JSON.stringify(consoleErrors)}`
          );

          results.push({
            name: 'isolated-harness-lifecycle-and-style-toggles',
            source: 'isolated-harness',
            viewport: VIEWPORTS[0],
            inputs,
            expected,
            actual,
            pageErrors,
            consoleErrors,
            status: 'passed',
            failureReason: null,
          });
        } finally {
          try {
            if (!page.isClosed()) {
              await page.evaluate(() => {
                if (typeof window.destroyHarnessCheckboxes === 'function') {
                  window.destroyHarnessCheckboxes();
                }
                delete window.initHarnessCheckboxes;
                delete window.destroyHarnessCheckboxes;
                delete window.getHarnessCallbackCount;
              });
            }
          } catch (harnessCleanupErr) {
            cleanupErrors.push(`isolated harness cleanup failed: ${harnessCleanupErr.message}`);
          }
        }
      } catch (err) {
        results.push({
          name: 'isolated-harness-lifecycle-and-style-toggles',
          source: 'isolated-harness',
          viewport: VIEWPORTS[0],
          inputs,
          expected,
          actual,
          pageErrors,
          consoleErrors,
          status: 'failed',
          failureReason: err.message,
        });
        throw err;
      } finally {
        try {
          page.off('pageerror', onPageError);
          page.off('console', onConsole);
        } catch (offErr) {
          cleanupErrors.push(`isolated harness listener detach failed: ${offErr.message}`);
        }
        try {
          await context.close();
        } catch (ctxErr) {
          cleanupErrors.push(`isolated harness context.close() failed: ${ctxErr.message}`);
        }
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
      target: '10 - Hold Shift and Check Checkboxes/index-START.html',
      versions: {
        node: process.version,
        npm: getNpmVersion(),
        playwright: playwrightPkg.version,
        chromium: chromiumVersion,
      },
      serverPreflight,
      baseline,
      results,
      cleanupErrors,
      overallStatus: runError || cleanupErrors.length > 0 ? 'failed' : 'passed',
      error: runError ? runError.message : null,
    };

    try {
      fs.writeFileSync(RESULTS_JSON_PATH, JSON.stringify(report, null, 2));
    } catch (writeErr) {
      const writeMsg = `Failed to write ${RESULTS_JSON_PATH}: ${writeErr.message}`;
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

  console.log('PASS: tests/course/r57-t004.mjs (all assertions passed)');
  console.log(`Evidence written to ${RESULTS_JSON_PATH}`);
}

main().catch((err) => {
  console.error('FAIL: tests/course/r57-t004.mjs');
  console.error(err);
  process.exitCode = 1;
});
