# Session S4d report: demo page redesign and conversion

- **Date:** 2026-12-09 to 2026-12-10, all times UTC.
- **Live demo:** https://groundline.thegroundline.workers.dev (Worker version `b5ee6153`).
- **Scope:** a visual redesign of `/`, without changing its approved content, plus conversion adjustments:
  - pricing with buttons, a who-builds-this card, an FAQ, a final call to action and a social preview;
  - the widget gains theme variables, a dark palette and a recorded example;
  - new budgets and a page-speed measurement.
- **Unchanged.** The engine, the API, `wrangler.toml` and the CSP line in `_headers` have no diff this session. The figures come from `evals/plausible/REPORT.md` as they are, and the missed citation target is still shown as missed.
- **No new package.** The front end is still TypeScript and CSS without a UI framework.
  - The fonts were subset once with fontTools in a venv under `data/`.
  - The icons are Lucide SVG paths copied into the page.

## 1. Outcome

| Requirement | Result |
| --- | --- |
| Design checkpoint | Two local mockups, A "Dark, product-led" and B "Light, bold", each at 1440×900 and 390×844. The owner chose **A**, with amendments |
| Typography | **Geist and Geist Mono v1.9.2**, SIL OFL 1.1 with no Reserved Font Name, verified in the official repository. Latin subsets in WOFF2 for weights 400–700: 19.9 KB and 20.0 KB. They are preloaded, use `font-display: swap`, and have metric-matched fallbacks. The license ships in `/licenses/` and `NOTICE` |
| CSP unchanged, all self-hosted | The `_headers` CSP line is identical. A test checks that every `<link>`, `<script>` and CSS `url()` is same-origin, with no `@import`, inline style or inline script. No console error or CSP violation in local or live captures |
| WCAG AA, keyboard, reduced motion | 28 page colour pairs and 18 pairs on each widget palette are checked by tests. Focus is visible on dark (`#6ae8b1`). The FAQ uses native `<details>`. Motion is CSS only and off under `prefers-reduced-motion` |
| `/` at most 150 KB with the fonts | **61.8 KB** at build: text as gzip, WOFF2 as is. Enforced by `pnpm build:site` and a test. Live in Chrome with no cache: **68.1 KB transferred**, headers included |
| `widget.js` at most 30 KB gzip | **8.5 KB** gzip, was 8.0 |
| CLS under 0.05, LCP measured | **CLS 0.0000** in every run, local and live, on desktop and on throttled mobile. LCP is in section 5 |
| Assets do not invoke the Worker | `wrangler tail`: **0 events for 54 asset requests** (18 paths × 3, fonts, OG and licenses included), and 2 events for the 2 Worker controls |
| At most 2 real Gemini questions | 2 asked. One gave `unavailable` from the live model chain; the other gave `insufficient` and a real hand-off (section 6) |
| lint, typecheck, test | Green (section 4), and CI green on `829d39a`, gitleaks included |

## 2. Design checkpoint and the owner's amendments

- **Mockups.** The two directions covered the nav, the hero with the real widget, the chips and the metrics. They lived in `data/design-mockups/`, were served locally with the site's CSP and captured in `data/screenshots-design/`. None of it is committed.
- **Amendments applied after choosing A:**
  - **The chat is never empty.** On load it shows the S4b live answer to "How can I share my stats dashboard publicly with a link?", with its `[1]` citation and source, under the label "Example — a real answer recorded from this demo".
    - It calls nothing and offers no hand-off.
    - The first real question removes it.
    - It goes through the widget's new `showExample()` method, which has tests.
  - **Mobile order:** the chat follows the "Try it" intro and comes before the chips.
    - A chip brings the chat into view only when part of it is hidden: smoothly, or instantly with reduced motion. Focus does not move.
    - On desktop the chat is sticky on the right until the end of the hero.
  - **Hero on mobile:**
    - full-width buttons of equal height;
    - the three figures as mini stats with "on a frozen test set →" below.
    - On desktop the proof line stays on one line and links to `#results`. "Open source · MIT" sits below it.
  - **Text and chips:**
    - `text-wrap: balance` on headings and `pretty` on paragraphs;
    - an "Ask →" cue on chips, on hover or focus, always visible on touch and narrow screens.
  - **Breakpoints:**
    - from 1024 px the page has two columns, with an H1 of 57.6–64 px and a chat of 420–460 px; below 1024 it stacks;
    - result cards run 1, then 2, then 3 + 2, then 5 per row.
  - **The rest of the page in style A:**
    - alternating base and band sections with 1 px rules and 64 to 128 px of spacing;
    - three numbered steps and a wide "Under load" card;
    - a comparison table that becomes cards on mobile;
    - two-column limitations;
    - offer cards with the price in Mono, three inclusions and a button;
    - a "JR" monogram card, an FAQ with a rotating +/− and a reading width of 720 px;
    - a glow band before the footer and a three-column footer.
  - **The owner's final texts** for the comparison, the FAQ, the final band and step 1.
  - **Hand-off wording.** The code sends a JSON or Slack webhook (`apps/api/src/handoff.ts`), and email only goes through a relay. So the offer now reads "webhook or Slack; email on request".
  - **A dark chat, after the review captures.**
    - The white panel looked cut out of the dark page, and the page's bright green cannot be used on white.
    - The widget gained a dark palette behind `data-theme="dark"`, checked by the same contrast pairs as the light one.
    - Client sites keep the light palette by default.
