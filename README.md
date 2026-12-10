# Groundline (working name)

A reusable AI support-agent kit. It answers customer questions **only** from a company's documentation, cites the source of every claim, says "I don't know" and offers a human hand-off when the evidence is not enough, and ships with a measured accuracy report. Each client gets their own deployment.

> **Live demo:** https://groundline.thegroundline.workers.dev ([sample dashboard](https://groundline.thegroundline.workers.dev/sample-dashboard/)). The answer engine is measured on a frozen test set ([accuracy report](evals/plausible/REPORT.md)). The demo API, the widget, the demo page and the admin panel run on Cloudflare Workers Free and Neon Free. Screenshots are in [`docs/screenshots`](docs/screenshots).

## Requirements

- Node 26 (Active LTS)
- pnpm 12 via Corepack. Node ≥ 25 no longer bundles Corepack: `npm install -g corepack` then `corepack enable pnpm`
- Docker Desktop (local Postgres + pgvector)
- A Gemini API key on the **free tier** (no billing)

## Quick start

```sh
cp .env.example .env          # then set GEMINI_API_KEY
pnpm install
pnpm db:up                    # Postgres 18 + pgvector on 127.0.0.1:54329
pnpm db:migrate
pnpm ingest --source plausible --dry-run   # estimate only, no API calls
pnpm ingest --source plausible
pnpm search:debug "How do I cancel my subscription?"
pnpm chunks:stats --source plausible
```

Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test` (offline; Gemini is faked), and `pnpm test:db` (against the local Postgres).

## Demo API

```sh
pnpm dev:api                  # http://127.0.0.1:8787
curl -s localhost:8787/v1/health
curl -s -X POST localhost:8787/v1/ask -H 'content-type: application/json' \
  --data-binary '{"question": "How do I exclude my own visits?"}'
