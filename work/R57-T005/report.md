# R57-T005 Report: Slide in on Scroll (`13 - Slide in on Scroll`)

## Tool Versions & Environment

- **Node.js:** `v26.14.0`
- **npm:** `11.21.3`
- **Playwright:** `1.65.2`
- **Chromium:** `159.0.8154.6` (headless)

## Baseline Observations (Unmodified `index-START.html` & `index-FINISHED.html`)

Captured via [capture_baseline.mjs](file:///Users/anshuyadav/JavaScript30/work/R57-T005/baseline/capture_baseline.mjs) into [baseline-results.json](file:///Users/anshuyadav/JavaScript30/work/R57-T005/baseline/baseline-results.json):

- **Starter (`13 - Slide in on Scroll/index-START.html`):**
  - Loads 5 `.slide-in` images (`400x400`, `400x401`, `200x500`, `200x200`, `400x400`) with `opacity: 0`, `transition: 0.5s`, and `translateX(±30%) scale(0.95)` transforms.
  - Defines `debounce(...)` only; no `checkSlide()` or `scroll` listener is wired up.
  - Scrolling through all target positions leaves all 5 images inactive (`hasActiveClass: false`, `opacity: "0"`).
  - At `360x800`, `scrollWidth` is `430` vs `clientWidth` `360` (`horizontalOverflow: true`) due to fixed-width `400px` floated images inside `.site-wrap`.
- **Finished (`13 - Slide in on Scroll/index-FINISHED.html`):**
  - At `1280x800`, scrolling into each image's half-shown range adds `.active` (`opacity: "1"`, `matrix(1, 0, 0, 1, 0, 0)`), and scrolling past or back to top removes `.active`.

## Changes Made

1. **[tests/course/r57-t005.mjs](file:///Users/anshuyadav/JavaScript30/tests/course/r57-t005.mjs)**
   - Embedded Node `http.createServer` bound to `127.0.0.1:0` with a server readiness check (`checkServerResponse`).
   - Deterministic `context.route(...)` interception for all 5 `http://unsplash.it/...` image requests (`400x400`, `400x401`, `200x500`, `200x200`, `400x400`) and `https://fav.farm/...`, aborting any unexpected external requests.
   - Fresh, non-reused browser contexts: two independent `1280x800` contexts and two independent `360x800` contexts for `index-START.html` (asserting identical normalized DOM states across contexts), plus an independent `1280x800` context for `index-FINISHED.html`.
   - Tracks `pageerror` and `console.error`, captures `regression-1280x800.png` and `regression-360x800.png`, writes `regression-results.json`, and cleans up browser/server in `try/finally`.
2. **[13 - Slide in on Scroll/README.md](file:///Users/anshuyadav/JavaScript30/13%20-%20Slide%20in%20on%20Scroll/README.md)**
   - Documented local static serving (`python3 -m http.server 8000 --directory "13 - Slide in on Scroll"`) and `node tests/course/r57-t005.mjs`.
3. **Unmodified files:** `13 - Slide in on Scroll/index-START.html`, `13 - Slide in on Scroll/index-FINISHED.html`, `package.json`, `package-lock.json`, and all unrelated task directories remain untouched.

## Final Test Results

- **Command:** `node tests/course/r57-t005.mjs`
- **Exit Code:** `0`
- **Output:**
  ```text
  PASS: tests/course/r57-t005.mjs (all assertions passed)
  ```

| Check | Expected Result | Actual Result |
|---|---|---|
| Local server readiness & HTTP status | HTTP `200` | PASS |
| Deterministic SVG fixtures (5 images + favicon) | All 5 images `complete: true` with exact intrinsic dimensions; no external network calls | PASS |
| Two fresh `1280x800` contexts (`index-START.html`) | Identical normalized DOM states; `horizontalOverflow: false` | PASS |
| Two fresh `360x800` contexts (`index-START.html`) | Identical normalized DOM states; existing `horizontalOverflow: true` (`430 > 360`) recorded | PASS |
| Starter scroll behaviour | All 5 `.slide-in` images remain inactive (`opacity: "0"`, `0` `.active` elements) across all scroll positions | PASS |
| Finished reference (`index-FINISHED.html`, `1280x800`) | Images gain `.active` (`opacity: "1"`, `matrix(1, 0, 0, 1, 0, 0)`) when half-shown and lose `.active` when scrolled past | PASS |
| `pageerror` / `console.error` count | `0` across all 5 contexts | PASS |

## Remaining Issues (Recorded Without Modifying Lesson Files)

1. **Mobile horizontal overflow at `360x800`:** `scrollWidth` (`430`) exceeds `clientWidth` (`360`) on both `index-START.html` and `index-FINISHED.html` because images have no responsive `max-width: 100%` constraint. Preserved intentionally to keep the original lesson CSS unchanged.
2. **External URLs in lesson HTML:** `http://unsplash.it/...` and `https://fav.farm/🔥` remain in the original HTML; automated tests handle this deterministically via local SVG route interception.
