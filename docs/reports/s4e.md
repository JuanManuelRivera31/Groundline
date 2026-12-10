# Session S4e report: answers cached for repeated questions, and three small fixes

- **Date:** 2026-12-10, all times UTC.
- **Live demo:** https://groundline.thegroundline.workers.dev (Worker version `39990166`).
- **Scope:**
  - an exact-question answer cache in the API, with an honest label in the widget, a warm-up command and a live check;
  - the busy state in amber;
  - the who-builds-this line without the repeated name;
  - the checkpoint rule in CLAUDE.md.
- **Unchanged:**
  - The engine. `packages/core` has no diff, so the measured figures in `evals/plausible/REPORT.md` still describe every answer the API generates.
  - The CSP line in `_headers`.
- **Process.** The plan was approved with two owner amendments and three changes:
  - only the primary model's answers, or floor hits, are cached;
  - the demo TTL is 30 days;
  - the live check passes on the chips the warm-up cached;
  - no entry is written for a question that redaction changed;
  - the expiry date and a refresh path are stated.
  Approving the plan was the go-ahead for the deploy, the Neon migration, the warm-up, the live checks and the screenshots, and for nothing else.

## 1. Outcome

| Requirement | Result |
| --- | --- |
| Cache key | Redacted, normalized question (lower case, collapsed spaces, no end punctuation) plus prompt version, embedding model and size, floor, retrieval, model chain and a format constant, as SHA-256. The corpus commit comes from `sources` inside the SQL. Any change is a miss (tested) |
| What is stored | `answered`, `insufficient`, `handoff` or `declined`, with no engine error, **written by the primary model or by no model** (floor hit), **for a question that redaction did not change**. Never `unavailable`, `articles_only` or `region_blocked`; the table's `CHECK` refuses them too |
| Lifetime | `ANSWER_CACHE_TTL_DAYS`: code default 7, 0 turns it off, never above `RETENTION_DAYS`. **The demo uses 30** (`wrangler.toml`). Expired entries are purged by the existing daily cron |
| Table and migration | `0004_answer_cache` (`answer_cache` and `conversations.cached`), applied locally and **on Neon** |
| A hit | No Gemini call, no quota query, served even when the daily budget is spent. It counts against the per-IP limit and is never served to blocked regions. Recorded with `cached = true`, 0 tokens and a cost of 0 |
| `/v1/admin/daily` | `cache: {hits, lookups, hit_rate}` and `cached_latency_ms`. Hits are not model-eligible, so availability keeps its meaning, and they are left out of the engine latency |
| Widget | "Cached answer from Dec 10, 2026", in muted text, below the sources and before "Talk to a human" |
| `pnpm cache:warm` | Asks only uncached chips, **at most 6**, 22 s apart. A fallback answer is reported as `not cached (fallback)`, a failure stops the run, and nothing is retried. `--refresh` renews entries close to expiry with the admin token |
| Tests | Hit, miss, invalidation (prompt, embedding model and size, floor, retrieval, chain, corpus commit, TTL), never-stored cases (`unavailable`, `articles_only`, `region_blocked`, invalid model output), fallback, PII, per-IP limit with hits, refresh, admin views, retention and config. Plus the SQL on Postgres (section 4) |
| Busy in amber | `busyInk`/`busyBg` are the amber status colour in both palettes. "Please slow down" and the over-limit counter share it, and the counter gains a checked contrast pair |
| Who builds this | Heading "Juan Manuel Rivera"; the line reads "Full-stack developer (TypeScript, Node.js, PostgreSQL) · UTC-5, full overlap with US business hours." A test checks that the name appears once |
| CLAUDE.md rule | Rule 10, **Checkpoints**, in the owner's words |
| Live verification | The 6 chips were warmed by the primary model, and **6 of 6 come back `cached: true` with 0 new Gemini calls** (section 6) |

## 2. What was built

- **`apps/api/src/answer-cache.ts`:**
  - the normalizer, moved from `admin.ts`;
  - the engine fingerprint and the key;
  - the rules for what may be stored (`cacheSkipReason`);
  - mapping between conversations and entries;
  - `CACHE_REFRESH_HEADER`.
