# ADR-0015: The widget is a dependency-free web component that fails to "unavailable"

- Status: Accepted
- Date: 2026-11-30

## Context

Each client gets the support agent through one script tag on their own site. The script must:
- be small;
- coexist with any page's CSS and framework;
- survive a strict Content-Security-Policy;
- never show a broken state.

ADR-0013 adds one more requirement. `/v1/ask` runs above the Workers Free CPU limit, so a request may be cut, and the browser then receives Cloudflare's 1102 HTML page instead of JSON.

## Decision

### Shape
- **Embed.** `<script src="…/widget.js" data-api="…" defer>` registers `<groundline-chat>`.
  - When the page has no such element, the script adds a floating one: a launcher button and a dialog.
  - Otherwise it upgrades the elements already there. `inline` makes an always-open panel, which is what the demo page uses.
  - `data-api` defaults to the script's origin.
  - **Options:** `data-title`, `data-demo` (the demo's hand-off confirmation) and `data-support-url` (a contact link for when nothing could be recorded).
- **No UI framework.** The widget is TypeScript and the DOM in shadow DOM, bundled with esbuild into one IIFE.
  - **Budget:** 30 KB gzip, enforced by `pnpm build:site` and a test. It measures **8.0 KB gzip** (21.7 KB raw).
- **Styles** go in through `adoptedStyleSheets`, so a `style-src 'self'` CSP does not block them. A `<style>` element is only the fallback for engines without constructable stylesheets.
- **Safe rendering.** Every string from the visitor or the API goes in through `textContent` and `createTextNode`; nothing is parsed as HTML. A small Markdown subset is rendered as DOM nodes:
  - paragraphs, lists, fenced code, inline code and bold;
  - `[text](https://…)` links and bare URLs;
  - `[n]` markers, which become links to `sources[n].url`.
  Only `http(s)` URLs become links.
- **Sources.** Below the answer comes the numbered source list. Each source's verbatim quotes are a `role="tooltip"` element referenced by `aria-describedby`. It shows on hover or focus and is dismissed with Escape (WCAG 1.4.13).

### One view per outcome
The status mapping is a pure function (`viewFor`), tested for every case:

| Outcome | What the visitor sees |
| --- | --- |
| `answered` | Answer with `[n]` links and sources; a hand-off button only if `handoff_offered` |
| `insufficient` | "I don't know" label, the engine's text, any articles, and "Talk to a human" |
| `handoff` | "This needs a person" label, the explanation, and the button |
| `declined` | "I can't help with that" label and the refusal; a button only if `handoff_offered` |
| `unavailable`, `articles_only` | "Our assistant is busy", the text without the article lines, the articles as links, and the button |
| `region_blocked` | The API's fixed message, with no button |
| HTTP 5xx or 403, a timeout (25 s), a network error, a body that is not `application/json` or not valid JSON, or JSON of another shape (the 1102 page, a proxy error) | Treated as unavailable: "Our assistant is busy" and the button |
| HTTP 429 | The API's message and the wait from `Retry-After`; no button |
| HTTP 400 or 413 with an API message | That message, for example "question too long" |

### Hand-off
- **"Talk to a human"** calls `POST /v1/handoff {conversation_id}`. The call is idempotent on the API side.
  - With `data-demo`, the confirmation reads exactly: "In this demo, requests are not sent to anyone. In a real deployment they go to your support team."
  - Without it, the widget shows the API's own message.
- **When there is no conversation** (the API never answered), there is nothing to record. The widget says so ("Nothing was recorded, because the assistant could not be reached") and shows `data-support-url` when it is set. It never pretends a case exists.

### Privacy and accessibility
- **Privacy.**
  - Each question is sent on its own, with no history and no `lang`.
  - The history lives only in the page's DOM: no `localStorage`, `sessionStorage` or cookies (tested), and requests use `credentials: "omit"`.
  - A fixed notice reads: "AI answers can be wrong — check the cited source. Don't share personal information."
- **Accessibility.**
  - The launcher has `aria-expanded` and `aria-controls`.
  - The floating panel is a labelled `role="dialog"`; Escape closes it and returns focus to the launcher.
  - The message log is `role="log"` with `aria-live="polite"`, and `aria-busy` is set while waiting.
  - The question field has a `<label>`, focus is visible, and `prefers-reduced-motion` is respected.
  - On screens under 480 px the floating panel is full-screen.
- **Colour contrast.** A test computes the WCAG contrast of every text pair in the palette (≥ 4.5:1) and of borders and focus rings (≥ 3:1).

### The panel reuses the renderer
`apps/admin` imports `@groundline/widget/render`, so stored answers look the same in the panel as in the widget.

## Consequences

- **Client CSP.** A client site's CSP needs `script-src` for the widget's origin and `connect-src` for the API. No `unsafe-inline` is required.
- **No conversation memory.** Follow-up questions such as "and how do I undo that?" are answered on their own. This matches the engine, which was measured on single questions.
- **Unstyled engines.** Browsers without custom elements or shadow DOM (none current) would show nothing. The `<noscript>` text covers only disabled JavaScript.

## Sources

- `ShadowRoot.adoptedStyleSheets` (Baseline, widely available since March 2023; MDN, last modified 2024-07-26): https://developer.mozilla.org/en-US/docs/Web/API/ShadowRoot/adoptedStyleSheets
- CSP `style-src`, MDN, last modified 2025-12-15, read 2026-11-30:
  - inline `<style>` blocks and style attributes are blocked;
  - "styles properties that are set directly on the element's `style` property will not be blocked";
  - for the CSSOM methods that parse CSS strings, "no browser currently blocks these methods".

  The local `wrangler dev` run served the real `_headers` CSP, and headless Chrome showed the widget and the chart swatches fully styled.

  https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src
- WCAG 2.2, 1.4.3 Contrast (Minimum), 1.4.11 Non-text Contrast, 1.4.13 Content on Hover or Focus: https://www.w3.org/TR/WCAG22/
- WAI-ARIA Authoring Practices, dialog and tabs patterns: https://www.w3.org/WAI/ARIA/apg/patterns/
- happy-dom 21.0.4 (test DOM) from the npm registry (`npm view happy-dom time`, published 2026-10-20)

## Amendment (2026-12-10, S4d): theme variables and a recorded example

- **Theme variables.** A host page sets them on `<groundline-chat>` (or, for the fonts, on any ancestor):
  - **`--gl-font` and `--gl-font-mono`.** They are not declared inside the shadow root, so they inherit from the page when it sets them. `all: initial` does not reset custom properties. Unset, the chat uses the system fonts, so client sites keep them unless they choose otherwise. The demo page sets Geist (ADR-0016).
  - **`--gl-accent`**, with `--gl-accent-ink` and `--gl-accent-soft`, colours links, buttons and the launcher. The focus ring now uses the accent too, so a replaced accent also moves the ring. The default palette (accent `#087552`) is checked by the contrast test. A replacement should keep at least 4.5:1 against white.
  - **`--gl-height`** sets the inline height, as before.
- **A dark palette.** `data-theme="dark"` on the element switches every role to `DARK_PALETTE` (light text on `#0c1612`, accent `#3fdc98` with `#03130c` button text, a status colour per label) and sets `color-scheme: dark`. The contrast test checks the same pairs on both palettes. The demo page uses it, because a white panel on its near-black page looked cut out and the page's bright green does not work on white.
- **`showExample(question, response)`.** The method shows a recorded `/v1/ask` response as a labelled example ("Example — a real answer recorded from this demo") until the first real question.
  - It calls nothing, creates no conversation and never shows the hand-off button.
  - It is inserted with `aria-live="off"`, so it is not announced as a reply.
  - It is ignored once the visitor has asked something.
  - Real answers are still numbered from "Answer 1".
- **Restyle.** Radii are now 12–16 px, borders 1 px, shadows softer, and the green is new. No text or behaviour changed. `widget.js` is 8.5 KB gzip.

## Amendment (2026-12-10, S4e): amber "busy" and the cached label

- **"Our assistant is busy" is amber, not red.** It is a temporary state, not an error.
  - `busyInk`/`busyBg` now take the palette's amber status colour, the same as "I don't know", in both palettes: light `#7a4800` on `#fdf3e1`, dark `#f6b955` on `#2e2410`.
  - "Please slow down" and the over-limit character counter share these tokens, so they are amber too.
  - The contrast test gains `busyInk` on `paper` for that counter.
  - The keys stay, so a deployment can still override `--gl-busy-ink` and `--gl-busy-bg`.
- **"Cached answer from <date>"** (ADR-0017).
  - When `/v1/ask` returns `cached: true` with a valid `cached_at`, the turn ends with a muted line, for example "Cached answer from Dec 10, 2026". It comes after the sources and articles, before "Talk to a human".
  - The date is in the visitor's time zone, in a `<time datetime>` element.
  - The recorded example never shows it, and neither do statuses the API never caches.
  - Older API bodies without the fields parse as `cached: false`.
