# ADR-0017: Exact-question answer cache in the demo API

- Status: Accepted
- Date: 2026-12-10

## Context

In the S4d live check, the first chip ("Answered from the docs") returned `unavailable`: on the Gemini free tier both chain models failed in the US evening. The chips are the first thing a prospect clicks, so they should not depend on free-tier capacity at that moment.

The engine is frozen and measured (`evals/plausible/REPORT.md`). Any fix must sit in the API layer and the widget.

## Decision

### An exact-question cache in front of the engine
- `apps/api/src/answer-cache.ts` and the table `answer_cache` (migration 0004) keep the engine's answer to a question.
- A later request with the **same question** gets that answer **without calling Gemini**.
- `packages/core` has no diff.

### The key
- **The question.** It is the PII-**redacted** question, normalized:
  - NFKC and lower case;
  - collapsed whitespace;
  - no trailing `?!.` and no leading `¿¡`.
  The same normalizer groups the gap report (ADR-0012).
- **An engine fingerprint.** `cache-v1 prompt=<version> embed=<model>@<dims> floor=<floor> retrieval=<mode>:<candidates>:<sources> chain=<models>`.
  - It covers the prompt version and the embedding model, as requested.
  - It also covers the floor, the retrieval settings and the model chain, so a change to any of them invalidates every entry.
  - `cache-v1` (`CACHE_FORMAT`) is bumped by hand when the validator, the stored fields or the response shape change, or when the chunker changes at the same corpus commit.
  - Settings that only affect timing (hedge delay, live budget) are left out.
- **The key itself.** `question_key` = SHA-256 of `[engine, normalized question]`.
- **The corpus version.** It is the other half of the primary key: `key@pinned_commit` of every row in `sources`.
  - It is resolved inside each cache statement, so it costs no extra round trip.
  - A re-ingest at another commit makes every entry a miss by itself.

### What is stored, and what never is
An answer is stored only when **all** of these hold:
1. **A valid engine outcome.** The status is `answered`, `insufficient`, `handoff` or `declined`.
   - `unavailable`, `articles_only` and `region_blocked` are never stored. The table's `CHECK` refuses them too.
2. **No engine error.** An `insufficient` that comes from unusable model output (`invalid_output`) or from a validator downgrade carries an error, and it is served but not kept.
3. **The chain's primary model wrote it, or no model did** (a floor hit).
   - A fallback model's answer is served but not stored. Its measured quality is lower (REPORT.md), and storing it would fix it for every visitor.
   - This includes the fallback answering because the primary's daily cap is spent.
4. **Redaction did not change the question's text.** Nothing derived from a question that held personal data is kept.

### The request (ADR-0012 order, amended)
1. Body checks, origin and the **per-IP limit**: a cache hit counts like any question.
2. The **regional block**. A blocked visitor never gets Gemini output, cached or not.
3. Redaction, then the **lookup**.
   - A hit is answered at once. There is no `createAnswerRuntime`, no quota query and no Gemini call, and it is served **even when the daily AI budget is spent**.
   - A lookup error counts as a miss (fail open). It is logged as `answer_cache_error` with the error class only.
4. The daily budget and the engine run, as before.
5. After the response (`waitUntil`), the conversation row is written. So is the cache entry, when the rules above allow one.
   - A fresh entry keeps the first answer.
   - An expired one is replaced.

**What a hit returns and records:**
- **Response.** `/v1/ask` gains `cached: boolean` and `cached_at: string | null`, the time the entry was written.
- **Conversation row.** It has `cached = true`, 0 generation requests, 0 tokens and a cost of 0. `answered_by` is the model that wrote the answer, and `latency_ms` is the real latency.
- **Log line.** It gains `cache: hit|miss|refresh|off` and, for a miss that stored nothing, `cache_skip: status|error|pii|fallback`.

### Lifetime
- **`ANSWER_CACHE_TTL_DAYS`.**
  - The code default is **7**.
  - **0** turns the cache off, with no lookup and no write.
  - A value above `RETENTION_DAYS` is a configuration error, so cached text never outlives the conversations it came from.
- **The demo sets 30** (`wrangler.toml`), the maximum, equal to `RETENTION_DAYS`:
  - the corpus is pinned to one commit (ADR-0005);
  - the key changes with any engine change;
  - so a cached answer cannot drift from what the engine would answer now, and the chips stay warm for the whole sales period.
- **The daily retention cron** (`0 3 * * *`) also deletes expired entries, and every entry when the TTL is 0.

### Operations: warm-up and refresh
- **`pnpm cache:warm --url <base>`**:
  1. reads the chips (`data-question`) from the deployed page;
  2. looks them up through `POST /v1/admin/cache/lookup`, which is read-only, needs the admin token, makes no Gemini call and is not counted by the per-IP limit;
  3. asks only the uncached chips, **at most 6, 22 s apart**.

  Outcomes and limits:
  - A chip answered by the fallback model is reported as `not cached (fallback)`, and the run goes on.
  - A failure (`unavailable`, `articles_only`, an HTTP error, an engine error) stops the run.
  - Nothing is retried: the rest waits for another day.
  - The report gives each entry's `expires_at` and the Gemini calls from `api_usage`.
