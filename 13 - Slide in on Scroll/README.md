# 13 - Slide in on Scroll

Starter files and completed solution for Day 13 of JavaScript30.

## Running Locally

Serve this folder with any static HTTP server (or open `index-START.html` directly in a browser), for example:

```bash
python3 -m http.server 8000 --directory "13 - Slide in on Scroll"
```

Then open `http://localhost:8000/index-START.html`.

## Scroll Animation Regression Test (`R57-T005`)

`tests/course/r57-t005.mjs` verifies:
- Deterministic local SVG fixtures for all five `unsplash.it` image requests and the `fav.farm` favicon request
- Identical normalized DOM states across fresh `1280x800` and `360x800` browser contexts
- Starter DOM/CSS preservation (`5` `.slide-in` images, alignment classes, initial `opacity: 0`, transforms, `0.5s` transition) and confirmation that `index-START.html` remains inactive on scroll
- Independent reference verification of `index-FINISHED.html` scroll-triggered `.active` transitions
- Zero unexpected `pageerror` or `console.error` events

Prerequisites: Node.js (`>=18`) and the `playwright` npm package with Chromium installed.

Run from the repository root:

```bash
node tests/course/r57-t005.mjs
```
