# ADR-0013: Cloudflare Workers (Free) + Neon (Free) for the demo API

- Status: Accepted. Deployed and measured in S4c (2026-11-30).
- Date: 2026-11-26, updated 2026-11-30

## Context

The demo must cost $0 and need no card (CLAUDE.md rule 1).

- **S4a** built the same Hono app for Node and Workers, a per-request `pg` adapter and a local Worker bundle, all without an account.
- **S4c** deployed it on the Free plans of Cloudflare Workers and Neon, AWS us-east-1. It then measured the main open risk: **10 ms of CPU per invocation** on Workers Free, which applies to HTTP requests and to Cron.

## Decision

### Runtime and framework
- **Same app on Node and Workers.** Hono 4.13.22 and @hono/node-server 2.1.11. One `createApp(deps)` serves Node (`apps/api/src/node/server.ts`, `pnpm dev:api`) and Workers (`apps/api/src/worker.ts`).
- **The entry points differ only in:**
  - the database adapter;
  - how they read the client IP and country;
  - how they defer work: `ctx.waitUntil` on Workers, a tracked promise on Node.
- **Node-free code, enforced by lint:** everything else in `apps/api/src`, `packages/core`, the shared SQL, the Workers adapters and `@groundline/evals/runtime`.
- **Wrangler.** Version 4.168.0 is a devDependency. pnpm's build approvals allow `esbuild` and `workerd`.
- **`wrangler.toml`:**
  - `compatibility_date = "2026-11-24"`: nodejs_compat is on by default from 2026-08-04;
  - `send_metrics = false`;
  - `workers_dev = true` and `preview_urls = false`, so there are no per-version public URLs;
  - one cron, `0 3 * * *`, for retention (ADR-0012);
  - `[observability] enabled = false` (see "Monitoring");
  - only non-secret `[vars]`, including `DB_DRIVER = "neon-http"`.
- **Public URL.** The demo answers at `https://groundline-api.<account subdomain>.workers.dev`.
  - *Amended by ADR-0014 (2026-11-30):* the Worker is renamed `groundline`. It also serves the demo page, the widget and the panel as static assets, at `https://groundline.<account subdomain>.workers.dev`.

### Database: Neon over its HTTP endpoint (amends ADR-0002)
- **Adapter.** The Worker uses **`NeonHttpDb`** (`@neondatabase/serverless` 1.2.1, HTTP mode) over the `DATABASE_URL` secret, which is Neon's direct connection string. Every statement, and every `batch()` transaction, is one `fetch`.
- **Why not `pg` + Hyperdrive.** That was the S4a plan, and the measurements below led to the change. The `pg` path stays available with `DB_DRIVER = "pg"`: one `pg.Client` per request (`ClientDb`) through a Hyperdrive binding or `DATABASE_URL`.
- **The Hyperdrive config** `groundline-neon` (direct Neon string, `--caching-disabled`) was created and measured in S4c. It is no longer bound; it costs nothing and can be deleted.
- **Neon contents.**
  - Migrations 0001–0003 were applied from Node over the direct connection, which `runMigrations` needs for its session advisory lock: `node scripts/with-db.ts NEON_DATABASE_URL db:migrate`.
  - `pnpm db:copy --to-env NEON_DATABASE_URL` copied the embedded corpus from the local Postgres with no API call: 1 source, 147 documents, 789 chunks and 986 cache rows, with identical row counts and md5 digests per table.
  - `search:debug` returned the same vector, full-text and hybrid top 5 on Neon and locally for three cached dev questions (dev-001, dev-017, dev-029).

