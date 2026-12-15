# 20 - Speech Detection

## Lesson Overview

This folder contains the JavaScript30 Lesson 20 files:

- `index-START.html`: Starter template that aliases `window.SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;` and provides the notebook-styled `<div class="words" contenteditable>` region.
- `index-FINISHED.html`: Completed Speech Detection app that creates a `SpeechRecognition` instance, renders interim and final speech transcripts into `.words` `<p>` elements, and restarts recognition on `end`.

## How to Run Locally

Serve the repository over HTTP from the repository root (for example, using Python):

```bash
python3 -m http.server 8000
```

Then open:

```text
http://127.0.0.1:8000/20%20-%20Speech%20Detection/index-START.html
```

## How to Run the Regression Test

From the repository root, run:

```bash
node tests/course/r57-t010.mjs
```

The Playwright + Chromium regression test starts an ephemeral local HTTP server, waits for server readiness, deterministically stubs `window.webkitSpeechRecognition` (no real microphone or physical hardware required), verifies `index-START.html` in a fresh browser context (API alias, simulated recognition events, `contenteditable` `input` behavior, computed notebook layout/styles, and zero page/console errors), verifies that a temporary deliberate CSS mutation breaking `.words` `line-height: 3rem;` fails for the intended behavioral reason, and writes machine-readable results to `work/R57-T010/results.json`.