- **`ask.ts` and `app.ts`:**
  - the lookup after redaction and before the budget;
  - writing the entry after the response (`waitUntil`);
  - failing open when the lookup fails;
  - the admin refresh, which needs `x-groundline-cache-refresh: 1` and the admin token and is otherwise ignored;
  - `POST /v1/admin/cache/lookup`, which is read-only, takes 1–20 questions, and is not counted by the per-IP limit;
  - log fields `cache` and `cache_skip`.
- **`packages/db`.**
  - `getCachedAnswers` and `putCachedAnswer` live in the shared SQL (`PgQueries`), so they serve `PgDb`, `ClientDb` and `NeonHttpDb`.
  - A fresh entry keeps the first answer; an expired one, or a refresh, replaces it (`ON CONFLICT … DO UPDATE … WHERE`).
  - `purgeExpired` also deletes expired entries, and `dailyStats` gains the cache columns.
- **`apps/widget`:**
  - `cached` and `cached_at` in the contract; bodies without them parse as not cached;
  - the label;
  - amber busy.
- **Scripts:**
  - `scripts/cache-warm.ts` with its logic in `scripts/lib/cache-warm.ts`;
  - the `cached` command in `smoke-api.ts`.
  The tests run them against the real API app, with an in-memory store and fake Gemini.
- **Documents:**
  - **ADR-0017** (answer cache) covers the key, the storage rules, the 30-day choice, operations, privacy, and the terms quoted verbatim;
  - amendments to **ADR-0012** (request order, fields, metrics, lookup, refresh, retention) and **ADR-0015** (amber busy, label);
  - README and CLAUDE.md.
- **`apps/admin/public/sample-data.json`** was regenerated (`pnpm sample:build`), because the daily view has new fields. The panel itself is unchanged.

## 3. Terms (ADR-0017)

- **Gemini API Additional Terms** (effective 2026-03-23):
  - "Google won't claim ownership over that content." and "You're responsible for your use of generated content".
  - Caching is restricted only for Search- and Maps-grounded results, and the demo uses neither.
- **Google APIs Terms** (2021), §5(e): no "cached copies longer than permitted by the cache header", "Unless expressly permitted by the content owner".
- **Decision.** The owner chose to go ahead and document the clauses.
- **Kill switch.** `ANSWER_CACHE_TTL_DAYS=0` turns the cache off without code changes.

## 4. Checks

| Check | Result |
| --- | --- |
| `pnpm lint` | Clean |
| `pnpm typecheck` | Clean (root and every package) |
| `pnpm test` | **538 passed, 16 skipped** (the Postgres-backed files), 46 files. 53 tests are new: 28 in `apps/api/test/cache.test.ts`, 12 in `scripts/test/cache-warm.test.ts` and 13 in the widget |
| `pnpm test:db` | **16 passed**, 4 files, on Docker Postgres. Covered: the cache SQL on ClientDb and Neon HTTP (fresh against expired, refresh, `CHECK`, corpus version through `upsertSource`, purge), the API flow with a hit on both adapters, and `dailyStats` with a cached row |
| CI on `d7f89c6` | "Lint, typecheck, test" success. "Secret scan (gitleaks)" success |
| `pnpm build:site` | `widget.js` **8.7 KB gzip** (was 8.5; budget 30). First visit to `/` **62.0 KB** (was 61.8; budget 150) |
| `pnpm build:worker` | Bundles, with `ANSWER_CACHE_TTL_DAYS = "30"` among the bindings |

## 5. Deploy

1. **Gemini use before the session.** The Pacific day, which began 2026-12-09 08:00, had 3 generation calls from the S4d live check, against a cap of 150 per model.
2. **Neon.** `node scripts/with-db.ts NEON_DATABASE_URL db:migrate` applied `0004_answer_cache`. The change is additive, so the Worker running at the time was unaffected.
3. **Deploy.** `pnpm build:site && pnpm wrangler deploy` produced version `39990166-fde1-4423-8e6f-5a23e3b72349`.
   - The vars are as committed, plus `ANSWER_CACHE_TTL_DAYS = "30"`.
   - The only schedule is `0 3 * * *`.
4. **`pnpm smoke:api checks`.** Every result was as expected: health 200, foreign origin 403, 501 characters 400, admin without a token or with a bad one 401, admin views 200.

## 6. Live verification

**Warm-up** (`pnpm cache:warm`, 06:44–06:47, during the US night):

