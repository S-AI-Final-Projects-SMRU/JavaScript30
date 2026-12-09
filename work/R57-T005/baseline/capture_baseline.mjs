import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

const ROOT_DIR = '/Users/anshuyadav/JavaScript30';
const require = createRequire(path.join(ROOT_DIR, 'package.json'));
const { chromium } = require('playwright');
const playwrightPkg = require(path.join(ROOT_DIR, 'node_modules/playwright/package.json'));

const BASELINE_DIR = path.join(ROOT_DIR, 'work', 'R57-T005', 'baseline');
fs.mkdirSync(BASELINE_DIR, { recursive: true });

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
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

function makeSvg(width, height, label) {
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
      const w = Number(unsplashMatch[1]);
      const h = Number(unsplashMatch[2]);
      routedRequests.push({ url, fixture: `svg:${w}x${h}` });
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: makeSvg(w, h, `${w}x${h}`),
      });
    }
    if (url.startsWith('https://fav.farm/')) {
      routedRequests.push({ url, fixture: 'svg:16x16-favicon' });
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: makeSvg(16, 16, 'icon'),
      });
    }
    routedRequests.push({ url, fixture: 'aborted-unexpected-external' });
    return route.abort();
  });
  return routedRequests;
}

async function inspectPageState(page) {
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
        float: cs.cssFloat,
        marginLeft: cs.marginLeft,
        marginRight: cs.marginRight,
        rect: {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        },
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
      imageCount: images.length,
      images,
    };
  });
}

async function runInspection(browser, baseUrl, relPath, viewport, captureScreenshotName) {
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
    const url = `${baseUrl}${relPath}`;
    const response = await page.goto(url, { waitUntil: 'load' });
    const initial = await inspectPageState(page);

    let screenshotPath = null;
    if (captureScreenshotName) {
      screenshotPath = path.join(BASELINE_DIR, captureScreenshotName);
      await page.screenshot({ path: screenshotPath, fullPage: true });
    }

    // Scroll through target positions (each image's half-shown point + bottom)
    const scrollTargets = [
      ...initial.images.map((img) => ({
        label: `image-${img.index}-half-shown`,
        y: Math.max(0, Math.round(img.offsetTop + img.height / 2 - viewport.height + 50)),
      })),
      { label: 'scroll-middle', y: Math.round(initial.scrollHeight / 2) },
      { label: 'scroll-bottom', y: Math.max(0, initial.scrollHeight - viewport.height) },
    ];

    const scrollSnapshots = [];
    for (const target of scrollTargets) {
      await page.evaluate((y) => window.scrollTo(0, y), target.y);
      await page.waitForTimeout(100);
      const stateAfterDebounce = await inspectPageState(page);
      await page.waitForTimeout(550);
      const stateAfterTransition = await inspectPageState(page);
      scrollSnapshots.push({
        label: target.label,
        requestedY: target.y,
        actualScrollY: stateAfterTransition.scrollY,
        activeFlagsAfterDebounce: stateAfterDebounce.images.map((i) => i.hasActiveClass),
        activeFlagsAfterTransition: stateAfterTransition.images.map((i) => i.hasActiveClass),
        opacitiesAfterTransition: stateAfterTransition.images.map((i) => i.opacity),
        transformsAfterTransition: stateAfterTransition.images.map((i) => i.transform),
      });
    }

    // Scroll back to top
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(650);
    const backToTop = await inspectPageState(page);

    return {
      url,
      httpStatus: response ? response.status() : null,
      viewport,
      screenshotPath,
      routedRequests,
      pageErrors,
      consoleErrors,
      initial,
      scrollSnapshots,
      backToTop: {
        scrollY: backToTop.scrollY,
        activeFlags: backToTop.images.map((i) => i.hasActiveClass),
        opacities: backToTop.images.map((i) => i.opacity),
      },
    };
  } finally {
    await context.close();
  }
}

async function main() {
  const { server, baseUrl } = await startStaticServer(ROOT_DIR);
  let browser;
  try {
    browser = await chromium.launch({ headless: true });

    const starter1280 = await runInspection(
      browser,
      baseUrl,
      '/13%20-%20Slide%20in%20on%20Scroll/index-START.html',
      { width: 1280, height: 800 },
      'baseline-1280x800.png'
    );
    const starter360 = await runInspection(
      browser,
      baseUrl,
      '/13%20-%20Slide%20in%20on%20Scroll/index-START.html',
      { width: 360, height: 800 },
      'baseline-360x800.png'
    );
    const finished1280 = await runInspection(
      browser,
      baseUrl,
      '/13%20-%20Slide%20in%20on%20Scroll/index-FINISHED.html',
      { width: 1280, height: 800 },
      null
    );
    const finished360 = await runInspection(
      browser,
      baseUrl,
      '/13%20-%20Slide%20in%20on%20Scroll/index-FINISHED.html',
      { width: 360, height: 800 },
      null
    );

    const results = {
      taskId: 'R57-T005',
      capturedAt: new Date().toISOString(),
      toolVersions: {
        node: process.version,
        npm: execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(),
        playwright: playwrightPkg.version,
        chromium: browser.version(),
      },
      inputs: {
        starterPath: '13 - Slide in on Scroll/index-START.html',
        finishedPath: '13 - Slide in on Scroll/index-FINISHED.html',
        viewports: [
          { width: 1280, height: 800 },
          { width: 360, height: 800 },
        ],
        localFixtures: ['400x400', '400x401', '200x500', '200x200', '16x16-favicon'],
      },
      expected: {
        starter: {
          imageCount: 5,
          allImagesLoaded: true,
          initialActiveCount: 0,
          initialOpacity: '0',
          scrollChangesActiveState: false,
          pageErrorCount: 0,
          consoleErrorCount: 0,
        },
        finished: {
          imageCount: 5,
          allImagesLoaded: true,
          initialActiveCount: 0,
          scrollActivatesImagesWhenHalfShownAndNotScrolledPast: true,
          scrollDeactivatesImagesWhenOutsideViewportRange: true,
          pageErrorCount: 0,
          consoleErrorCount: 0,
        },
      },
      actual: {
        starter: {
          '1280x800': starter1280,
          '360x800': starter360,
        },
        finished: {
          '1280x800': finished1280,
          '360x800': finished360,
        },
      },
    };

    const outPath = path.join(BASELINE_DIR, 'baseline-results.json');
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
    console.log(`Baseline captured: ${outPath}`);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
