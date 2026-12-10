# CLAUDE.md — Groundline (working name)

Groundline is a reusable AI support-agent kit. It answers customer questions **only** from a company's documentation, cites the source of every claim, says "I don't know" and offers a human hand-off when the evidence is insufficient, and ships with a measured accuracy report. It is the engine of a freelance service: each client gets their own deployment. It is not a multi-tenant SaaS.

## Non-negotiable rules

1. **Zero cost.** Use only the Gemini free tier, with no billing. Use no service that requires a card. If something needs payment or a card, stop and ask.
2. **Privacy.** Never send personal data to the Gemini free tier: Google may use that content to improve its products. Only public documentation is sent today.
3. **Secrets.** `GEMINI_API_KEY` lives only in `.env`. `.gitignore` covers `.env` and `data/`. Never print, log or commit keys. `.env.example` has no values.
4. **English only** for every repo artifact: code, comments, README, ADRs, commits.
5. **Offline tests.** Gemini is faked; `pnpm test` never calls the real API. Tests replace the global `fetch` with a rejecting stub.
6. **Git.** Make small commits using Conventional Commits. A normal `git push` to `origin` (`main`) is allowed when a block of work closes green: `pnpm lint`, `pnpm typecheck` and `pnpm test` pass, and `git status` shows neither `.env` nor `data/`. Force-push, `reset --hard` and deleting branches remain forbidden.
7. **One short ADR per architecture decision**, in `docs/adr/`.
8. **Verify, don't recall.** Check versions, model names and APIs against official docs, and cite the URL in the ADR.
9. **Frozen test set.** Never read, print or use evals/plausible/test.jsonl to tune anything. Only the final run command reads it, with explicit owner approval.
10. **Checkpoints.** When the owner asks to stop at a checkpoint, stop and wait. A deploy after a checkpoint needs the owner's explicit go-ahead.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm install` | Install workspace dependencies |
| `pnpm lint` | ESLint (type-aware) |
| `pnpm typecheck` | `tsc --noEmit` for root and every package |
| `pnpm test` | Vitest unit tests (offline); skips the Postgres-backed files |
| `pnpm test:db` | Postgres-backed tests (`ClientDb`, `PgDb`, `NeonHttpDb` through a fake HTTP endpoint, `db:copy`, API) on the local Docker DB, each in a temporary schema |
| `pnpm build` | Emit `dist/` for libraries, typecheck apps |
| `pnpm db:up` / `pnpm db:down` | Start/stop local Postgres + pgvector (Docker, port `PG_PORT`, default 54329) |
| `pnpm db:migrate` | Apply pending SQL migrations (idempotent) |
| `pnpm dev:api` | Demo API on Node (`127.0.0.1:API_PORT`, default 8787) over the Docker Postgres; live engine, all protections (ADR-0012) |
| `pnpm build:site` | Bundle `widget.js`, `site.js` and `panel.js` (esbuild) and copy the pages into `apps/site/dist` (the Worker's static assets); prints sizes, fails if `widget.js` > 30 KB gzip or the first visit to `/` (fonts included) > 150 KB |
| `pnpm vitals --url <base> [--runs 3]` | LCP, CLS and FCP of `/` through headless Chrome (CDP): desktop unthrottled and mobile with Lighthouse Slow 4G + 4× CPU; fails if CLS ≥ 0.05 (ADR-0016) |
| `pnpm og:image --url <base>` | Capture `/og/` at 1200×630 into `apps/site/public/og-image.png` (run `build:site` again afterwards) |
| `pnpm sample:build` | Write `apps/admin/public/sample-data.json` for `/sample-dashboard` from the dev v4 answer runs (never test runs) |
| `pnpm screenshots --url <base> [--live [--live-limit n]] [--skip-dashboard]` | Headless-Chrome captures (desktop and mobile) of the page, every widget state and the sample dashboard into `docs/screenshots/`; `--live` asks at most `n` (≤ 5) real questions, the rest are replays or labelled fixtures |
| `pnpm build:worker` | `build:site`, then bundle the Workers entry with `wrangler deploy --dry-run` into `data/worker-build/` (no account, no deploy) |
| `pnpm dev:worker` | Run the Worker in local workerd (`wrangler dev --local`, `DB_DRIVER=pg` on the Docker DB); pass `--var` for secrets, never commit them |
| `pnpm wrangler <args>` | Wrangler for `apps/api` with `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` from `.env` (no `wrangler login`); output scrubbed |
| `pnpm worker:secrets [--database-url-from NEON_DATABASE_URL] [--check]` | Upload Worker secrets from `.env` via `wrangler secret bulk` on stdin; generates `IP_HASH_SECRET` / `ADMIN_TOKEN` in `.env` when missing |
| `node scripts/with-db.ts <ENV_NAME> <script> [args]` | Run a node package script (`db:migrate`, `search:debug`, ...) with `DATABASE_URL` taken from another `.env` variable, never printed |
| `pnpm db:copy --to-env <ENV_NAME>` | Copy sources, documents, chunks and embedding_cache to an empty migrated database (no API calls); compares counts and md5 per table |
| `pnpm smoke:api <checks\|probe\|ask\|burst\|handoff\|cached> --url <base>` | Manual checks against a deployed API (each `/v1/ask` counts against the per-IP limit); `cached` asks only the chips the cache lookup reports as cached and passes when each returns `cached: true` with no new Gemini call (ADR-0017) |
| `pnpm cache:warm --url <base> [--dry-run] [--refresh [--refresh-days 7]]` | Pre-warm the answer cache with the page's chips (ADR-0017): asks only uncached chips, at most 6, 22 s apart; a fallback answer is reported as "not cached (fallback)", a failure stops the run, nothing is retried. `--refresh` re-asks, with the admin token, chips expiring within N days. Report in `data/cache-warm/` |
| `pnpm ingest --source plausible [--dry-run]` | Clone the pinned corpus, chunk, embed (cache-first), upsert, delete stale rows |
| `pnpm search:debug "<question>"` | Top 5 vector and top 5 full-text hits, shown separately |
| `pnpm chunks:stats --source plausible` | Chunk quality report from the local checkout (no network) |
| `pnpm corpus:export --source plausible` | Write `data/eval-work/chunks.jsonl` (stable chunk ids; no network, no DB) |
| `pnpm eval:build-sets` | Build and freeze `evals/plausible/{dev,test}.jsonl` from verified candidates (write-once) |
| `pnpm eval:retrieval --set dev --mode vector\|fts\|hybrid\|all` | Retrieval metrics on dev (refuses `--set test`); writes `evals/runs/` |
| `pnpm ask "<question>"` | One grounded answer in live mode (model chain, 7.5 s budget, hedge after 3 s, `unavailable` fallback): status, cited answer, sources, max similarity vs floor, latency, tokens, equivalent cost |
| `pnpm eval:calibrate-floor --set dev` | FLOOR from the latest dev vector run + sensitivity table (no API, no DB) |
| `pnpm eval:answers --set dev [--label x] [--dry-run]` | Answer run on dev (refuses `--set test`); writes the run, code metrics and judge batches to `evals/runs/` |
| `pnpm eval:answers --set dev --external answers.csv` | Audit another bot's answers (`id,answer`) with the same judge; no API calls |
| `pnpm eval:revalidate <run.json>` | Re-apply the current validator to a stored answer run (no API); judge batches only for status changes |
| `pnpm eval:answers --set dev --live --sample 30 [--arrival-mean-ms 12000] [--no-embed-cache]` | Live-mode sample (model chain + 7.5 s budget + hedge) for time to response and availability; `--arrival-mean-ms` spaces arrivals (seeded), without it the sample is a back-to-back stress burst; `--no-embed-cache` embeds every question live and reports embedding latency |
| `pnpm eval:answers --set dev --model gemini-3.1-flash-lite --label v4-31` | Eval run with another chain model as primary (per-model quality) |
| `pnpm eval:aggregate <run.json> [--live <live-run.json>] [--stress <burst-run.json>]` | Validate judgments and merge code + judge metrics against the targets (time to response and availability from the realistic live run; stress rows informational) |
| `pnpm eval:answers --set test --final --label test-35 [--model …] [--live --sample 30 --arrival-mean-ms 12000 --no-embed-cache]` | **Final run only, with explicit owner approval (ADR-0011):** checks test.jsonl against the MANIFEST sha256, needs a clean tree, records the commit, one run per label (`--resume` only) |
| `pnpm eval:second-judge <run.json> [--n 30 \| --stratified --n-correct 20 --name opus-strat]` / `--compare [--name …]` | Seeded sample (random, or all first-judge failures + seeded passes) for a second judge (Opus, rubric v1); `--compare` reports agreement per stratum on the verdict, correct, unsupported_claims and appropriate, with Cohen's κ |

Node 26 runs the TypeScript sources directly (type stripping), so there is no compile step for the CLIs.

## Structure

```
packages/core     Runtime-agnostic logic (Node + Workers): markdown/MDX cleaning, chunking,
                  Docusaurus URL mapping, Gemini embedding + generation clients, cache keys,
                  rate limiter, config, answer engine (prompts, schema, citation validation), list prices,
                  PII redaction (privacy/redact.ts). No node:* imports, no process/Buffer (lint-enforced).
packages/db       SQL migrations, Db + ApiStore interfaces, shared SQL (PgQueries), Node adapter
                  (PgDb, pool), corpus copy (db:copy) and Workers adapters: NeonHttpDb (Neon HTTP,
                  the demo) and ClientDb (one pg.Client per request, via Hyperdrive or DATABASE_URL).
packages/evals    Eval schema, set builder, retrieval and answer metrics, floor calibration, runners.
                  `@groundline/evals/runtime`: Node-free wiring of the answer engine (pnpm ask, API).
apps/ingest       Node-only CLIs: ingest, search:debug, db:migrate, chunks:stats, corpus:export.
apps/api          Hono demo API: /v1/ask, /v1/handoff, /v1/health, /v1/admin/*. One app for Node
                  (src/node/server.ts) and Cloudflare Workers (src/worker.ts, wrangler.toml). Exact-question
                  answer cache in front of the engine (src/answer-cache.ts, table answer_cache, ADR-0017).
                  Everything outside src/node is Node-free (lint-enforced).
apps/widget       <groundline-chat> web component (widget.js): client, safe Markdown renderer, one view per
                  status, palette with WCAG checks, theme variables (--gl-font, --gl-accent), a dark palette
                  (data-theme="dark") and showExample().
                  Browser code, no UI framework.
apps/admin        Admin panel over a DataSource: ApiSource (/v1/admin/*, token in memory) or StaticSource
                  (public/sample-data.json, generated). Same UI for /admin and /sample-dashboard.
apps/site         Demo page (dark, ADR-0016), /og/ preview template, admin and sample pages, site.css (tokens)/
                  panel.css, self-hosted Geist fonts and licenses, _headers (CSP); build.ts → dist/, served as
                  static assets of the same Worker (ADR-0014).
evals/plausible   Frozen eval sets (CC BY-SA 4.0), MANIFEST.json, audit sample, topic map.
evals/judge       Judge rubric (versioned) and the external-audit CSV example.
evals/runs        Recorded eval runs. Retrieval runs carry no doc text; answer runs include cited
                  source excerpts (CC BY-SA 4.0) and judge batches/judgments.
docs/adr          Architecture decision records.
docs/reports      Session reports.
data/             Gitignored: cloned corpora, eval work files.
```

The demo is one Worker, `groundline`, on Cloudflare Workers Free + Neon Free (S4c, ADR-0013). It serves the API and, since S4b, the demo page, widget and panel as static assets (ADR-0014, ADR-0015).

## Conventions

- Strict TypeScript and erasable syntax only (no enums, namespaces or parameter properties). Relative imports use `.ts` extensions.
- Inject I/O (fetch, clock, sleep, random, Db) so logic stays testable offline.
- Every Gemini HTTP call is recorded in `api_usage`. A batch of N texts counts as N requests until Google's accounting is confirmed.
- Changing `EMBEDDING_DIMS` requires a new migration. Never edit an applied migration; add a new one.

## Definition of done

- `pnpm lint`, `pnpm typecheck` and `pnpm test` pass.
- New behaviour has unit tests, and new decisions have an ADR.
- For ingestion changes, the real ingest completes and a second run makes 0 API requests.
- Changes are committed in small Conventional Commits and pushed normally to `origin/main` once green (never force).

## Final session report format

Deliver one block containing:

1. Repo tree (2 levels).
2. ADRs created, each with its decision in one line.
3. Summarized output of lint, typecheck and test.
4. Ingestion stats for both runs (documents, chunks, tokens, requests, cache hits, duration).
5. `search:debug` results for the agreed questions.
6. Chunk quality: total; token min/median/p95/max; count under 60 tokens; top 5 documents by chunk count; 3 random full chunks (heading_path, URL#anchor, content).
7. Decisions taken autonomously.
8. Risks and open questions, including observed rate-limit headers and 429s.
9. `git log --oneline`.