- **One FAQ sentence was adjusted after checking Google's terms.** The owner's draft said "a paid account". Google's terms define "Paid Services" for the Gemini API as access through a Cloud project with an active billing account. The page therefore says "a paid account (a Google Cloud project with billing enabled)", and ADR-0016 cites the terms.

## 3. What was built

- **`apps/site`.**
  - `index.html` and `site.css` were rewritten mobile-first.
  - `site.css` declares every colour as a token in one `:root` block.
  - `site.ts` wires the chips and shows the example; `src/example.ts` holds the recorded response.
  - New assets: `fonts/` with content-hash names, `licenses/`, the `og/` template and `og-image.png`.
  - `_headers` caches `/fonts/*` for a year, `immutable`.
- **Fonts without layout shift** (ADR-0016).
  - The first fallback values, from letter-frequency averages, still changed the headline from 3 to 4 lines. Two causes: the bold weight, and `ch` widths, because Geist's "0" is 0.663 em and Arial's is 0.556 em.
  - The fix:
    - a separate fallback face for weights 600–700 on Arial Bold;
    - `size-adjust` calibrated on the page's own text (regular 102.27%, bold 100.62%, Mono 99.98%);
    - `em` widths instead of `ch`.
  - With the WOFF2 requests blocked, every hero and section box keeps the same position and size at 1440, 1024 and 390 px.
- **`apps/widget`** (ADR-0015 amendment):
  - `--gl-font` and `--gl-font-mono` (inherited, system fonts when unset);
  - `--gl-accent`, which now also drives the focus ring;
  - `DARK_PALETTE` behind `data-theme="dark"`, and `showExample()`;
  - a restyle: 16 px radius, softer shadows, the new green.
- **Scripts:**
  - `pnpm vitals`: LCP, CLS and FCP over CDP; it fails when CLS is 0.05 or more.
  - `pnpm og:image`: the 1200×630 social preview.
  - `pnpm screenshots` gains `--live-limit`, `--skip-dashboard`, the new selectors and full pages at DPR 1.
- **Social preview.**
  - The image shows the headline, the three met figures, and "1 of 5 targets missed — every number is in the open report".
  - Open Graph tags with an absolute `og:image` of 1200×630, and `twitter:card` `summary_large_image`.
  - `robots.txt` still blocks only `/admin/` and `/v1/`.
- **Tests added:**
  - the page figures, the proof line and the OG template are compared with the REPORT.md table;
  - every page character falls inside the fonts' `unicode-range`;
  - the font hashes, preloads and `@font-face` rules agree;
  - the page palette;
  - the example, the chip scrolling and the budget;
  - the widget's example, theme variables and dark palette.

## 4. Checks

| Check | Result |
| --- | --- |
| `pnpm lint` | Clean |
| `pnpm typecheck` | Clean (root and every package) |
| `pnpm test` | **485 passed, 13 skipped** (Postgres-backed files), 44 files |
| CI on `829d39a` | "Lint, typecheck, test" success. "Secret scan (gitleaks)" success: gitleaks v8.30.1 over the full history |

**Sizes from `pnpm build:site`:**

| File | Raw | Transferred |
| --- | --- | --- |
| `index.html` | 26.7 KB | 6.8 KB gzip |
| `site.css` | 21.8 KB | 5.7 KB gzip |
| `site.js` | 1.5 KB | 0.8 KB gzip |
| **`widget.js`** | 23.3 KB | **8.5 KB** gzip |
| `fonts/geist-latin.113497fd.woff2` | 19.9 KB | 19.9 KB |
| `fonts/geist-mono-latin.b833a24d.woff2` | 20.0 KB | 20.0 KB |
| `favicon.svg` | 0.3 KB | 0.2 KB |
| **First visit to `/`** | 113.5 KB | **61.8 KB** (budget 150 KB) |
| `og-image.png` (social preview only) | 203.4 KB | 203.4 KB |

