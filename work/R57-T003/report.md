# R57-T003 Report: Asset Failure & Recovery Testing for `02 - JS and CSS Clock/index-START.html`

## Tool Versions & Environment

Checked on 2026-12-06:
- **Node.js:** `v26.14.0`
- **npm:** `11.21.3`
- **Playwright:** `1.65.2` (headless Chromium)

## Baseline Observations (Before Any Source File Changes)

The unmodified `02 - JS and CSS Clock/index-START.html` on branch `R57-T003` was served via a local `node:http` static server and tested in headless Chromium via Playwright across two fresh browser contexts:

1. **Healthy background fixture:** `https://unsplash.it/**` fulfilled with HTTP `200` (`image/png`).
2. **Failed background fixture:** `https://unsplash.it/**` fulfilled with HTTP `404` (`Not Found`).

### Baseline Inputs, Expected Checks, and Actual Results

| Scenario / Check | Expected Check | Actual Baseline Result |
|---|---|---|
| Clock DOM (`.clock`, `.clock-face`, 3 `.hand` elements) | `.clock`, `.clock-face`, `.hour-hand`, `.min-hand`, `.second-hand` present (`150×6` px) | Present in both scenarios (`handCount: 3`, each `150` × `6` px) |
| Background image request (`healthy` fixture) | `https://unsplash.it/1500/1000?image=881&blur=5` returns `200` | `status: 200` |
| Background image request (`failed` fixture) | `https://unsplash.it/1500/1000?image=881&blur=5` fails with `404` | `status: 404` |
| Appearance when background image fails | Solid `#018DED` (`rgb(1, 141, 237)`) fallback visible; readable error/fallback message and retry option expected | `html` `backgroundColor` is `rgb(1, 141, 237)` (`#018DED`), `backgroundImage` remains `url("https://unsplash.it/1500/1000?image=881&blur=5")`; **no** visible error/fallback message (`hasStatusMessage: false`) and **no** retry control (`hasRetryButton: false`) |
| Existing `font-family` declaration | `font-family` should include a generic `sans-serif` fallback | Computed `fontFamily` on `html` and `body` is `"helvetica neue"` only (no generic `sans-serif` fallback) |
| Console errors (`healthy` fixture) | `0` console errors | `0` console errors |
| Console errors (`failed` fixture) | Recorded for baseline | `1` console error: `"Failed to load resource: the server responded with a status of 404 (Not Found)"` |
| Uncaught `pageerror` events | `0` uncaught `pageerror` events | `0` uncaught `pageerror` events in both scenarios |

## Changes Made

1. **`02 - JS and CSS Clock/index-START.html`**
   - Preserved the original `.clock`, `.clock-face`, and three `.hand` elements (`.hour-hand`, `.min-hand`, `.second-hand`) and `#018DED` background color.
   - Added a generic `sans-serif` font fallback (`font-family: 'helvetica neue', sans-serif;`).
   - Added an accessible `#bg-status` fallback banner (`role="status"`, `aria-live="polite"`, hidden by default) with high-contrast styling (`rgba(15, 23, 42, 0.92)` background, `#ffffff` text) and a `#retry-bg-btn` button.
   - Added `loadBackgroundImage()` using `new Image()` to detect background image load/failure, apply `html.bg-fallback` (`background-color: #018DED; background-image: none;`) on error, and genuinely retry loading `https://unsplash.it/1500/1000?image=881&blur=5` when the retry button is clicked—restoring the background image and clearing the error state on `onload`.
2. **`tests/course/r57-t003.mjs`**
   - Added standalone Playwright `.mjs` test suite with an embedded `node:http` static server, fresh browser contexts (`withFreshPage`), deterministic `page.route()` fixtures for healthy (`200`), failed (`404`), failed-retry (`404` -> `404`), and restored (`404` -> `200`) background image states, strict `console.error` filtering (allowing only expected `status of 404` messages when failing), `pageerror` tracking (`0` in all tests), and `try/finally` browser/server cleanup.
3. **`02 - JS and CSS Clock/README.md`**
   - Added concise instructions for serving the lesson locally and running `node tests/course/r57-t003.mjs`.

## Final Test Results (Executed After All Edits)

- **Command:** `node tests/course/r57-t003.mjs`
- **Exit Code:** `0`
- **Output:**
  ```text
  PASS: tests/course/r57-t003.mjs (all assertions passed)
  ```

### Expected vs Actual Results

| Scenario / Check | Expected Result | Actual Result |
|---|---|---|
| Healthy load (`200` fixture) | `.clock`, `.clock-face`, 3 `.hand`s present; `sans-serif` fallback; `#018DED` + `unsplash.it` background; `#bg-status` hidden; `0` console/page errors | PASS |
| Failed load (`404` fixture) | `html.bg-fallback` applied; solid `#018DED` (`rgb(1, 141, 237)`) fallback; `backgroundImage: none`; readable `role="status"` / `aria-live="polite"` message + `#retry-bg-btn` visible; clock DOM intact; only expected `404` console error; `0` uncaught `pageerror`s | PASS |
| Failed retry (`404` -> click Retry while still `404`) | Genuine new image request (`requestCount > requestsBeforeRetry`); `html.bg-fallback` remains active; error message remains visible; `#retry-bg-btn` re-enabled; clock DOM intact; only expected `404` console errors; `0` uncaught `pageerror`s | PASS |
| Asset restored + Retry clicked (`404` -> `200`) | Genuine retry request (`>= 1`) sent to `unsplash.it`; `bg-fallback` removed; `backgroundImage` restored; `#bg-status` hidden and cleared; only expected `404` console error from initial failure; `0` uncaught `pageerror`s | PASS |
