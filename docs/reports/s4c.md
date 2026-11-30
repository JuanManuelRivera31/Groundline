# Session S4c report: deploying the demo API on Cloudflare Workers Free + Neon Free

- **Date:** 2026-11-29 to 2026-11-30, all times UTC.
- **Scope.** Deploy the API on Workers Free and Neon Free (AWS us-east-1) and measure the CPU per request on the 10 ms Free limit before building the widget (S4b). The work:
  - migrate Neon;
  - copy the embedded corpus;
  - create Hyperdrive (caching off);
  - set up placement;
  - load secrets;
  - deploy to `workers.dev`;
  - measure;
  - run the live checks.
- **No paid plan and no card.** Wrangler authenticates with an API token from `.env`; there was no `wrangler login`.
- **The answer engine is unchanged.** `packages/core/src/answer/**` has no diff this session: no change to prompt v4, the validator, the policy, FLOOR, retrieval, the chain, the hedge or the budget.
- **What changed (wrapper only):**
  - a Workers database adapter over Neon's HTTP endpoint;
  - a non-interactive `batch()` for two SQL paths with the same semantics;
  - the Pacific-midnight helper without `Intl`, proven equal;
  - one usage query instead of three.

## 1. Outcome

- **Deployed** at `https://groundline-api.<account subdomain>.workers.dev`, with placement `aws:us-east-1` (`cf-placement: remote-IAD`). The database is reached through Neon's HTTP driver (`DB_DRIVER=neon-http`).
- **CPU, by route:**
  - health and admin are within or near the 10 ms limit;
  - **`/v1/ask` is not**: a median of 20 ms cold and 23 ms warm after the optimizations, down from 32 and 33 ms.
- **No request was cut.** No invocation was terminated: no `exceededCpu`, no 1102.
- **Status.** The overrun is recorded in ADR-0013 as a **watched risk**, and S4b goes ahead as agreed.
- **Monitoring.** Workers Logs is off again. Monitoring stays on the dashboard metrics (invocation statuses and CPU time per execution), with no logs.

## 2. Neon

- **Migrations.** `node scripts/with-db.ts NEON_DATABASE_URL db:migrate` ran over the direct connection and applied 0001, 0002 and 0003. The URL is printed as `postgresql://***@<remote>/neondb`.
- **Corpus copy.** `pnpm db:copy --to-env NEON_DATABASE_URL` made no API call:

  | Table | Local rows | Neon rows | md5 digest |
  | --- | --- | --- | --- |
  | sources | 1 | 1 | match |
  | documents | 147 | 147 | match |
  | chunks | 789 | 789 | match |
  | embedding_cache | 986 | 986 | match |

- **Search check.** `search:debug` ran locally and on Neon for three dev questions whose embeddings were cached (dev-001, dev-017 and dev-029; the embedding came from the cache both times). The vector, full-text and hybrid top 5 were **identical, byte for byte**, in both outputs.

## 3. Cloudflare

