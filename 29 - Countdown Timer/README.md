# 29 - Countdown Timer

## Entry Point
- Page URL (served from repository root): `/29%20-%20Countdown%20Timer/index.html`
- Script loaded by `index.html`: `scripts-START.js`

## Prerequisites
- Node.js (with ES module support)
- npm dependencies installed (`playwright` `^1.65.2` with Chromium installed)

## Setup and Run

```bash
npm ci
npx playwright install chromium
node --check tests/course/r57-t007.mjs
node tests/course/r57-t007.mjs
```

- `npm ci`: Installs the exact project dependencies from `package-lock.json` (including Playwright).
- `npx playwright install chromium`: Downloads and installs the Chromium browser binary used by Playwright.
- `node --check tests/course/r57-t007.mjs`: Checks the regression test script for JavaScript syntax errors without executing it.
- `node tests/course/r57-t007.mjs`: Starts a local HTTP server, runs the Playwright regression suite against `/29%20-%20Countdown%20Timer/index.html`, and saves evidence to `work/R57-T007/`.

Artifacts produced by the test:
- `work/R57-T007/results.json`
- `work/R57-T007/screenshots/desktop-1280x800.png`
- `work/R57-T007/screenshots/mobile-360x800.png`

## Layout Observations
- Desktop (`1280x800`): no horizontal overflow.
- Mobile (`360x800`): horizontal overflow exists (`scrollWidth` 566px, `clientWidth` 360px).

## Custom Countdown Walkthrough
1. **Open `/29%20-%20Countdown%20Timer/index.html`**.
   - **Expected**: Page title is `Countdown Timer`. Five preset buttons (`20 Secs`, `Work 5`, `Quick 15`, `Snack 20`, `Lunch Break`), the `#custom` form, the `minutes` input, `.display__time-left`, and `.display__end-time` are present with no horizontal overflow on desktop.
2. **Enter `1` in the `Enter Minutes` input and press `Enter`**.
   - **Expected**:
     - The page does **not** navigate or append `?minutes=1` to the URL.
     - `.display__time-left` immediately shows `1:00`.
     - `document.title` updates to `1:00`.
     - `.display__end-time` updates to `Be Back At H:MM` (one minute from current time).
     - The input resets to `""`.
3. **Submit invalid inputs (`""`, `"   "`, `"abc"`, `"0"`, `"-5"`, `"0.001"`)**.
   - **Expected**: Form submission is prevented without starting a timer or changing `.display__time-left`, `.display__end-time`, or `document.title`.
4. **Replace a running timer (`1` minute, then `0.03` minutes) and let it finish**.
   - **Expected**: Submitting `0.03` clears the previous 1-minute interval, displays `0:02`, counts down to `0:00`, stops at `0:00`, and does not resume the previous timer.
5. **Click the `20 Secs` preset button**.
   - **Expected**: `.display__time-left` updates to `0:20` and `.display__end-time` updates to `Be Back At H:MM`.
