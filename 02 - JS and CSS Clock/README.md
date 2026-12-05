# 02 - JS and CSS Clock

Starter files and completed solution for Day 2 of JavaScript30.

## Running Locally

Serve this folder with any static HTTP server (or open `index-START.html` directly in a browser), for example:

```bash
python3 -m http.server 8000 --directory "02 - JS and CSS Clock"
```

Then open `http://localhost:8000/index-START.html`.

## Asset Failure & Recovery Test (`R57-T003`)

`tests/course/r57-t003.mjs` verifies:
- Healthy loading of `index-START.html` (`.clock`, `.clock-face`, three `.hand` elements, `sans-serif` font fallback, `#018DED` + background image, zero console/page errors)
- Missing background image handling (`404` fixture activates solid `#018DED` fallback, readable `role="status"` / `aria-live="polite"` notice, and `Retry background` button)
- Genuine `Image()` retry and recovery when the background asset is restored (fires a real retry request, restores the background image, and clears the error state)

Prerequisites: Node.js (`>=18`) and the `playwright` npm package with Chromium installed (verified with Node.js `v26.14.0` and Playwright `1.65.2`).

Run from the repository root:

```bash
node tests/course/r57-t003.mjs
```
