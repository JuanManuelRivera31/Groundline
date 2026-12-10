# ADR-0016: Demo page visual system: dark direction, self-hosted Geist, tokens and budgets

- Status: Accepted
- Date: 2026-12-10

## Context

The demo page from S4b (ADR-0014) had approved content, but its serif headings rendered as Palatino or Times on Windows, and it looked dated. S4d redesigns it to look current and energetic while staying sober. Constraints:
- the engine and the API do not change;
- the figures come from `evals/plausible/REPORT.md` as they are, and the missed citation target stays visible;
- the CSP in `_headers` does not change: no CDN, no Google Fonts, no external images or scripts;
- WCAG 2.2 AA, keyboard, visible focus, `prefers-reduced-motion`, mobile-first, no UI framework.

## Decision

### Direction
- **Chosen by the owner at a design checkpoint.** Two local mockups were compared: "Dark, product-led" (A) and "Light, bold" (B). A was chosen, with amendments.
- **The whole page is dark.**
  - Sections alternate between a base background and a slightly lighter band, separated by 1 px rules.
  - The hero has a fine CSS grid (linear gradients, masked) and a soft green radial glow. The final call to action repeats the glow.
- **The live widget sits in the hero.** On desktop it is sticky on the right and stops at the end of the hero. On narrow screens it comes after the "Try it" intro and before the six chips.
- **The chat is never empty.** It shows a real `/v1/ask` response recorded from the demo in S4b (`apps/site/src/example.ts`) as a labelled example, through the widget's `showExample()` (ADR-0015 amendment). The first real question removes it.

### Typography: Geist and Geist Mono, self-hosted
- **Source.** `vercel/geist-font`, tag v1.9.2 (commit `ef2597c`), files `fonts/Geist/variable/Geist[wght].ttf` (sha256 `73894e04…9659`) and `fonts/GeistMono/variable/GeistMono[wght].ttf` (sha256 `87c2aff9…af0d`).
- **License.** `LICENSE.txt`: "Copyright (c) 2023 Vercel, in collaboration with basement.studio … licensed under the SIL Open Font License, Version 1.1." No Reserved Font Name is declared, so a subset may keep the name.
  - The license is shipped as `/licenses/geist-OFL.txt` and named in `NOTICE`.
  - Inter, the planned alternative, was not needed.
- **Subset**, made with fontTools 4.69.1 and brotli 1.2.1 in a venv under `data/` (not committed):
  - `fonttools varLib.instancer wght=400:700`, then `pyftsubset --flavor=woff2 --layout-features+=tnum`;
  - unicodes: the usual "latin" range plus U+2190–2193, U+2212 and U+2264–2265 (arrows, minus, ≤ ≥);
  - the same range is the `@font-face` `unicode-range`, and a test checks that every character on the page and on the OG template falls inside it.
- **Result:** Geist 19.9 KB and Geist Mono 20.0 KB. The full weight axis would have been about 28 KB each, and the untouched variable WOFF2 files 68–70 KB each.
- **Delivery.**
  - The files are named after their content hash (`geist-latin.113497fd.woff2`, `geist-mono-latin.b833a24d.woff2`; a test recomputes it), so `/fonts/*` is cached as `public, max-age=31536000, immutable` (`_headers`; the CSP line is untouched).
  - Both are preloaded with `crossorigin`, and use `font-display: swap`.
- **Metric-matched fallbacks.** Size-adjusted local fonts keep the swap from moving the layout. The first values, from letter-frequency averages, still let the headline wrap differently. The final values are the width ratio of the page's own text (body, headings, figures) in Geist and in the local font, measured in Chrome:

  | Face | Local font | `size-adjust` | `ascent-override` | `descent-override` |
  | --- | --- | --- | --- | --- |
  | Geist 400–500 | Arial | 102.27% | 98.27% | 28.84% |
  | Geist 600–700 | Arial Bold | 100.62% | 99.88% | 29.32% |
  | Geist Mono | Courier New | 99.98% | 100.52% | 29.5% |

  The overrides are Geist's own ascent (1.005 em) and descent (0.295 em) divided by `size-adjust`.
- **No `ch` widths.** Maximum widths use `em`, because `ch` is the width of each font's "0": 0.663 em in Geist against 0.556 em in Arial, which changed line breaks during the swap.
- **Result:** with the WOFF2 requests blocked, every hero and section box has the same position and size as with Geist, at 1440, 1024 and 390 px.
- **Both fonts are preloaded.** Without the Geist Mono preload, the throttled mobile LCP median improved by 68 ms (2060 vs 2128 ms). But one desktop run then shifted by CLS 0.093.
- **Scale.**
  - H1: 36–40 px on mobile and 56–64 px on desktop, letter-spacing −0.035 em, weight 650.
  - `text-wrap: balance` on headings and `pretty` on paragraphs.
  - Geist Mono for figures, prices, step numbers, labels and code.