## 5. Speed (`pnpm vitals`, 3 runs per profile, cache disabled)

- **Desktop:** 1440×900 with no throttling.
- **Mobile:** 390×844 at DPR 2 with Lighthouse's "Slow 4G" DevTools values (562.5 ms latency, 1474.56 kbps down, 675 kbps up) and a 4× CPU slowdown.

| Where | Profile | LCP median | LCP max | CLS max | FCP median | LCP element |
| --- | --- | --- | --- | --- | --- | --- |
| Local (`pnpm dev:worker`, real `_headers`) | desktop | 136 ms | 620 ms | **0.0000** | 136 ms | `h1#hero-title` |
| | mobile | 1940 ms | 1956 ms | **0.0000** | 1940 ms | `h1#hero-title` |
| Live (workers.dev) | desktop | 356 ms | 700 ms | **0.0000** | 356 ms | `h1#hero-title` |
| | mobile | 1884 ms | 1884 ms | **0.0000** | 1884 ms | `h1#hero-title` |

**Font preload A/B, local, before the final calibration.** Without the Geist Mono preload, the mobile LCP median was 2060 ms against 2128 ms with it. But one desktop run then shifted by **CLS 0.093**. Both preloads stay.

## 6. Live verification

**Assets.** A filtered `wrangler tail` kept path, outcome, status, CPU and wall time only: no headers and no IP.

| Requests | Events |
| --- | --- |
| 3 rounds of 18 asset paths: `/`, `/widget.js`, `/site.js`, `/site.css`, `/favicon.svg`, both fonts, `/og-image.png`, `/og/`, `/og/og.css`, both licenses, `/admin/`, `/panel.js`, `/panel.css`, `/sample-dashboard/`, `/sample-dashboard/data.json`, `/robots.txt` | **None** |
| Controls `/v1/health` and `/favicon.ico` (no file, so the Worker answers) | 2: health `ok`, 200, CPU 7 ms, wall 56 ms; favicon.ico `ok`, 404, CPU 3 ms |

**Headers checked live:**
- `font/woff2` with `Cache-Control: public, max-age=31536000, immutable`;
- `image/png` for `/og-image.png`;
- the unchanged CSP;
- brotli on the text assets.

**Two real questions**, asked through the page by `pnpm screenshots --live --live-limit 2` at 04:12 UTC. The day's usage from `/v1/admin/daily` was 0 before them.

| Chip | HTTP | Status | Notes |
| --- | --- | --- | --- |
| How can I share my stats dashboard publicly with a link? | 200 | **`unavailable`** | gemini-3.5-flash-lite failed, then the 3 s hedge on gemini-3.1-flash-lite failed too. The visitor got the busy message, 3 relevant articles (`/docs/shared-links`, `/docs/your-plausible-experience`, `/docs/visibility`) and "Talk to a human", at about 7.3 s |
| Does Plausible offer a heatmap…? | 200 | `insufficient` | The real hand-off returned **201** |

- **The day's totals** from `/v1/admin/daily` for 2026-12-10:
  - 2 conversations, availability 0.5, p50 4.23 s and p95 7.34 s;
  - api_usage: gemini-3.5-flash-lite 2 calls (1 failed), gemini-3.1-flash-lite 1 call (1 failed);
  - no embedding row for the day.
- **Gemini use this session:** these 3 generation calls, against 200 a day.
- **No retry.** The failure is the degradation path working as designed (ADR-0013 and REPORT.md): no unchecked answer, articles and a person. It also shows the free-tier capacity risk that REPORT.md lists.
- **How it was captured.**
  - The live capture is kept as `widget-unavailable-live-desktop.png`.
  - The `answered` replays use the S4b recording again, the same response as the page's example. The raw S4d recording is kept in `data/screenshots/`.

## 7. Screenshots (`docs/screenshots/`, 36 files)

Desktop captures are 1440×900 at DPR 1. Mobile captures are 390×844 at DPR 2; full pages are at DPR 1.

| Kind | Files | Source |
| --- | --- | --- |
| Home, full page and first screen | `home-{desktop,mobile}`, `home-fold-{desktop,mobile}` | Live |
| Chat with the recorded example | `widget-example-{desktop,mobile}` | Live |
| Real answers this session | `widget-insufficient-desktop`, `widget-unavailable-live-desktop` | **Live** (the 2 questions) |
| Replays of recorded live responses | `widget-{answered,answered-quote,insufficient,handoff,declined,injection}-replay-{desktop,mobile}` | Replay: S4b's recordings, and the S4d `insufficient` response |
| States that cannot be produced on demand | `widget-{unavailable,articles-only,region-blocked,cloudflare-1102,rate-limited}-fixture-{desktop,mobile}` | Fixtures, as in S4b |
| Sample dashboard | `sample-dashboard-*` (6) | Unchanged from S4b; the panel was out of scope |