- **Refresh before expiry.** A fresh entry is always a hit, so re-running a plain warm-up before expiry would change nothing. Hence `pnpm cache:warm --refresh [--refresh-days 7]`:
  - it re-asks the chips whose entry expires within N days;
  - those requests carry `x-groundline-cache-refresh: 1` **and** the admin token;
  - with both, the API skips the lookup, runs the engine, and **replaces** the entry only if the new answer is cacheable; otherwise the old entry stays until it expires;
  - without a valid token the header is ignored;
  - the per-IP limit and the budget still apply.
- **The owner's duty.** Entries expire 30 days after the warm-up. The owner must run `pnpm cache:warm --url <base> --refresh` in the **last 7 days before the expiry date**, which each session report states.
- **`pnpm smoke:api cached`** is the live check. It asks only the chips the lookup reports as cached, and it passes when each one returns `cached: true` and the Gemini call count does not move.

### Accounting (`/v1/admin/daily`)
- `cache: {hits, lookups, hit_rate}`, where lookups are the conversations that are not region-blocked.
- `cached_latency_ms: {p50, p95}`.
- Hits are **not model-eligible**, so availability keeps its meaning: the share of conversations that needed the model and got a model answer.
- Hits are left out of the engine's `latency_ms`, so earlier days stay comparable.
- The admin panel is unchanged for now. It ignores the new fields.

### Widget (ADR-0015 amendment)
- **A cached response shows a discreet line**, "Cached answer from Dec 10, 2026":
  - it sits below the sources, before "Talk to a human";
  - the date is in the visitor's time zone, in a `<time datetime>` element;
  - its muted colour is already checked for contrast.
- **When the line is not shown:**
  - the recorded example never shows it;
  - nor do the statuses that are never cached;
  - nor does a `cached_at` that is not a valid date.
- **Older API bodies** without the fields parse as not cached.

## Privacy

- **What is stored.** An entry holds only the redacted, normalized question and the engine's answer, with its cited quotes from the public docs. There is no IP and no raw text.
- **Who can receive it.** A cached answer reaches only someone whose question normalizes to the same redacted text. The answer was generated from that text alone, because redacted spans never reached the model (ADR-0012).
- **No personal data.** A question that redaction changed never writes an entry (rule 4).
- **Lifetime.** Entries live at most `RETENTION_DAYS`, like the conversations.

## Terms

Read on 2026-12-10.

- **Gemini API Additional Terms of Service**, "Effective March 23, 2026" (https://ai.google.dev/gemini-api/terms, which redirects to https://aistudio.google.com/docs/terms).
  - Under "Use of Generated Content": "Google won't claim ownership over that content." and "You're responsible for your use of generated content".
  - The only caching restrictions are for grounded results:
    - "Grounding with Google Search": "You will not, and will not allow your end user or any third party to, cache, …";
    - "Grounding with Google Maps": "cache or store Google Maps Grounded Results except …".
  - The demo uses neither form of grounding. Its retrieval is its own (ADR-0008).
- **Google APIs Terms of Service**, "Last modified: November 9, 2021" (https://developers.google.com/terms).
  - Section 5(e), on content returned from the APIs: "Unless expressly permitted by the content owner or by applicable law, you will not, and will not permit your end users …" to "keep cached copies longer than permitted by the cache header;".
  - The terms do not say whether generated text is such content.
- **Reading.**
  - Google claims no ownership of generated content and makes the developer responsible for its use, so the "content owner" exception applies to generated answers.
  - The demo already keeps the same answers for 30 days in `conversations`, and permanently in the committed eval runs.
- **Owner decision.** On 2026-12-10, after reading these clauses, the owner approved going ahead.
- **If Google states otherwise:** set `ANSWER_CACHE_TTL_DAYS=0`. That turns the cache off without a deploy of new code.

## Consequences

- **The chips no longer depend on free-tier capacity** once warmed, and a hit costs no quota. The free tier's measured `unavailable` rate still applies to every new question.
- **The same question gets the same answer** for up to 30 days. The engine runs at temperature 0, so this changes little, but an answer improved by an engine change appears only through the new key.
- **Each miss costs one extra small query** before the engine, plus a deferred write. A hit skips the quota query, the embedding lookup, the vector search and Gemini, so it uses far less Worker CPU than a miss (ADR-0013).
- **Rows written before 0004 have `cached = false`.** Hit rates start on the deploy day.

## Sources

- **Cloudflare Workers Web Crypto** (dateModified 2026-11-21, read 2026-12-10): "Workers implements all operations of the WebCrypto standard", and SHA-256 is supported for `digest()`. https://developers.cloudflare.com/workers/runtime-apis/web-crypto/
- **PostgreSQL 19, `INSERT … ON CONFLICT`:**
  - "Only rows for which this expression returns true will be updated or selected for return";
  - "if a row was locked but not updated or selected because an ON CONFLICT ... WHERE clause condition was not satisfied, the row will not be returned".

  `putCachedAnswer` reports a kept fresh entry through that empty `RETURNING`. https://www.postgresql.org/docs/current/sql-insert.html
- **MDN `Intl.DateTimeFormat()`** (last modified 2026-11-13): `month: "short"`, `day`/`year: "numeric"`, and for `timeZone`, "The default is the runtime's time zone". https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat
- **Gemini API Additional Terms and Google APIs Terms:** see Terms above.