### Tokens and contrast
- **Every colour is a hex token in the `:root` block of `site.css`.**
  - The brand green is `#3fdc98` on dark, with `#03130c` text on green buttons.
  - The only state colour is amber `#f6b955` on `#2b2111`, for the missed target and the limitations.
- **`apps/site/test/palette.test.ts`** reads the tokens from the CSS and checks 28 pairs:
  - text ≥ 4.5:1;
  - focus rings, step icons and limitation markers ≥ 3:1.

  It also fails if a hex colour appears outside the token block. `rgba()` is allowed only for shadows, the glow, the grid and hover tints.
- **The chat uses the widget's dark palette** (`data-theme="dark"`, ADR-0015 amendment), checked by the widget's own contrast test. The first review used the light chat, and the white panel looked cut out of the dark page. The light palette stays the default for client sites.

### Icons and motion
- **Icons.**
  - Ten Lucide 1.89.0 icons (ISC; five derive from Feather, MIT) sit in an inline `<symbol>` sprite, with a 1.75 stroke and `aria-hidden`.
  - Notices are in `NOTICE` and `/licenses/lucide.txt`.
  - There are no brand logos: the contact links are text.
- **Interactions are CSS only:** hover lift, border and shadow, visible focus, smooth scrolling. All of it is off with `prefers-reduced-motion`. There is no scroll-triggered animation.
- **No layout shift from the widget.** The chat's box is reserved before the script defines the element (`height: var(--gl-height)`, and `:not(:defined)` placeholder).

### Budgets and measurement
- **First visit to `/`:** at most 150 KB.
  - `apps/site/build.ts` derives the files from the page (its `<link>` and `<script>` references and the stylesheet's `url()`s). It counts text as gzip and WOFF2 and PNG as is, because they are already compressed.
  - The build fails over budget. Today it is **61.8 KB**.
  - `widget.js` keeps its 30 KB gzip budget (8.5 KB).
- **`pnpm vitals --url <base>`** measures LCP, CLS and FCP over CDP with the installed Chrome and the cache disabled:
  - desktop: 1440×900, no throttling;
  - mobile: 390×844 at DPR 2, with Lighthouse's "Slow 4G" DevTools values (`requestLatencyMs` 150 × 3.75 = 562.5, `downloadThroughputKbps` 1.6 × 1024 × 0.9 = 1474.56, `uploadThroughputKbps` 750 × 0.9 = 675) and `cpuSlowdownMultiplier` 4.

  CLS uses session windows, and the command fails when CLS is ≥ 0.05.

### Social preview
- `/og/` is an unlinked, `noindex` template in the page's style.
- `pnpm og:image` captures it at 1200×630 into `og-image.png`.
- The page declares it with absolute `og:image` and `twitter:card` `summary_large_image`.
- `robots.txt` still blocks only `/admin/` and `/v1/`, and a test pins that.

## Consequences

- **Every visit now downloads 40 KB of fonts.** The first-visit budget includes them. The fonts are cached for a year and are not re-downloaded until their content changes.
- **The demo page no longer uses system fonts.** The widget on client sites still does, unless the host sets `--gl-font`.
- **Regenerating the fonts needs Python with fontTools.** It is documented here and is not part of `pnpm install`.
- **Android has no Arial or Courier New.** There, the generic fallback is not metric-matched; with the preload, the swap usually happens before first paint.

## Sources

- Geist license, read 2026-12-09: https://raw.githubusercontent.com/vercel/geist-font/main/LICENSE.txt and https://raw.githubusercontent.com/vercel/geist-font/main/OFL.txt
- Geist v1.9.2 tag (commit `ef2597cfc42f4797676df105517ccc0a1cfa6569`): https://github.com/vercel/geist-font/releases
- Lucide license and tag 1.89.0 (published 2026-12-08): https://github.com/lucide-icons/lucide/blob/1.89.0/LICENSE
- fontTools 4.69.1 (2026-11-25) and brotli 1.2.1 (2026-10-22), from PyPI's JSON API.
- Lighthouse throttling constants. Lighthouse imports them from `@paulirish/trace_engine`: https://github.com/ChromeDevTools/devtools-frontend/blob/main/front_end/models/trace/lantern/simulation/Constants.ts
- Gemini API Additional Terms of Service, "Effective March 23, 2026", read 2026-12-10 (https://ai.google.dev/gemini-api/terms redirects to https://aistudio.google.com/docs/terms). The demo's FAQ sentence on data use rests on them:
  - for Unpaid Services, Google uses submitted content "to provide, improve, and develop" its products, and human reviewers may read it;
  - for Paid Services, "Google doesn't use your prompts … or responses to improve our products", with limited logging for abuse detection;
  - Gemini API access is a Paid Service "only when accessing the API through a Cloud Project associated with an active billing account". The FAQ therefore says "a paid account (a Google Cloud project with billing enabled)".
- WCAG 2.2, 1.4.3 and 1.4.11: https://www.w3.org/TR/WCAG22/
