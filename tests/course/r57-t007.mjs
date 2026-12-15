import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const workDir = path.join(repoRoot, 'work', 'R57-T007');
const screenshotsDir = path.join(workDir, 'screenshots');
const resultsPath = path.join(workDir, 'results.json');

const ENTRY_PATH = '/29%20-%20Countdown%20Timer/index.html';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = (req.url || '/').split('?')[0];
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(rawUrl);
      } catch {
        res.writeHead(400);
        res.end('Bad Request');
        return;
      }

      const relPath = decodedPath.replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, relPath);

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
      const origin = `http://127.0.0.1:${addr.port}`;
      resolve({ server, origin, url: `${origin}${ENTRY_PATH}` });
    });
  });
}

async function waitForServerReady(url) {
  const res = await fetch(url);
  assert.equal(res.status, 200, `Expected HTTP 200 from ${url}, got ${res.status}`);
  const html = await res.text();
  assert.ok(html.includes('scripts-START.js'), 'Expected entry HTML to reference scripts-START.js');
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function getToolVersion(command) {
  try {
    return execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

function getPlaywrightVersion() {
  try {
    const pkgPath = path.join(repoRoot, 'node_modules', 'playwright', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.version || 'unknown';
  } catch {
    return 'unknown';
  }
}

async function createIsolatedPage(browser, origin, { useClock = false } = {}) {
  const context = await browser.newContext();
  await context.route('**/*', (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.startsWith(origin)) {
      return route.continue();
    }
    const resourceType = route.request().resourceType();
    if (resourceType === 'stylesheet') {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    return route.fulfill({ status: 204, body: '' });
  });

  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  if (useClock) {
    await page.clock.install({ time: new Date('2026-12-13T10:00:00') });
  }

  return { context, page, pageErrors, consoleErrors };
}

function assertNoRuntimeErrors(pageErrors, consoleErrors, label) {
  assert.equal(
    pageErrors.length,
    0,
    `${label}: unexpected pageerror(s): ${pageErrors.join('; ')}`
  );
  assert.equal(
    consoleErrors.length,
    0,
    `${label}: unexpected console.error(s): ${consoleErrors.join('; ')}`
  );
}

async function run() {
  fs.mkdirSync(screenshotsDir, { recursive: true });

  const { server, origin, url } = await startStaticServer(repoRoot);
  let browser;
  let testError = null;

  const evidence = {
    taskId: 'R57-T007',
    timestamp: new Date().toISOString(),
    versions: {
      node: process.version,
      npm: getToolVersion('npm --version'),
      playwright: getPlaywrightVersion(),
      chromium: 'unknown',
    },
    entryPoint: ENTRY_PATH,
    setupCommand: 'node tests/course/r57-t007.mjs',
    baselineBehavior: {
      observedBeforeEditing:
        'Form submission navigated to ?minutes=1, countdown remained blank, scripts-START.js was empty.',
    },
    checks: {},
    inputs: {},
    screenshots: [],
    status: 'failed',
  };

  try {
    await waitForServerReady(url);
    browser = await chromium.launch({ headless: true });
    evidence.versions.chromium = browser.version();

    // A. Initial page
    {
      const { context, page, pageErrors, consoleErrors } = await createIsolatedPage(browser, origin);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });

        const title = await page.title();
        assert.equal(title, 'Countdown Timer', `Expected initial title "Countdown Timer", got "${title}"`);

        const formVisible = await page.locator('#custom').isVisible();
        const inputVisible = await page.locator('#custom input[name="minutes"]').isVisible();
        assert.equal(formVisible, true, 'Expected #custom form to be visible');
        assert.equal(inputVisible, true, 'Expected minutes input to be visible');

        const presetCount = await page.locator('button.timer__button[data-time]').count();
        assert.equal(presetCount, 5, `Expected 5 preset buttons, got ${presetCount}`);

        const timeLeftCount = await page.locator('.display__time-left').count();
        const endTimeCount = await page.locator('.display__end-time').count();
        assert.equal(timeLeftCount, 1, 'Expected .display__time-left element to exist');
        assert.equal(endTimeCount, 1, 'Expected .display__end-time element to exist');

        const layout = await page.evaluate(() => {
          const docEl = document.documentElement;
          const timer = document.querySelector('.timer');
          const controls = document.querySelector('.timer__controls');
          const display = document.querySelector('.display');
          return {
            scrollWidth: docEl.scrollWidth,
            clientWidth: docEl.clientWidth,
            hasHorizontalOverflow: docEl.scrollWidth > docEl.clientWidth,
            timerDisplay: timer ? getComputedStyle(timer).display : null,
            controlsDisplay: controls ? getComputedStyle(controls).display : null,
            displayFlex: display ? getComputedStyle(display).display : null,
          };
        });

        assert.equal(layout.hasHorizontalOverflow, false, 'Expected no horizontal overflow on initial page');
        assert.equal(layout.timerDisplay, 'flex', 'Expected .timer display to be flex');
        assert.equal(layout.controlsDisplay, 'flex', 'Expected .timer__controls display to be flex');
        assert.equal(layout.displayFlex, 'flex', 'Expected .display display to be flex');

        assertNoRuntimeErrors(pageErrors, consoleErrors, 'Initial page');
        evidence.checks.initialPage = {
          passed: true,
          expected: {
            title: 'Countdown Timer',
            presetCount: 5,
            hasHorizontalOverflow: false,
          },
          actual: {
            title,
            formVisible,
            inputVisible,
            presetCount,
            ...layout,
          },
        };
      } finally {
        await context.close();
      }
    }

    // B. Valid custom submission
    {
      const { context, page, pageErrors, consoleErrors } = await createIsolatedPage(browser, origin);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        const input = page.locator('#custom input[name="minutes"]');
        await input.fill('1');
        await input.press('Enter');

        const currentUrl = page.url();
        const parsedUrl = new URL(currentUrl);
        assert.equal(parsedUrl.searchParams.has('minutes'), false, 'Expected URL not to gain minutes query parameter');

        const display = (await page.locator('.display__time-left').textContent())?.trim();
        const title = await page.title();
        const endTimeText = (await page.locator('.display__end-time').textContent())?.trim();
        const inputValueAfter = await input.inputValue();

        assert.equal(display, '1:00', `Expected display "1:00", got "${display}"`);
        assert.equal(title, '1:00', `Expected document.title "1:00", got "${title}"`);
        assert.match(
          endTimeText || '',
          /^Be Back At \d{1,2}:\d{2}$/,
          `Expected end-time to match "Be Back At H:MM", got "${endTimeText}"`
        );
        assert.equal(inputValueAfter, '', `Expected input to reset after submission, got "${inputValueAfter}"`);

        assertNoRuntimeErrors(pageErrors, consoleErrors, 'Valid custom submission');
        evidence.inputs.validCustomSubmission = '1';
        evidence.checks.validCustomSubmission = {
          passed: true,
          expected: {
            hasMinutesQueryParam: false,
            display: '1:00',
            title: '1:00',
            endTimePattern: '^Be Back At \\d{1,2}:\\d{2}$',
            inputValueAfter: '',
          },
          actual: {
            hasMinutesQueryParam: parsedUrl.searchParams.has('minutes'),
            display,
            title,
            endTimeText,
            inputValueAfter,
          },
        };
      } finally {
        await context.close();
      }
    }

    // C. Invalid submissions
    {
      const invalidInputs = ['', '   ', 'abc', '0', '-5', '0.001'];
      const { context, page, pageErrors, consoleErrors } = await createIsolatedPage(browser, origin);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        const input = page.locator('#custom input[name="minutes"]');
        const results = [];

        for (const bad of invalidInputs) {
          await input.fill(bad);
          await input.press('Enter');

          const parsedUrl = new URL(page.url());
          const display = (await page.locator('.display__time-left').textContent())?.trim() || '';
          const endTimeText = (await page.locator('.display__end-time').textContent())?.trim() || '';
          const title = await page.title();

          assert.equal(
            parsedUrl.searchParams.has('minutes'),
            false,
            `Invalid input ${JSON.stringify(bad)} caused query param navigation`
          );
          assert.equal(display, '', `Invalid input ${JSON.stringify(bad)} started countdown: "${display}"`);
          assert.equal(endTimeText, '', `Invalid input ${JSON.stringify(bad)} updated end-time: "${endTimeText}"`);
          assert.equal(title, 'Countdown Timer', `Invalid input ${JSON.stringify(bad)} changed title: "${title}"`);

          results.push({ input: bad, display, endTimeText, title });
        }

        assertNoRuntimeErrors(pageErrors, consoleErrors, 'Invalid submissions');
        evidence.inputs.invalidSubmissions = invalidInputs;
        evidence.checks.invalidSubmissions = {
          passed: true,
          expected: {
            hasMinutesQueryParam: false,
            display: '',
            endTimeText: '',
            title: 'Countdown Timer',
          },
          actual: results,
        };
      } finally {
        await context.close();
      }
    }

    // D. Timer replacement and completion (deterministic Clock API)
    {
      const { context, page, pageErrors, consoleErrors } = await createIsolatedPage(browser, origin, {
        useClock: true,
      });
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        const input = page.locator('#custom input[name="minutes"]');

        // Start 1-minute countdown
        await input.fill('1');
        await input.press('Enter');
        assert.equal((await page.locator('.display__time-left').textContent())?.trim(), '1:00');

        await page.clock.runFor(5000);
        const after5s = (await page.locator('.display__time-left').textContent())?.trim();
        assert.equal(after5s, '0:55', `Expected 0:55 after 5s, got "${after5s}"`);

        // Replace with 0.03 minutes (Math.round(0.03 * 60) = 2 seconds)
        await input.fill('0.03');
        await input.press('Enter');
        const replacedInitial = (await page.locator('.display__time-left').textContent())?.trim();
        assert.equal(replacedInitial, '0:02', `Expected 0:02 after replacing timer, got "${replacedInitial}"`);

        // Advance 2 seconds -> reaches 0:00
        await page.clock.runFor(2000);
        const atCompletion = (await page.locator('.display__time-left').textContent())?.trim();
        const titleAtCompletion = await page.title();
        assert.equal(atCompletion, '0:00', `Expected 0:00 at completion, got "${atCompletion}"`);
        assert.equal(titleAtCompletion, '0:00', `Expected title 0:00 at completion, got "${titleAtCompletion}"`);

        // Advance 60 more seconds to prove the previous 1-minute timer was cleared and stays at 0:00
        await page.clock.runFor(60000);
        const afterExtraMinute = (await page.locator('.display__time-left').textContent())?.trim();
        const titleAfterExtraMinute = await page.title();
        assert.equal(afterExtraMinute, '0:00', `Expected timer to stay at 0:00, got "${afterExtraMinute}"`);
        assert.equal(titleAfterExtraMinute, '0:00', `Expected title to stay at 0:00, got "${titleAfterExtraMinute}"`);

        assertNoRuntimeErrors(pageErrors, consoleErrors, 'Timer replacement and completion');
        evidence.inputs.timerReplacement = { initialMinutes: '1', replacementMinutes: '0.03' };
        evidence.checks.timerReplacementAndCompletion = {
          passed: true,
          expected: {
            after5s: '0:55',
            replacedInitial: '0:02',
            atCompletion: '0:00',
            afterExtraMinute: '0:00',
          },
          actual: {
            after5s,
            replacedInitial,
            atCompletion,
            afterExtraMinute,
          },
        };
      } finally {
        await context.close();
      }
    }

    // E. Preset button
    {
      const { context, page, pageErrors, consoleErrors } = await createIsolatedPage(browser, origin);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.locator('button.timer__button[data-time="20"]').click();

        const display = (await page.locator('.display__time-left').textContent())?.trim();
        const endTimeText = (await page.locator('.display__end-time').textContent())?.trim();

        assert.equal(display, '0:20', `Expected 0:20 after clicking 20 Secs preset, got "${display}"`);
        assert.match(
          endTimeText || '',
          /^Be Back At \d{1,2}:\d{2}$/,
          `Expected end-time to match "Be Back At H:MM", got "${endTimeText}"`
        );

        assertNoRuntimeErrors(pageErrors, consoleErrors, 'Preset button');
        evidence.inputs.presetButton = 'button[data-time="20"]';
        evidence.checks.presetButton = {
          passed: true,
          expected: {
            display: '0:20',
            endTimePattern: '^Be Back At \\d{1,2}:\\d{2}$',
          },
          actual: {
            display,
            endTimeText,
          },
        };
      } finally {
        await context.close();
      }
    }

    // F. Layout (desktop 1280x800 and mobile 360x800)
    {
      const viewports = [
        { name: 'desktop', width: 1280, height: 800, filename: 'desktop-1280x800.png' },
        { name: 'mobile', width: 360, height: 800, filename: 'mobile-360x800.png' },
      ];
      const layoutResults = {};

      for (const vp of viewports) {
        const { context, page, pageErrors, consoleErrors } = await createIsolatedPage(browser, origin);
        try {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto(url, { waitUntil: 'domcontentloaded' });
          await page.locator('#custom input[name="minutes"]').fill('5');
          await page.locator('#custom input[name="minutes"]').press('Enter');

          const metrics = await page.evaluate(() => {
            const docEl = document.documentElement;
            const timeLeft = document.querySelector('.display__time-left');
            const endTime = document.querySelector('.display__end-time');
            const timeRect = timeLeft ? timeLeft.getBoundingClientRect() : null;
            const endRect = endTime ? endTime.getBoundingClientRect() : null;
            return {
              innerWidth: window.innerWidth,
              innerHeight: window.innerHeight,
              scrollWidth: docEl.scrollWidth,
              clientWidth: docEl.clientWidth,
              hasHorizontalOverflow: docEl.scrollWidth > docEl.clientWidth,
              timeLeftVisible: Boolean(timeRect && timeRect.width > 0 && timeRect.height > 0),
              endTimeVisible: Boolean(endRect && endRect.width > 0 && endRect.height > 0),
              timeLeftRect: timeRect
                ? { width: Math.round(timeRect.width), height: Math.round(timeRect.height) }
                : null,
              endTimeRect: endRect
                ? { width: Math.round(endRect.width), height: Math.round(endRect.height) }
                : null,
            };
          });

          if (vp.name === 'desktop') {
            assert.equal(
              metrics.hasHorizontalOverflow,
              false,
              `Expected no horizontal overflow at ${vp.width}x${vp.height}`
            );
          }
          assert.equal(metrics.timeLeftVisible, true, `Expected .display__time-left visible at ${vp.width}x${vp.height}`);
          assert.equal(metrics.endTimeVisible, true, `Expected .display__end-time visible at ${vp.width}x${vp.height}`);

          const screenshotPath = path.join(screenshotsDir, vp.filename);
          await page.screenshot({ path: screenshotPath, fullPage: true });
          const relScreenshot = path.relative(repoRoot, screenshotPath);
          evidence.screenshots.push(relScreenshot);
          layoutResults[vp.name] = { ...metrics, screenshot: relScreenshot };

          assertNoRuntimeErrors(pageErrors, consoleErrors, `Layout ${vp.name}`);
        } finally {
          await context.close();
        }
      }

      evidence.checks.layout = {
        passed: true,
        actual: layoutResults,
      };
    }

    evidence.status = 'passed';
    console.log('R57-T007 ALL TESTS PASSED');
  } catch (err) {
    testError = err;
    evidence.status = 'failed';
    evidence.error = err?.stack || err?.message || String(err);
  } finally {
    fs.writeFileSync(resultsPath, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
    await Promise.allSettled([browser ? browser.close() : Promise.resolve(), closeServer(server)]);
  }

  if (testError) {
    console.error(testError);
    process.exitCode = 1;
  }
}

run();