### Placement
- **`[placement] region = "aws:us-east-1"`, next to Neon.** Workers Free accepted it on deploy. The docs say only that Smart Placement is "available on all Workers plans"; they say nothing about the plan for region hints. I chose the hint over Smart Placement because it is deterministic. Smart Placement takes up to 15 minutes and "requires consistent traffic … from multiple locations", which a quiet demo does not have.
- **Effect.**
  - Every response carried `cf-placement: remote-IAD`. Requests from the developer's machine enter at MIA and run in IAD.
  - Database-bound wall time inside the Worker fell. An admin view took 142–209 ms before placement and 22–114 ms with it, both on pg + Hyperdrive. Health and admin end-to-end latency barely changed (about 0.2–0.25 s warm), because the MIA→IAD hop replaces the database round trips.
  - The benefit grows with sequential queries (8 per question) and keeps Gemini calls in a supported region (the United States).
  - Placement affects only the fetch handler, not Cron.

### Credentials and secrets
- **Credentials.** Wrangler authenticates with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from `.env`, with no `wrangler login`. `pnpm wrangler <args>` (`scripts/wrangler.ts`) passes only those two to wrangler and scrubs them and e-mail addresses from its output.
- **Token permissions:**
  - Workers Scripts Edit;
  - Workers Tail Read;
  - Account Settings Read;
  - Hyperdrive Edit, needed only for the Hyperdrive config.
- **Secrets** (`GEMINI_API_KEY`, `IP_HASH_SECRET`, `ADMIN_TOKEN`, `DATABASE_URL`) go up with `pnpm worker:secrets --database-url-from NEON_DATABASE_URL`, which sends JSON to `wrangler secret bulk` on stdin. No value is on a command line, in a file or on screen.
  - `IP_HASH_SECRET` and `ADMIN_TOKEN` were generated (32 random bytes, base64url) and live only in `.env` and in the Worker's secrets.
- **Remote database URLs are never printed.** CLIs print them as `***@<remote>`, and driver errors are scrubbed.

### Monitoring
- **Workers Logs is off.** Invocation logs keep request metadata at Cloudflare for days. On Free that is 3 days (200,000 events per day); from 2026-12-01 it becomes 7 days and 0.5 GB per day under Observability pricing, with ingestion stopped rather than billed at the limit.
- **It was on only during the S4c measurement**, and those logs expire on their own.
- **Ongoing watch** uses the dashboard metrics, which store no request content:
  - Metrics > Errors > Invocation statuses, where "Exceeded CPU Time Limits" (`exceededCpu`, error 1102) appears;
  - the "CPU Time per execution" quantiles.
- **`wrangler tail`** is ephemeral and needs no Workers Logs. Its JSON events include `cpuTime` and `wallTime` per invocation. S4c read it through a filter that kept only path, outcome, CPU, wall, version and `cf-ray`, and dropped headers, the `cf` object and the IP.

## Measurements (S4c, 2026-11-30)

### Protocol
- **Samples.** 12 pairs per configuration. Each pair redeploys the Worker unchanged, so a new version starts cold. It then sends one "cold" request and, one second later, one "warm" request to the same version.
- **Mix per phase:** 4 health, 5 admin and 3 `/v1/ask`. That is at most 6 real Gemini questions per round: 3 cached and 3 new.
- **Sources:**
  - CPU and wall time from `wrangler tail`, joined by `cf-ray` and checked against the version id;
  - end-to-end latency from the developer's machine.
- **Placement:** `aws:us-east-1` in all three rounds.

### Median CPU per invocation (ms), cold / warm

| Route | pg + Hyperdrive | Neon HTTP | Neon HTTP + optimizations |
| --- | --- | --- | --- |
| `GET /v1/health` | 13.5 / 13 (max 20) | 6.5 / 7 (max 10) | **6 / 6** (max 10) |
| `GET /v1/admin/*` | 25 / 13 (max 40) | 11 / 8 (max 14) | **11 / 6** (max 15) |
| `POST /v1/ask` | 33 / 36 (max 52) | 32 / 33 (max 46) | **20 / 23** (max 31) |

- **Outcomes.** Every invocation in every round ended `ok`, about 110 in all: no `exceededCpu`, no 1102 and no exception.
- **Warm costs about as much as cold.** Consecutive requests usually reach different isolates, so with demo-level traffic almost every request is near-cold.