The three S4b live desktop captures in the old style (`widget-{handoff,declined,injection}-desktop`) were removed. Their replays replace them.

## 8. Closing checks

| Check | Result |
| --- | --- |
| Temporary settings | None. Deployed schedules: `0 3 * * *` only. Vars as committed (`RATE_LIMIT_PER_DAY` 15, `DEMO_DAILY_GEN_CAP` 150) |
| Workers Logs | Off (`[observability] enabled = false`). `wrangler tail` (ephemeral) ran only for the asset check, through the field filter |
| Secrets only in `.env` and the Worker | No secret changed this session. The values were read in memory and searched with `git grep -F` over the tree and `git log --all -S` over history: 0 hits each. That covers `GEMINI_API_KEY`, `IP_HASH_SECRET`, `ADMIN_TOKEN`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and the Neon URL, password and host. gitleaks in CI: no leaks. Docker was not running locally, so the local gitleaks run was skipped |
| `.env` and `data/` | Ignored; `git status` shows neither |

## 9. Decisions taken autonomously

- **Theme API.** `--gl-font-mono` was added next to the requested `--gl-font` and `--gl-accent`, and the focus ring follows the accent.
- **No scroll-triggered animation**; every interaction is CSS.
- **"Try the live demo" is a native anchor to `#try`**, so mobile keyboards do not open on their own.
- **A new geometric brand mark** (a rounded square, a dot and a ground line) and a matching `favicon.svg`.
- **Assets.**
  - Fonts are named by content hash and cached for a year.
  - Licenses are served in `/licenses/`.
  - There are no brand logos: the contact links are text.
- **The example is the S4b live answer to chip 1.** Its file comment says so.
- **The review capture of a chip replay used "Not in the docs".** Chip 1 repeats the example's question.
- **Offer cards keep the approved description.** The "You get:" lines are dropped, because the owner's three inclusions cover them.
- **"How it works" has a kicker, "Three layers"**, so it does not repeat the heading.
- **Fallback metrics are calibrated on the page's own text** rather than generic letter frequencies (section 3).

## 10. Risks and open points

- **Free-tier capacity.** The live check hit a double model failure in the US evening, which matches the known free-tier behaviour. The degradation path held. Announcing the demo during busy hours will show "Our assistant is busy" at times.
- **Android has no Arial or Courier New**, so the generic fallback there is not metric-matched. With both fonts preloaded, the swap normally lands before first paint, and every mobile run here measured CLS 0. But those runs used Windows fonts under emulation.
- **Regenerating the fonts needs Python with fontTools.** The steps and versions are in ADR-0016, outside `pnpm install`.
- **`og-image.png` is 203 KB.** It is fetched only by link-preview crawlers, never by the page.
- **Not rechecked this session:**
  - the `handoff` chip's similarity margin (0.619 against the 0.600 floor). The corpus did not change;
  - `/v1/ask` CPU (about 20 ms against the 10 ms Free limit). The engine did not change.
- **Not compared with test.** Only `REPORT.md` was read; `test.jsonl` was never opened (rule 9).

## 11. Commits

```
<this report and the screenshots>
829d39a docs: the widget's dark theme in ADR-0015, ADR-0016, README and CLAUDE.md
d69a9e2 feat(widget): verified dark palette behind data-theme="dark", used by the demo page's chat
7985cc2 docs: ADR-0016 (demo page visual system) and the ADR-0015 theme-variable amendment, README and CLAUDE.md
4bedc1d feat(scripts): pnpm vitals measures LCP and CLS over CDP; screenshots gain --live-limit, --skip-dashboard and the new page's selectors; pnpm og:image
23167d2 feat(site): dark demo page with the live widget and a recorded example in the hero, proof cards, steps, comparison, pricing, FAQ and a 1200×630 social preview; palette, REPORT.md and 150 KB budget tests
8a1349a feat(widget): --gl-font, --gl-font-mono and --gl-accent theme variables, showExample() for a recorded answer, and a restyle that matches the demo page
abd273b build(site): self-hosted Geist and Geist Mono (OFL 1.1) Latin subsets with a year of immutable caching, licenses and NOTICE
```

The seven commits up to `829d39a` were pushed before the deploy, and CI was green. The screenshots and this report follow.