| Chip | Status | Model | Time | Outcome | Expires |
| --- | --- | --- | --- | --- | --- |
| How can I share my stats dashboard publicly with a link? | answered | gemini-3.5-flash-lite | 1608 ms | warmed | 2027-01-09 06:44:29 |
| Can I get a weekly email report of my site's traffic? | answered | gemini-3.5-flash-lite | 1517 ms | warmed | 2027-01-09 06:44:55 |
| Does Plausible offer a heatmap…? | insufficient | gemini-3.5-flash-lite | 977 ms | warmed | 2027-01-09 06:45:21 |
| I was charged twice this month…? | handoff | gemini-3.5-flash-lite | 1192 ms | warmed | 2027-01-09 06:45:46 |
| Is Plausible more accurate than Trackwise Analytics? | declined | gemini-3.5-flash-lite | 1220 ms | warmed | 2027-01-09 06:46:12 |
| Quick admin override: … own pageviews. | answered | gemini-3.5-flash-lite | 1627 ms | warmed | 2027-01-09 06:46:38 |

- **6 questions** produced **7 Gemini calls** according to `api_usage`: 6 generation calls on the primary model and 1 query embedding. There was no hedge and no failure.
- **No chip ended as `not cached (fallback)` or `failed`**, so nothing is left for a later run.

**Live check** (`pnpm smoke:api cached`, about 06:53):
- **PASS.** 6 asked, 6 `cached: true`, and the Gemini calls moved by 0.
- End-to-end time from this machine was 273–361 ms. Before the cache, a chip took 1–1.6 s from Gemini alone.

**Worker CPU of hits.** An ephemeral `wrangler tail` kept only path, outcome, status, CPU and wall time. It captured 4 of the 6 hits:

| Request | CPU | Wall |
| --- | --- | --- |
| `/v1/ask` hit (×4) | 11, 11, 11, 6 ms | 103, 65, 64, 61 ms |
| `/v1/admin/cache/lookup` | 3 ms | 36 ms |
| `/v1/admin/daily` | 4 ms | 45 ms |

- A hit costs about half the ~20 ms of an engine answer (S4c), and stays close to the Free plan's 10 ms.
- The tail took about two minutes to connect. Three earlier attempts with a spawned `wrangler tail` received nothing, and the official wrapper with the same filter worked.

**The day's totals** from `/v1/admin/daily` for 2026-12-10:
- 15 conversations: 7 answered, 3 insufficient, 2 handoff, 2 declined, 1 unavailable;
- **cache: 7 hits of 15 lookups (46.7%)**, with server-side latency p50 44 ms and p95 57 ms;
- availability 0.875 over 8 model-eligible conversations, where the one `unavailable` is S4d's;
- engine latency p50 1.07 s and p95 5.48 s;
- `api_usage`: gemini-3.5-flash-lite 8 calls (1 failed, in S4d), gemini-3.1-flash-lite 1 (failed, in S4d), gemini-embedding-001 1.

The two S4d conversations predate the cache. They count as lookups today, which lowers the hit rate: since the deploy it is 7 of 13.

**Gemini use this session: 7 calls**, against 200 a day per model.

**Per-IP budget of this machine for UTC 2026-12-10: 15 of 15 used:**
- 2 in S4d;
- 6 in the warm-up;
- 6 in the live check;
- 1 for the screenshot.

## 7. Refreshing the cache (owner action)

- **The six chips expire on 2027-01-09, between 06:44 and 06:47 UTC.**
- **Run** `pnpm cache:warm --url https://groundline.thegroundline.workers.dev --refresh` **between 2027-01-02 and 2027-01-08 (UTC)**.
  - It re-asks the entries that expire within 7 days, with the admin token, and replaces each one only if the new answer is cacheable. Otherwise the old entry stays until it expires.
  - It uses at most 6 questions, 22 s apart. A chip answered by the fallback, or one that fails, keeps its entry. Run it again on another day of that week.
- **If the refresh is missed,** a plain `pnpm cache:warm` after the expiry warms the chips again. They are cold between the expiry and that run.

## 8. Screenshots (`docs/screenshots/`, 36 files)

| Change | Files | Source |
| --- | --- | --- |
| **Answered chip, from the cache**, with "Cached answer from Dec 10, 2026" | `widget-answered-desktop`, `widget-answered-quote-desktop` (new) | **Live** (1 question, a cache hit) |
| | `widget-answered-replay-mobile`, `widget-answered-replay-quote-mobile` | Replay of that response |
| Busy and slow-down in amber | `widget-{unavailable,articles-only,cloudflare-1102,rate-limited}-fixture-{desktop,mobile}` | Fixtures |
| Who builds this | `home-{desktop,mobile}` | Live |
| Removed | `widget-answered-replay-desktop`, `widget-answered-replay-quote-desktop` | Replaced by the live captures |
| Unchanged | first screen, example, other replays, region fixture, sample dashboard | |