### Optimizations in the third round
Both preserve behaviour; the answer engine (`packages/core/src/answer/**`) is untouched.
- **`pacificDayStart`.** The quota day start now uses US DST arithmetic instead of `Intl.DateTimeFormat` with the `America/Los_Angeles` time zone. Creating that formatter cost 11.9 ms on first use in Node. A unit test checks the new version against the old Intl version every hour from 2007 to 2060 and around every DST switch.
- **Usage sums.** One query (`sumApiRequestsByModelSince`) replaces the separate sums for the embedding model and each chain model, so a question goes from 8 database round trips to 6.

### Local profile (Node, real corpus, model faked with answers from the dev v4 run, no network)
- **Warm process.** The engine itself is about 0.25 ms of self time per question. `answerQuestion` is 0.37 ms inclusive and `applyPolicy` with the validator is 0.14 ms.
- **First question in a fresh process.** About 10–14 ms of main-thread time, dominated by first-run compilation. The engine's share is about 3.4 ms.
- **Search columns.** Search never returns the `embedding` column: rows carry id, ordinal, heading, URL, content, title and score.
- **The one 768-number round trip is necessary.** A cached query vector is parsed from text and serialized again for the search, which costs about 0.13 ms.

### End-to-end latency from the developer's machine (Neon HTTP, placement on)

| Request | Latency |
| --- | --- |
| `/v1/ask` (third round) | 1.1–2.3 s; median 1.9 s cold and 1.5 s warm |
| health and admin, warm | 0.17–0.37 s |
| first request after Neon scaled to zero (about 30 min idle) | 3.2 s and 5.4 s |

### Cron
- **Registered on deploy:** `schedule: 0 3 * * *`.
- **Observed run.** A temporary `*/10 * * * *` trigger fired at 05:30 UTC: outcome `ok`, **3 ms of CPU** and 366 ms wall, with the retention purge logged (`count: 0`). The trigger was then removed, and the deployed schedules are only `0 3 * * *`. Cron is within the 10 ms limit.

## Risk: `/v1/ask` CPU above 10 ms (watched)
- **The risk.** After the driver change and the optimizations, a question still uses about 20 ms of CPU, against the 10 ms in the Free plan's limits. Cloudflare documents "some built-in flexibility to allow for cases where your Worker infrequently runs over the configured limit. If your Worker starts hitting the limit consistently, its execution will be terminated". No numbers are published.
- **In S4c, no request was terminated.** Up to 52 ms of CPU still ended `ok`.
- **Watch.** Before announcing the demo, and after each change, check the dashboard's invocation statuses for "Exceeded CPU Time Limits" and its CPU-time quantiles.
- **Effect if requests start getting cut.** The client receives Cloudflare's 1102 error page instead of a JSON answer. S4b's widget must treat any non-JSON or 5xx answer as "unavailable" and show the hand-off.
- **Remaining free levers** need a decision first:
  - lazy loading of rarely used code;
  - fewer statements per question, for example folding the cache lookup into the search;
  - moving `/v1/ask` to another free platform.
- **Not free:** Workers Paid (30 s CPU), which needs a card (rule 1).

## Free-plan limits (read 2026-11-26 and 2026-11-29)

| Service | Limit | Value | Effect on the demo |
| --- | --- | --- | --- |
| Workers Free | Requests | 100,000 / day (resets 00:00 UTC) | Far above the 15/IP and 150-per-model caps |
| | CPU time | **10 ms** per HTTP request and per Cron invocation; error 1102 / `exceededCpu` when enforced | Watched risk (above) |
| | Wall time | Unlimited for HTTP; 15 min for Cron | The 7.5 s engine budget is I/O wait, not CPU |
| | Memory | 128 MB per isolate | — |
| | Subrequests | 50 per invocation | A question makes about 6 database fetches plus 1–3 Gemini calls |
| | Simultaneous outgoing connections | 6 | — |
| | Worker size | 64 MiB uncompressed | 695 KiB (170 KiB gzip) |
| | Cron Triggers | 5 per account | 1 used |
| | Startup | Global scope within 1 s | 20–40 ms reported on deploy |
| Workers Logs (Free) | Events | 200,000 / day, 3 days; from 2026-12-01 0.5 GB/day, 7 days, ingestion stops at the limit | Off |
| Hyperdrive (Free) | Queries | 100,000 / day; ~20 origin connections; transaction pooling (`pg_advisory_xact_lock` supported) | Created, not bound |
| Neon Free | Card | Not required | — |
| | Compute | 100 CU-hours per project per month; up to 2 CU | Scale-to-zero keeps idle time free |
| | Storage / egress | 1 GB / 5 GB per month | Corpus plus 30 days of conversations |
| | Scale to zero | After 5 min, fixed on Free | First request after idle measured at 3–5 s |
| | HTTP driver | No plan restriction in the docs; 64 MB per request and response | Used |

