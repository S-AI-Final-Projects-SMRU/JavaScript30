# 10 - Hold Shift and Check Checkboxes

Starter files and completed solution for Day 10 of JavaScript30.

## Running Locally

Serve this folder with any static HTTP server (or open `index-START.html` directly in a browser), for example:

```bash
python3 -m http.server 8000 --directory "10 - Hold Shift and Check Checkboxes"
```

Then open `http://localhost:8000/index-START.html`.

## DOM Lifecycle Regression Test (`R57-T004`)

`tests/course/r57-t004.mjs` verifies:
- Baseline DOM and CSS layout across `1280x800` and `360x800` viewports (9 `.item` rows, 9 unchecked checkboxes, `#ffc600` background, `.inbox` `max-width: 400px`, no horizontal overflow)
- Native checkbox toggling, `input:checked + p` computed styles (`#F9F9F9`, `line-through`), starter Shift+click behavior, and single-event-per-interaction guarantees
- Repeated check/uncheck cycles and DOM stability without leaked nodes or unexpected `pageerror` events
- Page reload reset behavior and fresh `BrowserContext` isolation
- An isolated CSS toggle harness (separate from the starter page) verifying repeated checked/unchecked style transitions

Prerequisites: Node.js (`>=18`) and the `playwright` npm package with Chromium installed.

Run from the repository root:

```bash
node tests/course/r57-t004.mjs
```