- **Credentials.** `pnpm wrangler <args>` runs wrangler with only `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from `.env`. It scrubs those values and e-mail addresses from the output, and `wrangler whoami` was verified that way.
  - The first `hyperdrive create` failed with "Authentication error [code: 10000]".
  - The owner then added Hyperdrive Edit, Workers Scripts Edit, Workers Tail Read and Account Settings Read to the token.
- **Hyperdrive.** `groundline-neon` was created from the direct Neon string with `--caching-disabled`. `hyperdrive get` showed `caching.disabled: true`, `sslmode require` and an origin connection limit of 20.
  - It was bound and measured in round 1, then unbound when the driver changed (section 4).
- **Placement.** The `[placement] region = "aws:us-east-1"` hint was accepted on the Free plan. Every response afterwards carried `cf-placement: remote-IAD`.
- **Secrets.**
  - `pnpm worker:secrets` generated `IP_HASH_SECRET` and `ADMIN_TOKEN` in `.env` (32 random bytes each) and uploaded `GEMINI_API_KEY`, `IP_HASH_SECRET` and `ADMIN_TOKEN` through `wrangler secret bulk` on stdin.
  - `--database-url-from NEON_DATABASE_URL` later added `DATABASE_URL`.
- **Workers Logs** was on only during the measurement (`[observability] enabled = true`), as the owner decided, and is off in the final deploy.

## 4. CPU measurements

### Protocol
- **Samples.** 12 pairs per round. Each pair redeploys the Worker unchanged, so the new version starts cold. It sends one cold request and, a second later, one warm request.
- **Mix per phase:** 4 health, 5 admin and 3 `/v1/ask`. That makes 6 real Gemini questions per round: 3 cached dev questions and 3 new ones.
- **CPU and wall time** come from `wrangler tail --format json`, which has `cpuTime` and `wallTime` per invocation. A filter kept only version, `cf-ray`, path, status, outcome, CPU, wall and our allow-listed log lines, and dropped headers, the `cf` object and the IP. Samples were joined by `cf-ray`, and every sample matched the version it was sent to.

### Before the protocol (no placement, pg + Hyperdrive)
Admin daily took 14 ms of CPU and 209 ms wall on a fresh isolate, then 3 ms and 142 ms. That 14 ms is over the limit, so I stopped and the owner chose option 1: measure with a decision rule fixed in advance.

### Median CPU (ms), cold / warm, with the maximum

| Route | Round 1: pg + Hyperdrive | Round 2: Neon HTTP | Round 3: Neon HTTP + optimizations |
| --- | --- | --- | --- |
| health | 13.5 / 13 (20) | 6.5 / 7 (10) | **6 / 6** (10) |
| admin | 25 / 13 (40) | 11 / 8 (14) | **11 / 6** (15) |
| ask | 33 / 36 (52) | 32 / 33 (46) | **20 / 23** (31) |

- **Decision rule.** Round 1 had cold medians above 10 ms on every route, so the rule called for option 3. I implemented the Neon HTTP adapter after checking neon.com: the docs put no plan restriction on the driver, and a live `SELECT` and a batch transaction worked against the Free project. Round 2 used the same protocol.
- **Outcomes.** Every invocation in every round ended `ok`: no `exceededCpu`, no 1102 and no exception.
- **Warm costs about as much as cold.** The warm request usually reaches another isolate, so at demo traffic nearly every request is near-cold.

### Local profile of `/v1/ask` (round 3 input)
- **Setup.** Node 26 with `--cpu-prof` over the full handler (`createApp`, Hono, redaction, rate limit, engine, store). It used the real corpus in the local Postgres and the embeddings from the cache.
  - The generation model was faked with the 43 answered records of the dev v4 run, rebuilt with `[S#]` markers.
  - The global `fetch` was blocked, so no Gemini call was possible.
  - The profile's own rows were deleted from the local database afterwards.
- **Warm process, 129 questions: about 5.7 ms of main-thread time per question**, including GC and the harness.
  - **Engine.** The engine's self time is **0.25 ms**: `answerQuestion` 0.37 ms inclusive, `applyPolicy` 0.14 ms, `validateAnswer` 0.10 ms and `parseModelAnswer` 0.03 ms.
  - **Wrapper.** API 0.17 ms, Hono 0.14 ms, database queries 0.17 ms (of which vector to text 0.08 ms and text to vector 0.05 ms), redaction 0.02 ms and IP hashing 0.17 ms.
  - **The rest** is the Node runtime and the `pg` driver (0.6 ms).
- **Fresh process.** The first question took 10–14 ms of main-thread time and the following ones 4–6 ms. First-run compilation dominates.
  - **Engine share on the first question: about 3.4 ms.**
  - The largest single item was `time.ts`: creating `Intl.DateTimeFormat` for America/Los_Angeles cost **11.9 ms** on first use.
- **Database round trips per question: 8.** They were:
  - the rate-limit batch;
  - three usage sums (embedding model and two chain models);
  - the cache lookup;
  - the search;
  - the usage insert;
  - the conversation insert.
- **Vector columns.** Search returns `chunk_id, ord, heading_path, url, content, document_title` and a score, never `embedding`. The cache returns the one vector the search needs. Its parse-and-serialize round trip costs about 0.13 ms.

### Optimizations (wrapper; the engine untouched)

| Change | Proof of equal behaviour |
| --- | --- |
| `pacificDayStart` uses US DST arithmetic (second Sunday of March 10:00 UTC to first Sunday of November 09:00 UTC) instead of `Intl` (`packages/core/src/time.ts`) | Unit test against the previous Intl implementation, kept in the test: every hour from 2007 to 2060 (at a varying minute and ms), every 5 minutes around each DST switch, and the switch instants ± 1 ms |
| One `sumApiRequestsByModelSince` query instead of one sum per model (`packages/evals/src/answer-runtime.ts`), so 8 round trips per question become 6 | Same values; tested on PgDb and NeonHttpDb (unused models get 0) |

- **No engine change was made.** The profile shows the engine at about 0.25 ms warm and 3.4 ms cold. The byte-for-byte check of the validator and policy over the stored dev and test outputs was not needed and was not added.

### End-to-end latency from the developer's machine (round 3)
- **`/v1/ask`:** 1.1–2.3 s, with a median of 1.9 s cold and 1.5 s warm.
- **health and admin:** 0.17–0.37 s warm and about 0.4–0.5 s cold.
- **Neon cold start.** The first requests after about 30 minutes idle took 3.2 s (health) and 5.4 s (admin daily). The wall time inside the Worker was 2.6 s and 5.1 s, while CPU was 6 ms and 9 ms.
- **Placement effect (pg + Hyperdrive).** The admin wall time inside the Worker fell from 142–209 ms without placement to 22–114 ms with it. End-to-end health and admin latency barely changed, because the MIA→IAD hop replaces the database round trips.

## 5. Live checks (final protections, round-3 build)

| Check | Result |
| --- | --- |
| `GET /v1/health` | 200 `{status: ok, db: ok}` |
| `Origin: https://evil.example` on `/v1/ask` | **403** `origin_not_allowed` |
| 501-character question | **400** `question_too_long` |
| Admin without a token, or with a wrong one | **401** `unauthorized` (both) |
| Admin conversations, handoffs, gaps and daily with the token | 200 |
| 4 questions in under a minute | 200, 200, 200, **429** `rate_limited` with `Retry-After: 60` |
| Hand-off on a real conversation | **201**; repeated: 200 (idempotent) |
| Cron | `schedule: 0 3 * * *` registered on every deploy; observed run in section 6 |

- **Order of the burst.** A first burst right after round 3 got 429 on its second question, with `Retry-After: 5`, because the round's last two questions were still inside the minute. The clean burst above ran after the window emptied.
- **Burst questions.** All burst questions were the dev "math homework" question, which falls below the floor, so they cost no generation.
- **Temporary daily limit.** For round 3 and the bursts, `RATE_LIMIT_PER_DAY` was raised to 30 with `--var`, and `wrangler.toml` was not touched. Rounds 1 and 2 had already used 12 of the 15 questions this IP may ask per UTC day. The demo was not public (`CORS_ORIGINS` is empty). The next deploy restored 15: `env.RATE_LIMIT_PER_DAY ("15")` in the deploy output.
- **Gemini use on 2026-11-30 (UTC), from `/v1/admin/daily`:**
  - 18 generation requests on gemini-3.5-flash-lite and 9 embedding requests, with 0 failures;
  - 22 conversations (17 answered and 5 insufficient), with availability 1.0.

## 6. Cron

- **Registration.** Every deploy listed `schedule: 0 3 * * *`. The first deploy came after that day's 03:00 run.
- **Temporary trigger.** To see a real run and its CPU, a temporary `*/10 * * * *` trigger was deployed at 05:16 UTC (the `wrangler.toml` edit was never committed).
- **Run at 05:30:24 UTC:**
  - outcome `ok`, **CPU 3 ms**, wall 366 ms;
  - log line `{"event":"retention","count":0}`: the purge ran, and nothing was older than 30 days.
- **Removal.** The final deploy at 05:33 UTC lists only `schedule: 0 3 * * *`. The API's `/schedules` returns `["0 3 * * *"]`.

## 7. Closing checks

| Check | Result |
| --- | --- |
| Temporary cron removed | Final deploy output, `wrangler.toml` and the API's `/schedules` all show only `0 3 * * *` |
| Workers Logs off | `wrangler.toml`: `[observability] enabled = false`, deployed in version `a5f43915`. The script settings API returns no observability setting, `logpush: false` and no tail consumers |
| Daily limit back to 15 | Final deploy: `env.RATE_LIMIT_PER_DAY ("15")` |
| Background tail | Stopped |
| `ADMIN_TOKEN` / `IP_HASH_SECRET` only in `.env` and the Worker | The Worker's secret list (names only) is `ADMIN_TOKEN, DATABASE_URL, GEMINI_API_KEY, IP_HASH_SECRET`. The values were read in memory and searched with `git grep -F` over the tree and `git log --all -S` over the history: 0 hits for those two, nor for `GEMINI_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, the Neon password or the Neon host. `.env` is ignored |
| gitleaks v8.30.1 (Docker, full history) | 149 commits, no leaks |
| lint / typecheck / test / test:db | Lint clean; typecheck clean; `pnpm test` 303 passed and 13 skipped (the Postgres-backed files); `pnpm test:db` 13 of 13; `pnpm build:worker` 695 KiB (170 KiB gzip) |

## 8. Decisions taken autonomously

- **Placement.** I used the region hint `aws:us-east-1` instead of Smart Placement: it is deterministic and needs no analysis traffic.
- **Credentials and secrets.**
  - `IP_HASH_SECRET` and `ADMIN_TOKEN` are generated into `.env` (approved). The local and deployed APIs share them.
  - The first deploy went out before the secrets, so the Worker answered 500 `misconfigured` for about a minute.
  - `preview_urls = false`.
  - `pnpm wrangler` is a wrapper that passes only the two Cloudflare variables.
- **Driver.**
  - `@neondatabase/serverless` is pinned at 1.2.1, not 1.2.2, which was two days old.
  - `batch()` in the shared SQL: the rate limit became one CTE behind the advisory xact lock. It was verified by the existing 5-way race test (exactly 3 pass) on `ClientDb`, `PgDb` and `NeonHttpDb`.
  - The Hyperdrive config was kept, unbound, instead of deleted.
- **Tests.** The `NeonHttpDb` tests go through a fake HTTP endpoint on the local Postgres, written from the driver's source wire format. The live Neon run confirmed it: the round-2 and round-3 measurements and the live checks.
- **Temporary settings.** The daily limit was raised to 30 for round 3 and restored on the next deploy. The temporary `*/10` cron is covered in section 6.
- **Logs.** The `/` requests seen in the tail (one per deploy, 404, 0–12 ms CPU) are not ours. They look like Cloudflare checks after each deploy, and they were left out of the samples.
- **Docs.** The exact `workers.dev` URL is not in the repo, because the subdomain derives from the owner's e-mail alias.

## 9. Risks and open points

- **`/v1/ask` uses about 20 ms of CPU on a 10 ms plan.** Cloudflare tolerated every overrun (up to 52 ms), but documents termination when a Worker "starts hitting the limit consistently". The dashboard's invocation statuses and CPU quantiles must be watched before and after announcing the demo.
  - **S4b must handle a cut request.** The widget has to treat a non-JSON answer or a 5xx, such as Cloudflare's 1102 page, as "unavailable" and offer the hand-off.
  - **Free levers left, all needing a decision:**
    - fewer statements per question (for example, folding the cache lookup into the search);
    - lazy loading of rarely used code;
    - moving `/v1/ask` to another free platform.
  - Workers Paid needs a card.
- **Neon cold start.** The first request after the compute scales to zero takes 3–5 s.
- **Pacific DST rules are now in code.** If US time law changes, the equivalence test fails when run on a runtime whose time zone data has the new rule. The quota day would be off by an hour until the code is fixed.
- **Shared Gemini quota.** Local tools and the deployed API share the Gemini key, but each counts only its own database's `api_usage`, so neither sees the other's use. Avoid local eval runs on days the demo is busy.
- **The minute limiter is per isolate.** The engine's RPM limiter lives in memory; the daily counts are global.
- **The burst in the live check reused one question.** It shows the per-IP minute window, not a varied workload.

## 10. Commits

```
<this report>
291358e docs: ADR-0013 with the S4c measurements, ADR-0002 amendment (Neon HTTP on Workers), deployment in README and CLAUDE.md
4a55cb3 perf(evals): one query for the daily usage of every model in the runtime
93f5524 perf(core): pacificDayStart by US DST arithmetic instead of Intl
3a0fbf5 build(api): deploy config for Workers Free (Neon HTTP, placement aws:us-east-1, Workers Logs off)
e4273aa feat(scripts): pnpm wrangler with .env credentials and DATABASE_URL in worker:secrets
181458c feat(api): DB_DRIVER selects NeonHttpDb or pg per request on Workers
c3292d9 feat(db): NeonHttpDb, a Workers adapter over Neon's HTTP SQL endpoint
9cf2f2c refactor(db): non-interactive batch() for the rate limit and the purge
c4be180 feat(scripts): with-db, worker:secrets and smoke:api for deployments
be02d31 feat(db): db:copy copies the embedded corpus to another Postgres without API calls
```

The 6 commits up to `e4273aa` were pushed mid-session (`714a247..3a0fbf5`, together with `3a0fbf5`); the rest are pushed with this report.
