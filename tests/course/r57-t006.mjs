import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const playwrightPkg = require(path.join(process.cwd(), 'node_modules/playwright/package.json'));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const WORK_DIR = path.join(ROOT_DIR, 'work', 'R57-T006');
const RESULTS_JSON_PATH = path.join(WORK_DIR, 'results.json');

const STARTER_REL = '/05%20-%20Flex%20Panel%20Gallery/index-START.html';
const FINISHED_REL = '/05%20-%20Flex%20Panel%20Gallery/index-FINISHED.html';

const VIEWPORTS = [
  { width: 1280, height: 800, label: '1280x800' },
  { width: 360, height: 800, label: '360x800' },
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
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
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

function makeSvgFixture(width, height, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#3b1d5a"/>
  <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="24">${label}</text>
</svg>`;
}

async function installDeterministicRoutes(context) {
  const routedRequests = [];
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1:')) {
      return route.continue();
    }
    if (url.startsWith('https://images.unsplash.com/') || url.startsWith('https://cdn.pixabay.com/')) {
      routedRequests.push({ url, fixture: 'svg:panel-bg' });
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: makeSvgFixture(400, 400, 'bg'),
      });
    }
    if (url.startsWith('https://fonts.googleapis.com/')) {
      routedRequests.push({ url, fixture: 'css:empty-font' });
      return route.fulfill({
        status: 200,
        contentType: 'text/css; charset=utf-8',
        body: '/* deterministic font stub */',
      });
    }
    if (url.startsWith('https://fav.farm/')) {
      routedRequests.push({ url, fixture: 'svg:16x16-favicon' });
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: makeSvgFixture(16, 16, 'icon'),
      });
    }
    routedRequests.push({ url, fixture: 'aborted-unexpected-external' });
    return route.abort();
  });
  return routedRequests;
}

async function readGallerySnapshot(page) {
  return page.evaluate(() => {
    const docEl = document.documentElement;
    const panelsEl = document.querySelector('.panels');
    const noticeEl = document.querySelector('.fallback-notice');
    const panelsCs = panelsEl ? getComputedStyle(panelsEl) : null;
    const noticeCs = noticeEl ? getComputedStyle(noticeEl) : null;

    const panels = Array.from(document.querySelectorAll('.panel')).map((panel, index) => {
      const cs = getComputedStyle(panel);
      const rect = panel.getBoundingClientRect();
      const firstChild = panel.firstElementChild;
      const lastChild = panel.lastElementChild;
      const firstCs = firstChild ? getComputedStyle(firstChild) : null;
      const lastCs = lastChild ? getComputedStyle(lastChild) : null;

      return {
        index,
        hasOpen: panel.classList.contains('open'),
        hasOpenActive: panel.classList.contains('open-active'),
        display: cs.display,
        flexGrow: cs.flexGrow,
        fontSize: cs.fontSize,
        transitionDuration: cs.transitionDuration,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        firstChildTransform: firstCs ? firstCs.transform : null,
        lastChildTransform: lastCs ? lastCs.transform : null,
        paragraphs: Array.from(panel.querySelectorAll('p')).map((p) => {
          const pRect = p.getBoundingClientRect();
          return {
            text: p.textContent,
            visibleInDocument: pRect.width > 0 && pRect.height > 0,
          };
        }),
      };
    });

    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      clientWidth: docEl.clientWidth,
      scrollWidth: docEl.scrollWidth,
      horizontalOverflow: docEl.scrollWidth > docEl.clientWidth,
      hasNoFlexboxClass: docEl.classList.contains('no-flexbox'),
      panelsDisplay: panelsCs ? panelsCs.display : null,
      panelsOverflow: panelsCs ? panelsCs.overflow : null,
      fallbackNoticeDisplay: noticeCs ? noticeCs.display : null,
      fallbackNoticeText: noticeEl ? noticeEl.textContent : null,
      panelCount: panels.length,
      panels,
    };
  });
}

async function runStarterBaselineCheck(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  const routedRequests = await installDeterministicRoutes(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    const url = `${baseUrl}${STARTER_REL}`;
    const response = await page.goto(url, { waitUntil: 'load' });
    assert.ok(response && response.ok(), `[starter ${viewport.label}] Expected HTTP 200`);

    const initial = await readGallerySnapshot(page);
    await page.locator('.panel').first().click();
    const afterClick = await readGallerySnapshot(page);

    const expected = {
      panelCount: 5,
      panelsDisplay: 'block',
      horizontalOverflow: false,
      firstPanelOpenAfterClick: false,
      pageErrors: 0,
      consoleErrors: 0,
    };
    const actual = {
      panelCount: initial.panelCount,
      panelsDisplay: initial.panelsDisplay,
      horizontalOverflow: initial.horizontalOverflow,
      firstPanelOpenAfterClick: afterClick.panels[0].hasOpen,
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length,
    };

    assert.deepEqual(actual, expected, `[starter ${viewport.label}] Baseline mismatch`);
    assert.ok(
      routedRequests.every((r) => r.fixture !== 'aborted-unexpected-external'),
      `[starter ${viewport.label}] Unexpected external request`
    );

    return { viewport: viewport.label, expected, actual, initial };
  } finally {
    await context.close();
  }
}

async function runSupportedFlexboxCheck(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  const routedRequests = await installDeterministicRoutes(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    const url = `${baseUrl}${FINISHED_REL}`;
    const response = await page.goto(url, { waitUntil: 'load' });
    assert.ok(response && response.ok(), `[supported ${viewport.label}] Expected HTTP 200`);

    const initial = await readGallerySnapshot(page);

    // Attach a listener to observe real transitionend firing on panel 0
    await page.evaluate(() => {
      window.__transitionEndProps = [];
      document.querySelector('.panel').addEventListener('transitionend', (e) => {
        window.__transitionEndProps.push(e.propertyName);
      });
    });

    await page.locator('.panel').first().click();
    await page.waitForFunction(
      () => {
        const panel = document.querySelector('.panel');
        return (
          panel.classList.contains('open') &&
          panel.classList.contains('open-active') &&
          getComputedStyle(panel.firstElementChild).transform === 'matrix(1, 0, 0, 1, 0, 0)'
        );
      },
      undefined,
      { timeout: 4000 }
    );

    const afterOpen = await readGallerySnapshot(page);
    const transitionEndProps = await page.evaluate(() => window.__transitionEndProps);

    // Click again to verify closing transition removes both classes
    await page.locator('.panel').first().click();
    await page.waitForFunction(
      () => {
        const panel = document.querySelector('.panel');
        return !panel.classList.contains('open') && !panel.classList.contains('open-active');
      },
      undefined,
      { timeout: 4000 }
    );
    const afterClose = await readGallerySnapshot(page);

    const expected = {
      hasNoFlexboxClass: false,
      panelsDisplay: 'flex',
      panelDisplay: 'flex',
      fallbackNoticeDisplay: 'none',
      horizontalOverflow: false,
      openClassAfterClick: true,
      openActiveAfterTransition: true,
      openFlexGrow: '5',
      firstChildTransformOpen: 'matrix(1, 0, 0, 1, 0, 0)',
      lastChildTransformOpen: 'matrix(1, 0, 0, 1, 0, 0)',
      transitionEndFiredWithFlex: true,
      openClassAfterSecondClick: false,
      openActiveAfterSecondClick: false,
      pageErrors: 0,
      consoleErrors: 0,
    };

    const actual = {
      hasNoFlexboxClass: initial.hasNoFlexboxClass,
      panelsDisplay: initial.panelsDisplay,
      panelDisplay: initial.panels[0].display,
      fallbackNoticeDisplay: initial.fallbackNoticeDisplay,
      horizontalOverflow: initial.horizontalOverflow || afterOpen.horizontalOverflow,
      openClassAfterClick: afterOpen.panels[0].hasOpen,
      openActiveAfterTransition: afterOpen.panels[0].hasOpenActive,
      openFlexGrow: afterOpen.panels[0].flexGrow,
      firstChildTransformOpen: afterOpen.panels[0].firstChildTransform,
      lastChildTransformOpen: afterOpen.panels[0].lastChildTransform,
      transitionEndFiredWithFlex: transitionEndProps.some((p) => p.includes('flex')),
      openClassAfterSecondClick: afterClose.panels[0].hasOpen,
      openActiveAfterSecondClick: afterClose.panels[0].hasOpenActive,
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length,
    };

    assert.deepEqual(actual, expected, `[supported ${viewport.label}] Supported Flexbox check mismatch`);
    assert.ok(
      routedRequests.every((r) => r.fixture !== 'aborted-unexpected-external'),
      `[supported ${viewport.label}] Unexpected external request`
    );

    return { viewport: viewport.label, expected, actual, transitionEndProps };
  } finally {
    await context.close();
  }
}

async function runUnsupportedFlexboxCheck(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  const routedRequests = await installDeterministicRoutes(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // Stub CSS.supports('display', 'flex') -> false before page script executes
  await page.addInitScript(() => {
    const originalSupports = window.CSS && window.CSS.supports ? window.CSS.supports.bind(window.CSS) : null;
    if (!window.CSS) {
      window.CSS = {};
    }
    window.CSS.supports = (prop, val) => {
      if (String(prop).toLowerCase() === 'display' && String(val).toLowerCase() === 'flex') {
        return false;
      }
      if (String(prop).replace(/\s+/g, '').toLowerCase() === '(display:flex)') {
        return false;
      }
      return originalSupports ? originalSupports(prop, val) : false;
    };
  });

  try {
    const url = `${baseUrl}${FINISHED_REL}`;
    const response = await page.goto(url, { waitUntil: 'load' });
    assert.ok(response && response.ok(), `[unsupported-flex ${viewport.label}] Expected HTTP 200`);

    const initial = await readGallerySnapshot(page);
    await page.locator('.panel').first().click();
    const afterOpen = await readGallerySnapshot(page);
    await page.locator('.panel').first().click();
    const afterClose = await readGallerySnapshot(page);

    const allParagraphsReadable = initial.panels.every((p) =>
      p.paragraphs.every((para) => para.visibleInDocument)
    );
    const allNeutral = (snapshot) =>
      snapshot.panels.every(
        (p) =>
          p.firstChildTransform === 'matrix(1, 0, 0, 1, 0, 0)' &&
          p.lastChildTransform === 'matrix(1, 0, 0, 1, 0, 0)'
      );

    const expected = {
      hasNoFlexboxClass: true,
      panelsDisplay: 'block',
      panelDisplay: 'block',
      fallbackNoticeDisplay: 'block',
      fallbackNoticeText: 'Flexbox is not supported in this browser; showing stacked panel fallback.',
      horizontalOverflow: false,
      firstChildTransformInitial: 'matrix(1, 0, 0, 1, 0, 0)',
      lastChildTransformInitial: 'matrix(1, 0, 0, 1, 0, 0)',
      allPanelsNeutralInitial: true,
      allParagraphsReadable: true,
      openClassAfterClick: true,
      openActiveAfterClick: true,
      firstChildTransformOpen: 'matrix(1, 0, 0, 1, 0, 0)',
      lastChildTransformOpen: 'matrix(1, 0, 0, 1, 0, 0)',
      allPanelsNeutralOpen: true,
      openClassAfterSecondClick: false,
      openActiveAfterSecondClick: false,
      firstChildTransformClosed: 'matrix(1, 0, 0, 1, 0, 0)',
      lastChildTransformClosed: 'matrix(1, 0, 0, 1, 0, 0)',
      allPanelsNeutralClosed: true,
      pageErrors: 0,
      consoleErrors: 0,
    };

    const actual = {
      hasNoFlexboxClass: initial.hasNoFlexboxClass,
      panelsDisplay: initial.panelsDisplay,
      panelDisplay: initial.panels[0].display,
      fallbackNoticeDisplay: initial.fallbackNoticeDisplay,
      fallbackNoticeText: initial.fallbackNoticeText,
      horizontalOverflow: initial.horizontalOverflow || afterOpen.horizontalOverflow,
      firstChildTransformInitial: initial.panels[0].firstChildTransform,
      lastChildTransformInitial: initial.panels[0].lastChildTransform,
      allPanelsNeutralInitial: allNeutral(initial),
      allParagraphsReadable,
      openClassAfterClick: afterOpen.panels[0].hasOpen,
      openActiveAfterClick: afterOpen.panels[0].hasOpenActive,
      firstChildTransformOpen: afterOpen.panels[0].firstChildTransform,
      lastChildTransformOpen: afterOpen.panels[0].lastChildTransform,
      allPanelsNeutralOpen: allNeutral(afterOpen),
      openClassAfterSecondClick: afterClose.panels[0].hasOpen,
      openActiveAfterSecondClick: afterClose.panels[0].hasOpenActive,
      firstChildTransformClosed: afterClose.panels[0].firstChildTransform,
      lastChildTransformClosed: afterClose.panels[0].lastChildTransform,
      allPanelsNeutralClosed: allNeutral(afterClose),
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length,
    };

    assert.deepEqual(actual, expected, `[unsupported-flex ${viewport.label}] Unsupported Flexbox fallback mismatch`);
    assert.ok(
      routedRequests.every((r) => r.fixture !== 'aborted-unexpected-external'),
      `[unsupported-flex ${viewport.label}] Unexpected external request`
    );

    return {
      viewport: viewport.label,
      expected,
      actual,
      fallbackNoticeText: initial.fallbackNoticeText,
    };
  } finally {
    await context.close();
  }
}

async function runReducedMotionCheck(browser, baseUrl, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion: 'reduce',
  });
  const routedRequests = await installDeterministicRoutes(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    const url = `${baseUrl}${FINISHED_REL}`;
    const response = await page.goto(url, { waitUntil: 'load' });
    assert.ok(response && response.ok(), `[reduced-motion ${viewport.label}] Expected HTTP 200`);

    const initial = await readGallerySnapshot(page);
    await page.locator('.panel').first().click();
    // With reduced motion, open-active must be set immediately without waiting for transitionend
    const afterOpen = await readGallerySnapshot(page);
    await page.locator('.panel').first().click();
    const afterClose = await readGallerySnapshot(page);

    const expected = {
      panelsDisplay: 'flex',
      transitionDuration: '0s',
      horizontalOverflow: false,
      openClassAfterClick: true,
      openActiveImmediateAfterClick: true,
      firstChildTransformOpen: 'matrix(1, 0, 0, 1, 0, 0)',
      lastChildTransformOpen: 'matrix(1, 0, 0, 1, 0, 0)',
      openClassAfterSecondClick: false,
      openActiveAfterSecondClick: false,
      pageErrors: 0,
      consoleErrors: 0,
    };

    const actual = {
      panelsDisplay: initial.panelsDisplay,
      transitionDuration: initial.panels[0].transitionDuration,
      horizontalOverflow: initial.horizontalOverflow || afterOpen.horizontalOverflow,
      openClassAfterClick: afterOpen.panels[0].hasOpen,
      openActiveImmediateAfterClick: afterOpen.panels[0].hasOpenActive,
      firstChildTransformOpen: afterOpen.panels[0].firstChildTransform,
      lastChildTransformOpen: afterOpen.panels[0].lastChildTransform,
      openClassAfterSecondClick: afterClose.panels[0].hasOpen,
      openActiveAfterSecondClick: afterClose.panels[0].hasOpenActive,
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length,
    };

    assert.deepEqual(actual, expected, `[reduced-motion ${viewport.label}] Reduced-motion check mismatch`);
    assert.ok(
      routedRequests.every((r) => r.fixture !== 'aborted-unexpected-external'),
      `[reduced-motion ${viewport.label}] Unexpected external request`
    );

    return { viewport: viewport.label, expected, actual };
  } finally {
    await context.close();
  }
}

async function run() {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const { server, baseUrl } = await startStaticServer(ROOT_DIR);
  let browser;
  let testError;

  try {
    const serverReadiness = await checkServerResponse(`${baseUrl}${FINISHED_REL}`);
    assert.equal(serverReadiness.statusCode, 200, `Expected HTTP 200, got ${serverReadiness.statusCode}`);

    browser = await chromium.launch({ headless: true });

    const baselineStarter = [];
    const supportedFlexbox = [];
    const unsupportedFlexbox = [];
    const reducedMotion = [];

    for (const viewport of VIEWPORTS) {
      baselineStarter.push(await runStarterBaselineCheck(browser, baseUrl, viewport));
      supportedFlexbox.push(await runSupportedFlexboxCheck(browser, baseUrl, viewport));
      unsupportedFlexbox.push(await runUnsupportedFlexboxCheck(browser, baseUrl, viewport));
      reducedMotion.push(await runReducedMotionCheck(browser, baseUrl, viewport));
    }

    const results = {
      taskId: 'R57-T006',
      executedAt: new Date().toISOString(),
      toolVersions: {
        node: process.version,
        npm: getNpmVersion(),
        playwright: playwrightPkg.version,
        chromium: browser.version(),
      },
      serverReadiness,
      status: 'passed',
      baselineStarter,
      changedFinished: {
        supportedFlexbox,
        unsupportedFlexbox,
        reducedMotion,
      },
    };

    fs.writeFileSync(RESULTS_JSON_PATH, JSON.stringify(results, null, 2) + '\n', 'utf8');
    console.log('PASS: tests/course/r57-t006.mjs (all assertions passed)');
  } catch (err) {
    testError = err;
  } finally {
    let cleanupError;
    try {
      if (browser) await browser.close();
    } catch (err) {
      cleanupError = err;
    }
    try {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      if (!cleanupError) cleanupError = err;
    }

    if (testError) {
      console.error('FAIL: tests/course/r57-t006.mjs');
      console.error(testError);
      process.exitCode = 1;
    } else if (cleanupError) {
      console.error('CLEANUP ERROR: tests/course/r57-t006.mjs');
      console.error(cleanupError);
      process.exitCode = 1;
    }
  }
}

run();