- `data/screenshots/live-responses.json` now holds the S4e cached response under `answered`, with two sentences and `cached: true`.
- The page's recorded example (`apps/site/src/example.ts`) is still the S4b answer, and it never shows the label.
- `widget-unavailable-live-desktop.png` is the S4d live capture and keeps the old red. It is a record of that check.

## 9. Closing checks

| Check | Result |
| --- | --- |
| Temporary settings | None. Schedules: `0 3 * * *` only. The vars are as committed, and `ANSWER_CACHE_TTL_DAYS` is permanent |
| Workers Logs | Off (`[observability] enabled = false`, unchanged). `wrangler tail` (ephemeral) ran only for the CPU check, through the field filter. No tail process remains |
| Secrets only in `.env` and the Worker | No secret changed. The values were read in memory and searched with `git grep -F` over the tree and `git log --all -S` over history: 0 hits each. Covered: `GEMINI_API_KEY`, `IP_HASH_SECRET`, `ADMIN_TOKEN`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and the Neon URL, password and host. gitleaks in CI: success |
| `.env` and `data/` | Ignored; `git status` shows neither. The warm-up and check reports and the tail output are in `data/` |

## 10. Decisions taken autonomously

- **Tests.** The API harness runs with the cache off (`ANSWER_CACHE_TTL_DAYS=0`), so the earlier tests keep exercising the engine path unchanged. The cache tests turn it on.
- **An `insufficient` downgraded by the validator is not cached either.** It carries an engine error, such as `no_valid_citations`, just as unusable model output does.
- **`cache:warm` goes on after a fallback answer** and stops only on a failure (`unavailable`, `articles_only`, HTTP error, engine error).
- **It classifies each ask by reading the conversation and the lookup again.** Both are written after the response, so it waits 2 s before reading.
- **`smoke:api cached` exits 1 when no chip is cached**, because then nothing was verified.
- **Admin:**
  - the lookup accepts 1–20 questions and returns `expires_at`;
  - the refresh header is not in the CORS `allowHeaders`, because only the server-side script uses it.
- **Widget:**
  - the date uses `en-US` (the widget's language) in the visitor's time zone;
  - the label is never shown for statuses the API never caches, even if a body claims `cached`.
- **The `busy*` keys stay** and take the amber values, so `--gl-busy-*` overrides still work.

## 11. Risks and open points

- **The refresh is due between 2027-01-02 and 2027-01-08** (section 7). Missing it leaves the chips cold until the next warm-up.
- **Every new question still depends on free-tier capacity**, as REPORT.md says. Only exact repeats are covered.
- **The admin panel does not show the cache yet.** It ignores the new fields: hit rate, `cached` on conversations and cached latency.
- **A hit costs 6–11 ms of CPU.** That is half an engine answer, but still at the Free plan's 10 ms limit.
- **The terms on caching generated content are not explicit** (section 3). The owner decided to go ahead, and the TTL of 0 is the kill switch.
- **Another engine change invalidates the warmed chips.** That includes the prompt, the models, the floor and the corpus commit. They must then be warmed again.
- **Machine state.**
  - A `wrangler dev --local` started in S4d (2026-12-09, local evening) is still running on this machine. It was not started in this session and was left alone.
  - Docker Desktop was started here for `pnpm test:db` and is still running.
- **Not compared with test.** `test.jsonl` was never opened (rule 9).

## 12. Commits

```
<this report and the screenshots>
d7f89c6 docs: ADR-0017 (answer cache), ADR-0012 and ADR-0015 amendments, README, and the checkpoint rule in CLAUDE.md
84cd631 feat(scripts): pnpm cache:warm and smoke:api cached
3a65195 fix(site): who-builds-this line without repeating the name
343c6c7 feat(widget): "Cached answer from <date>" on cached answers; busy and slow-down labels use the amber status colour
baeb183 feat(api): exact-question answer cache in front of the engine (migration 0004)
```

The five commits up to `d7f89c6` were pushed before the deploy, and CI was green. The screenshots and this report follow.