```

| Endpoint | Purpose |
| --- | --- |
| `POST /v1/ask {question, lang?}` | Grounded answer with `[n]` citations, sources, `handoff_offered`, a conversation id, and `cached`/`cached_at` when it came from the answer cache |
| `POST /v1/handoff {conversation_id, note?}` | Records a hand-off case without asking for personal data; optional webhook in real deployments |
| `GET /v1/health` | Liveness and database check |
| `GET /v1/admin/{conversations,handoffs,gaps,daily}` | Read-only admin views (`Authorization: Bearer ADMIN_TOKEN`); `daily` includes the cache hit rate |
| `POST /v1/admin/cache/lookup {questions}` | Which questions have a fresh cached answer (read-only, admin token) |

Demo protections: 3 questions per minute and 15 per day per IP (stored only as a daily-salted hash), at most 500 characters, a daily AI budget per model with an articles-only fallback, redaction of emails, phone numbers, card numbers and IP addresses before the model and before storage, no Gemini call from the EEA, Switzerland or the UK, and 30-day retention. See [ADR-0012](docs/adr/0012-demo-api-and-protections.md) and [ADR-0013](docs/adr/0013-workers-and-neon-deployment.md).

Answer cache ([ADR-0017](docs/adr/0017-answer-cache.md)): a repeated question, the same after redaction and normalization, gets the stored answer with no Gemini call. The widget shows "Cached answer from <date>" on such answers. An answer is stored only when it is a valid engine outcome written by the primary model (or by no model, below the floor), for a question with no redacted personal data. The key changes with the prompt, the embedding model, the floor, retrieval, the model chain and the corpus commit. Entries live `ANSWER_CACHE_TTL_DAYS`: 7 by default, 30 in the demo, never above the retention.

## Demo page, widget and panel

The same Worker serves the public face of the demo as static assets ([ADR-0014](docs/adr/0014-demo-site-as-worker-static-assets.md)). A request for an asset runs no Worker code.

| Path | What it is |
| --- | --- |
| `/` | The demo page ([ADR-0016](docs/adr/0016-demo-page-visual-system.md)): the live chat with a recorded example and one suggested question per behavior, frozen-test results, how it works, limitations, pricing and FAQ. Self-hosted Geist fonts; 61.8 KB for a first visit |
| `/widget.js` | The embeddable chat ([ADR-0015](docs/adr/0015-widget-web-component.md)): 8.5 KB gzip, no UI framework, shadow DOM |
| `/og-image.png` | The 1200×630 social preview, captured from `/og/` with `pnpm og:image` |
| `/admin/` | Private panel: conversations, hand-offs, documentation gaps, usage and availability. It asks for `ADMIN_TOKEN` and keeps it in tab memory only |
| `/sample-dashboard/` | The same panel on sample data from the dev evaluation runs (`pnpm sample:build`) |

To embed the widget on another site, add that site's origin to `CORS_ORIGINS` and use:

```html
<script src="https://groundline.<subdomain>.workers.dev/widget.js" data-api="https://groundline.<subdomain>.workers.dev" defer></script>
```

The widget's optional attributes:
- `data-title`: the chat's title;
- `data-support-url`: a contact link for when the assistant cannot be reached;
- `data-demo`: the demo's hand-off wording.

`<groundline-chat inline>` places an always-open chat in the page instead of the floating button.

Theme variables, set in the host page's CSS on `groundline-chat` (or an ancestor for the fonts):
- `--gl-font` and `--gl-font-mono`: the chat's fonts. Unset, it uses the system fonts;
- `--gl-accent` (with `--gl-accent-ink` and `--gl-accent-soft`): links, buttons and the focus ring. The default is checked for WCAG AA contrast; a replacement should keep at least 4.5:1 against white;
- `--gl-height`: the inline chat's height.

`data-theme="dark"` switches the chat to its dark palette, for dark sites; the demo page uses it. Both palettes are checked for WCAG AA contrast.

The element's `showExample(question, response)` shows a recorded `/v1/ask` response as a labelled example until the visitor's first question, with no API call and no hand-off button.

## Deployment (Cloudflare Workers Free + Neon Free)

The demo API runs on a `workers.dev` subdomain, with the Worker placed in AWS us-east-1 next to the Neon database. It reaches Neon through Neon's HTTP endpoint. Every command reads its credentials from `.env` and prints none of them.

```sh
node scripts/with-db.ts NEON_DATABASE_URL db:migrate          # schema on Neon (direct connection)
pnpm db:copy --to-env NEON_DATABASE_URL                       # embedded corpus from the local Postgres, no API calls
pnpm worker:secrets --database-url-from NEON_DATABASE_URL     # Gemini key, IP-hash key, admin token, DATABASE_URL
pnpm build:site                                               # demo page, widget.js, panel → apps/site/dist (static assets; fails over budget)
pnpm wrangler deploy                                          # CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID from .env
pnpm smoke:api checks --url https://groundline.<subdomain>.workers.dev
pnpm cache:warm --url https://groundline.<subdomain>.workers.dev       # the page's chips into the answer cache (at most 6 questions)
pnpm smoke:api cached --url https://groundline.<subdomain>.workers.dev # the cached chips come back cached, with no Gemini call
```

Cached chips expire 30 days after the warm-up. Run `pnpm cache:warm --url … --refresh` in the last 7 days before they expire.

Measured on the Free plan, a question costs about 20 ms of CPU. The plan's limit is 10 ms per request, and so far Cloudflare has tolerated the overrun. ADR-0013 records this as a watched risk.

## Privacy

The Gemini free tier may use submitted content to improve Google's products. Only public documentation is embedded. Customer questions are redacted (emails, phone numbers, card-shaped numbers, IP addresses) before they reach the model or the database, IP addresses are never stored, and conversations are deleted after 30 days. Redaction is pattern-based, so the demo still tells visitors not to share personal data. Cloudflare Workers Logs stay off, because they would keep request metadata at Cloudflare for days. They were on only during the S4c CPU measurement, and those logs expire on their own. Monitoring uses the dashboard's aggregate metrics.

## Architecture

See [`docs/adr`](docs/adr) and [`CLAUDE.md`](CLAUDE.md).

## Demo corpus and attribution

The demo indexes the [Plausible Analytics documentation](https://github.com/plausible/docs), © Plausible Analytics and contributors, licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The ingest script downloads it at a pinned commit into `data/` (gitignored); it is not part of this repository. Citations link back to the original pages at https://plausible.io/docs.

**Unofficial demo. Not affiliated with or endorsed by Plausible Analytics.**

## License

The kit's source code is released under the [MIT License](LICENSE). Third-party content is covered by its own license; see [NOTICE](NOTICE).