## Consequences

- **Deploying a client** is: migrate (`with-db`), copy or ingest the corpus, `pnpm worker:secrets --database-url-from …` and `pnpm wrangler deploy`.
- **The engine's client-side RPM limiter is per isolate.** The daily counts come from the database and are global.
- **`pnpm dev:worker` runs locally with `DB_DRIVER=pg`** against the Docker Postgres. Neon's HTTP endpoint has no local equivalent outside tests.

## Sources

- Workers limits (CPU 10 ms, flexibility note, error 1102, startup 1 s, subrequests, connections, size, Cron), updated 2026-11-25: https://developers.cloudflare.com/workers/platform/limits/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Placement ("Smart Placement is available on all Workers plans", region hints, `cf-placement`), updated 2026-10-12: https://developers.cloudflare.com/workers/configuration/placement/
- Workers Logs (Free 200,000/day, 3 days; Observability pricing from 2026-12-01): https://developers.cloudflare.com/workers/observability/logs/workers-logs/ · https://developers.cloudflare.com/observability/pricing/
- Real-time logs / `wrangler tail`: https://developers.cloudflare.com/workers/observability/logs/real-time-logs/ · metrics (CPU time per execution, invocation statuses): https://developers.cloudflare.com/workers/observability/metrics-and-analytics/
- Cron Triggers (propagation up to 15 min, past events): https://developers.cloudflare.com/workers/configuration/cron-triggers/
- Node.js compatibility: https://developers.cloudflare.com/workers/runtime-apis/nodejs/
- Wrangler configuration and commands (`secret bulk` from stdin, `deploy`, `tail`): https://developers.cloudflare.com/workers/wrangler/configuration/ · https://developers.cloudflare.com/workers/wrangler/commands/workers/
- Hyperdrive (limits, pricing, caching, transaction pooling, `pg_advisory_xact_lock`, TLS `require`, Wrangler commands): https://developers.cloudflare.com/hyperdrive/platform/limits/ · https://developers.cloudflare.com/hyperdrive/concepts/query-caching/ · https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/ · https://developers.cloudflare.com/hyperdrive/reference/supported-databases-and-features/ · https://developers.cloudflare.com/hyperdrive/reference/wrangler-commands/
- Neon on Workers (Hyperdrive or the Neon serverless driver): https://developers.cloudflare.com/workers/databases/third-party-integrations/neon/ · https://neon.com/docs/guides/cloudflare-workers
- Neon serverless driver (HTTP mode, `transaction()`, 64 MB), updated 2026-11-18: https://neon.com/docs/serverless/serverless-driver · configuration: https://github.com/neondatabase/serverless/blob/main/CONFIG.md
- Neon plans, scale to zero, connection pooling, compatibility, secure connections: https://neon.com/docs/introduction/plans · https://neon.com/docs/introduction/scale-to-zero · https://neon.com/docs/connect/connection-pooling · https://neon.com/docs/reference/compatibility · https://neon.com/docs/connect/connect-securely
- Gemini API available regions (United States, Colombia listed): https://ai.google.dev/gemini-api/docs/available-regions
- Versions from the npm registry: `npm view hono`, `npm view wrangler`, `npm view @neondatabase/serverless` (1.2.1 published 2026-11-13; 1.2.2 on 2026-11-27)
