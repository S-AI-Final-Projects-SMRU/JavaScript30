# 23 - Speech Synthesis

## Motion & Accessibility Notes

- **Motion**: This lesson page is static and contains no CSS animations, CSS transitions, or JavaScript-driven motion. No artificial animations or `prefers-reduced-motion` overrides were added.
- **Keyboard Focus Fix**: The original stylesheet applied `outline: 0;` to all form controls and buttons, hiding keyboard focus indicators. [style.css](./style.css) now restores visible keyboard focus using `:focus-visible` (`outline: 3px solid #1a1a1a; outline-offset: 2px;`) for high contrast against both `#F7F7F7` inputs and `#ffc600` buttons without clipping inside `.voiceinator`.

## Regression Test

Run the Playwright verification suite (tests `1280x800` and `360x800` viewports under both `prefers-reduced-motion: no-preference` and `reduce` with stubbed `speechSynthesis`):

```bash
node tests/course/r57-t009.mjs
```
