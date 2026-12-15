# 05 - Flex Panel Gallery

This lesson demonstrates a CSS Flexbox panel gallery with click-to-expand panels.

## Behavior & Fallbacks

- **Supported Flexbox path:** `.panels` uses `display: flex` and each `.panel` expands (`flex: 5`) when clicked (`.open`), then reveals its top and bottom text via `.open-active` once `transitionend` fires for the `flex` / `flex-grow` transition.
- **Unsupported Flexbox fallback:** Uses `@supports not (display: flex)` and a `CSS.supports('display', 'flex')` check (`html.no-flexbox`) to fall back to a stacked `display: block` layout, keep panel text visible, and display a readable fallback notice.
- **Reduced-motion behavior:** Respects `@media (prefers-reduced-motion: reduce)` by disabling CSS transitions and toggling `.open-active` immediately on click so panel text never remains hidden when `transitionend` does not fire.

## Running the Test

Run the Playwright verification script from the repository root:

```bash
node tests/course/r57-t006.mjs
```

Test results are saved to `work/R57-T006/results.json`.

> **Note:** The unsupported-Flexbox test is a simulated path using a `CSS.supports` stub in Chromium, not a real legacy-browser test.
