# R57-T010 Baseline Observation

**Task:** Speech Detection Regression Test (Issue #10)
**Target:** `20 - Speech Detection/index-START.html`
**Branch:** `R57-T010`
**Base Commit:** `6ec6ec2`

## Environment Versions

- **Node.js:** `v26.14.0`
- **npm:** `11.21.3`
- **Playwright:** `1.65.2`
- **Chromium:** `159.0.8154.6`

## Original Page Inspection (`20 - Speech Detection/index-START.html`)

- **Linked external JS/CSS files:** None (all script and style rules are inline in `index-START.html`).
- **Title:** `Speech Detection`
- **Interactive form controls (`button`, `input`, `textarea`, `select`):** `0`
- **Main rendered content region:** `<div class="words" contenteditable></div>`
- **Teaching purpose:** Starter template for JavaScript30 Lesson 20 ("Speech Detection"). It aliases `window.SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;` and provides a notebook-styled `contenteditable` `.words` container where users can edit text directly and where completed speech recognition transcripts are appended as `<p>` elements.

## Baseline Behavior (Headless Chromium over Local HTTP)

- **Page errors:** `[]` (none)
- **Console errors:** `[]` (none)
- **`window.SpeechRecognition`:** `"function"` (matches `window.webkitSpeechRecognition`)
- **`.words` element:** Exists, `isContentEditable: true`, `contenteditable` attribute present.
- **Direct typing into `.words`:** Clicking `.words` and typing `"Hello speech detection"` renders `"Hello speech detection"` inside `.words`.
- **Computed styles:**
  - `body`: `background-color: rgb(255, 198, 0)`, `font-size: 20px`
  - `.words`: `max-width: 500px`, `line-height: 30px`, `padding: 10px 20px 10px 50px`, `position: relative`, `background-size: 100% 30px`
  - `.words::before`: `content: ""`, `left: 30px`, `width: 4px`, `border-right-color: rgb(239, 228, 228)`

## Native API Handling

- No real microphone or physical audio hardware was used or claimed.
- Automated tests deterministically stub `window.webkitSpeechRecognition` via `context.addInitScript` (and remove `window.SpeechRecognition` prior to page load) to verify the `window.SpeechRecognition` fallback alias and simulate `start`, `result` (interim and final), and `end` events.
