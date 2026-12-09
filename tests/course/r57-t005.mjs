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
const WORK_DIR = path.join(ROOT_DIR, 'work', 'R57-T005');
const REGRESSION_JSON_PATH = path.join(WORK_DIR, 'regression-results.json');

const STARTER_REL = '/13%20-%20Slide%20in%20on%20Scroll/index-START.html';
const FINISHED_REL = '/13%20-%20Slide%20in%20on%20Scroll/index-FINISHED.html';

const EXPECTED_IMAGES = [
  {
    src: 'http://unsplash.it/400/400',
    className: 'align-left slide-in',
    width: 400,
    height: 400,
    initialTransform: 'matrix(0.95, 0, 0, 0.95, -120, 0)',
  },
  {
    src: 'http://unsplash.it/400/401',
    className: 'align-right slide-in',
    width: 400,
    height: 401,
    initialTransform: 'matrix(0.95, 0, 0, 0.95, 120, 0)',
  },
  {
    src: 'http://unsplash.it/200/500',
    className: 'align-left slide-in',
    width: 200,
    height: 500,
    initialTransform: 'matrix(0.95, 0, 0, 0.95, -60, 0)',
  },
  {
    src: 'http://unsplash.it/200/200',
    className: 'align-right slide-in',
    width: 200,
    height: 200,
    initialTransform: 'matrix(0.95, 0, 0, 0.95, 60, 0)',
  },
  {
    src: 'http://unsplash.it/400/400',
    className: 'align-right slide-in',
    width: 400,
    height: 400,
    initialTransform: 'matrix(0.95, 0, 0, 0.95, 120, 0)',
  },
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
  <rect width="100%" height="100%" fill="#2b5876"/>
  <rect x="4" y="4" width="${Math.max(width - 8, 1)}" height="${Math.max(height - 8, 1)}" fill="none" stroke="#ffc600" stroke-width="4"/>
  <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="20">${label}</text>
</svg>`;
}

async function installDeterministicRoutes(context) {
  const routedRequests = [];
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1:')) {
      return route.continue();
    }
    const unsplashMatch = url.match(/^https?:\/\/unsplash\.it\/(\d+)\/(\d+)/);
    if (unsplashMatch) {
      const width = Number(unsplashMatch[1]);
      const height = Number(unsplashMatch[2]);
      routedRequests.push({ url, fixture: `svg:${width}x${height}` });
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: makeSvgFixture(width, height, `${width}x${height}`),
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

async function readDomSnapshot(page) {
  return page.evaluate(() => {
    const docEl = document.documentElement;
    const images = Array.from(document.querySelectorAll('.slide-in')).map((img, index) => {
      const cs = getComputedStyle(img);
      const rect = img.getBoundingClientRect();
      return {
        index,
        src: img.getAttribute('src'),
        className: img.className,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        width: img.width,
        height: img.height,
        offsetTop: img.offsetTop,
        hasActiveClass: img.classList.contains('active'),
        opacity: cs.opacity,
        transform: cs.transform,
        transition: cs.transition,
        extendsBeyondViewportHorizontally: rect.left < 0 || rect.right > window.innerWidth,
      };
    });

    return {
      scrollY: window.scrollY,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      clientWidth: docEl.clientWidth,
      scrollWidth: docEl.scrollWidth,
      scrollHeight: docEl.scrollHeight,
      horizontalOverflow: docEl.scrollWidth > docEl.clientWidth,
      activeElementCount: document.querySelectorAll('.active').length,
      imageCount: images.length,
      images,
    };
  });
}

function normalizeDomState(snapshot) {
  return {
    innerWidth: snapshot.innerWidth,
    innerHeight: snapshot.innerHeight,
    clientWidth: snapshot.clientWidth,
    scrollWidth: snapshot.scrollWidth,
    scrollHeight: snapshot.scrollHeight,
    horizontalOverflow: snapshot.horizontalOverflow,
    activeElementCount: snapshot.activeElementCount,
    imageCount: snapshot.imageCount,
    images: snapshot.images.map((img) => ({
      index: img.index,
      src: img.src,
      className: img.className,
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      width: img.width,
      height: img.height,
      offsetTop: img.offsetTop,
      hasActiveClass: img.hasActiveClass,
      opacity: img.opacity,
      transform: img.transform,
      transition: img.transition,
    })),
  };
}

async function scrollToYDeterministically(page, targetY) {
  await page.evaluate((y) => window.scrollTo(0, y), targetY);
  await page.waitForFunction(
    (expectedY) => Math.abs(window.scrollY - expectedY) <= 1,
    targetY,
    { timeout: 3000 }
  );
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function runStarterContextCheck(browser, baseUrl, viewport, contextLabel, screenshotPath) {
  const vpLabel = `${viewport.width}x${viewport.height}`;
  const context = await browser.newContext({ viewport });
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
    assert.ok(
      response && response.ok(),
      `[${contextLabel} ${vpLabel}] Expected HTTP 200 for ${url}, got ${response ? response.status() : 'null'}`
    );

    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('.slide-in')).every((img) => img.complete && img.naturalWidth > 0),
      undefined,
      { timeout: 5000 }
    );

    const initial = await readDomSnapshot(page);

    if (screenshotPath) {
      await page.screenshot({ path: screenshotPath, fullPage: true });
    }

    // Starter assertions: 5 images, alignment classes, loaded dimensions, initial styles
    assert.equal(initial.imageCount, 5, `[${contextLabel} ${vpLabel}] Expected exactly 5 .slide-in images`);
    assert.equal(initial.activeElementCount, 0, `[${contextLabel} ${vpLabel}] Expected 0 .active elements initially`);
    if (viewport.width === 1280) {
      assert.equal(initial.horizontalOverflow, false, `[${contextLabel} ${vpLabel}] Expected no horizontal overflow at 1280x800`);
    }

    for (let i = 0; i < EXPECTED_IMAGES.length; i++) {
      const expected = EXPECTED_IMAGES[i];
      const actual = initial.images[i];
      assert.equal(actual.src, expected.src, `[${contextLabel} ${vpLabel}] Image ${i} src mismatch`);
      assert.equal(actual.className, expected.className, `[${contextLabel} ${vpLabel}] Image ${i} className mismatch`);
      assert.equal(actual.complete, true, `[${contextLabel} ${vpLabel}] Image ${i} did not finish loading`);
      assert.equal(actual.naturalWidth, expected.width, `[${contextLabel} ${vpLabel}] Image ${i} naturalWidth mismatch`);
      assert.equal(actual.naturalHeight, expected.height, `[${contextLabel} ${vpLabel}] Image ${i} naturalHeight mismatch`);
      assert.equal(actual.hasActiveClass, false, `[${contextLabel} ${vpLabel}] Image ${i} should not have .active initially`);
      assert.equal(actual.opacity, '0', `[${contextLabel} ${vpLabel}] Image ${i} initial opacity must be 0`);
      assert.equal(actual.transform, expected.initialTransform, `[${contextLabel} ${vpLabel}] Image ${i} initial transform mismatch`);
      assert.equal(actual.transition, '0.5s', `[${contextLabel} ${vpLabel}] Image ${i} transition mismatch`);
    }

    // Scroll through the page and verify starter remains inactive
    const scrollTargets = [
      ...initial.images.map((img) => ({
        label: `image-${img.index}-half-shown`,
        y: Math.max(0, Math.round(img.offsetTop + img.height / 2 - viewport.height + 50)),
      })),
      { label: 'scroll-bottom', y: Math.max(0, initial.scrollHeight - viewport.height) },
    ];

    const scrollChecks = [];
    for (const target of scrollTargets) {
      await scrollToYDeterministically(page, target.y);
      const snap = await readDomSnapshot(page);
      assert.equal(
        snap.activeElementCount,
        0,
        `[${contextLabel} ${vpLabel}] Expected no .active elements at ${target.label} (y=${target.y})`
      );
      for (const img of snap.images) {
        assert.equal(img.hasActiveClass, false, `[${contextLabel} ${vpLabel}] Image ${img.index} gained .active unexpectedly`);
        assert.equal(img.opacity, '0', `[${contextLabel} ${vpLabel}] Image ${img.index} opacity changed unexpectedly`);
      }
      scrollChecks.push({
        label: target.label,
        scrollY: snap.scrollY,
        activeElementCount: snap.activeElementCount,
        opacities: snap.images.map((img) => img.opacity),
      });
    }

    assert.equal(pageErrors.length, 0, `[${contextLabel} ${vpLabel}] Unexpected pageerrors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `[${contextLabel} ${vpLabel}] Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.ok(
      routedRequests.every((r) => r.fixture !== 'aborted-unexpected-external'),
      `[${contextLabel} ${vpLabel}] Unexpected external request: ${JSON.stringify(routedRequests)}`
    );

    return {
      contextLabel,
      viewport,
      url,
      httpStatus: response.status(),
      screenshotPath,
      routedRequests,
      pageErrors,
      consoleErrors,
      initial,
      normalizedInitial: normalizeDomState(initial),
      scrollChecks,
    };
  } finally {
    await context.close();
  }
}

async function runFinishedReferenceCheck(browser, baseUrl) {
  const viewport = { width: 1280, height: 800 };
  const context = await browser.newContext({ viewport });
  await installDeterministicRoutes(context);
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
    assert.ok(response && response.ok(), `[finished] Expected HTTP 200, got ${response ? response.status() : 'null'}`);

    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('.slide-in')).every((img) => img.complete && img.naturalWidth > 0),
      undefined,
      { timeout: 5000 }
    );

    const initial = await readDomSnapshot(page);
    assert.deepEqual(
      initial.images.map((i) => i.hasActiveClass),
      [false, false, false, false, false],
      '[finished] Expected all images inactive at scrollY=0'
    );

    // Scroll to image 0 half-shown position
    const img0TargetY = Math.max(0, Math.round(initial.images[0].offsetTop + initial.images[0].height / 2 - viewport.height + 50));
    await scrollToYDeterministically(page, img0TargetY);
    await page.waitForFunction(
      () => {
        const imgs = Array.from(document.querySelectorAll('.slide-in'));
        return imgs[0].classList.contains('active') && getComputedStyle(imgs[0]).opacity === '1';
      },
      undefined,
      { timeout: 3000 }
    );
    const atImage0 = await readDomSnapshot(page);
    assert.deepEqual(
      atImage0.images.map((i) => i.hasActiveClass),
      [true, false, false, false, false],
      '[finished] Expected only image 0 to be active at img0TargetY'
    );
    assert.equal(atImage0.images[0].transform, 'matrix(1, 0, 0, 1, 0, 0)', '[finished] Expected image 0 transform to settle at identity');

    // Scroll down past images 0 & 1 so images 2 & 3 become active and 0 & 1 deactivate
    const img2TargetY = Math.max(0, Math.round(initial.images[2].offsetTop + initial.images[2].height / 2 - viewport.height + 50));
    await scrollToYDeterministically(page, img2TargetY);
    await page.waitForFunction(
      () => {
        const imgs = Array.from(document.querySelectorAll('.slide-in'));
        return !imgs[0].classList.contains('active') && imgs[2].classList.contains('active') && getComputedStyle(imgs[2]).opacity === '1';
      },
      undefined,
      { timeout: 3000 }
    );
    const atImage2 = await readDomSnapshot(page);
    assert.deepEqual(
      atImage2.images.map((i) => i.hasActiveClass),
      [false, false, true, true, false],
      '[finished] Expected images 0 & 1 deactivated and images 2 & 3 active at img2TargetY'
    );

    // Scroll to bottom so all images are scrolled past and deactivated
    const bottomY = Math.max(0, initial.scrollHeight - viewport.height);
    await scrollToYDeterministically(page, bottomY);
    await page.waitForFunction(
      () => document.querySelectorAll('.slide-in.active').length === 0,
      undefined,
      { timeout: 3000 }
    );
    const atBottom = await readDomSnapshot(page);
    assert.deepEqual(
      atBottom.images.map((i) => i.hasActiveClass),
      [false, false, false, false, false],
      '[finished] Expected all images deactivated when scrolled past at bottom'
    );

    assert.equal(pageErrors.length, 0, `[finished] Unexpected pageerrors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `[finished] Unexpected console errors: ${consoleErrors.join('; ')}`);

    return {
      url,
      httpStatus: response.status(),
      pageErrors,
      consoleErrors,
      initialActive: initial.images.map((i) => i.hasActiveClass),
      atImage0Active: atImage0.images.map((i) => i.hasActiveClass),
      atImage2Active: atImage2.images.map((i) => i.hasActiveClass),
      atBottomActive: atBottom.images.map((i) => i.hasActiveClass),
    };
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
    const serverReadiness = await checkServerResponse(`${baseUrl}${STARTER_REL}`);
    assert.equal(serverReadiness.statusCode, 200, `Expected HTTP 200 from server readiness check, got ${serverReadiness.statusCode}`);

    browser = await chromium.launch({ headless: true });

    // Two fresh browser contexts for 1280x800 desktop checks
    const desktopCtx1 = await runStarterContextCheck(
      browser,
      baseUrl,
      { width: 1280, height: 800 },
      'context-1',
      path.join(WORK_DIR, 'regression-1280x800.png')
    );
    const desktopCtx2 = await runStarterContextCheck(
      browser,
      baseUrl,
      { width: 1280, height: 800 },
      'context-2',
      null
    );
    assert.deepEqual(
      desktopCtx1.normalizedInitial,
      desktopCtx2.normalizedInitial,
      'Normalized 1280x800 DOM states must be identical across two fresh browser contexts'
    );

    // Two fresh browser contexts for 360x800 narrow viewport checks
    const mobileCtx1 = await runStarterContextCheck(
      browser,
      baseUrl,
      { width: 360, height: 800 },
      'context-3',
      path.join(WORK_DIR, 'regression-360x800.png')
    );
    const mobileCtx2 = await runStarterContextCheck(
      browser,
      baseUrl,
      { width: 360, height: 800 },
      'context-4',
      null
    );
    assert.deepEqual(
      mobileCtx1.normalizedInitial,
      mobileCtx2.normalizedInitial,
      'Normalized 360x800 DOM states must be identical across two fresh browser contexts'
    );

    // Independent reference check for index-FINISHED.html
    const finishedReference = await runFinishedReferenceCheck(browser, baseUrl);

    const results = {
      taskId: 'R57-T005',
      executedAt: new Date().toISOString(),
      toolVersions: {
        node: process.version,
        npm: getNpmVersion(),
        playwright: playwrightPkg.version,
        chromium: browser.version(),
      },
      serverReadiness,
      status: 'passed',
      starter: {
        desktopContext1: desktopCtx1,
        desktopContext2: desktopCtx2,
        desktopContextsIdentical: true,
        mobileContext1: mobileCtx1,
        mobileContext2: mobileCtx2,
        mobileContextsIdentical: true,
        observedMobileHorizontalOverflow: {
          clientWidth: mobileCtx1.initial.clientWidth,
          scrollWidth: mobileCtx1.initial.scrollWidth,
          horizontalOverflow: mobileCtx1.initial.horizontalOverflow,
        },
      },
      finishedReference,
    };

    fs.writeFileSync(REGRESSION_JSON_PATH, JSON.stringify(results, null, 2) + '\n', 'utf8');
    console.log('PASS: tests/course/r57-t005.mjs (all assertions passed)');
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
      console.error('FAIL: tests/course/r57-t005.mjs');
      console.error(testError);
      process.exitCode = 1;
    } else if (cleanupError) {
      console.error('CLEANUP ERROR: tests/course/r57-t005.mjs');
      console.error(cleanupError);
      process.exitCode = 1;
    }
  }
}

run();
