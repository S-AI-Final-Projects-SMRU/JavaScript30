# R57-T010 Test Report

**Task:** Speech Detection Regression Test (Issue #10)
**Target:** `20 - Speech Detection/index-START.html`
**Test Script:** `tests/course/r57-t010.mjs`
**Machine-Readable Results:** `work/R57-T010/results.json`

## Environment Versions

- **Node.js:** `v26.14.0`
- **npm:** `11.21.3`
- **Playwright:** `1.65.2`
- **Chromium:** `159.0.8154.6`

## Execution Summary

- **Command:** `node tests/course/r57-t010.mjs`
- **HTTP Readiness:** `GET http://127.0.0.1:56915/20%20-%20Speech%20Detection/index-START.html` -> `200 OK` (`text/html; charset=utf-8`, `1165` bytes)
- **Overall Result:** `PASS`
- **Correct Fixture:** `PASS` (`0` page errors, `0` console errors)
- **Deliberate Mutation Fixture:** `DETECTED` (`AssertionError: .words line-height must be 3rem (30px)`, `0` page errors, `0` console errors)

## Test Scenarios & Expected vs. Actual

| Scenario | Input / Action | Expected | Actual | Status |
| :--- | :--- | :--- | :--- | :--- |
| `speech-recognition-alias-and-stub` | Remove `window.SpeechRecognition`, stub `window.webkitSpeechRecognition`, simulate `start`, interim `result` (`"hello speech"`), final `result` (`"hello speech detection"`), and `end` | `window.SpeechRecognition === window.webkitSpeechRecognition`, `startCount === 1`, interim text `"hello speech"`, final paragraphs `["hello speech detection", ""]`, `endEvents === 1` | Matched all expected values | PASS |
| `contenteditable-and-input-event` | Verify `.words[contenteditable]`, click `.words`, type `"Speech detection regression check"` | `isContentEditable === true`, `inputCount > 0`, `textContent === "Speech detection regression check"` | `isContentEditable: true`, `inputCount: 33`, `textContent: "Speech detection regression check"` | PASS |
| `computed-layout-and-styles` | Inspect `body`, `.words`, and `.words::before` computed styles | `body` `#ffc600` / `20px`; `.words` `max-width: 500px`, `line-height: 30px`, `padding: 10px 20px 10px 50px`, `background-size: 100% 30px`; `.words::before` `left: 30px`, `width: 4px`, `rgb(239, 228, 228)` | Matched all computed style assertions | PASS |
| `deliberate-mutation-detection` | Serve temporary mutated HTML changing `.words` `line-height: 3rem;` to `line-height: 1.5rem;` in a fresh browser context | Fails with `AssertionError` identifying `.words` `line-height` misalignment (`30px` vs `15px`), with `0` page/console errors | Failed with `AssertionError: .words line-height must be 3rem (30px) ('15px' !== '30px')`, `0` page/console errors | PASS |
