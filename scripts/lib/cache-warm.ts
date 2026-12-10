// Logic of `pnpm cache:warm` and `pnpm smoke:api cached` (ADR-0017), with injected I/O so it
// is tested offline. Both talk to a deployed demo API:
// - GET / for the chips (the data-question attributes the visitor clicks);
// - POST /v1/admin/cache/lookup and GET /v1/admin/daily, /v1/admin/conversations/:id with
//   ADMIN_TOKEN (never printed);
// - POST /v1/ask for the questions, which counts against the per-IP limit (3 a minute, 15 a day).
import { CACHE_REFRESH_HEADER } from '../../apps/api/src/answer-cache.ts';

/** At most this many /v1/ask calls per run, whatever the page holds. */
export const MAX_ASKS = 6;
/** Spacing between asks, for the 3-per-minute limit. */
export const ASK_SPACING_MS = 22_000;
/** The conversation and the cache entry are written after the response: wait before reading them. */
export const SETTLE_MS = 2_000;
const DAY_MS = 86_400_000;
const NEVER_CACHED = new Set(['unavailable', 'articles_only', 'region_blocked']);

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface ApiDeps {
  /** Base URL of the deployment, without a trailing slash. */
  readonly base: string;
  readonly adminToken: string;
  readonly fetch: FetchFn;
  readonly sleep: (ms: number) => Promise<void>;
  readonly log: (line: string) => void;
  readonly now: () => number;
}

export interface LookupItem {
  readonly question: string;
  readonly cached: boolean;
  readonly cached_at: string | null;
  readonly expires_at: string | null;
  readonly status: string | null;
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The chips' questions: every data-question attribute of the page, in order, decoded, without duplicates. */
export function chipQuestions(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/\sdata-question\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const q = decodeEntities(m[1] ?? m[2] ?? '').trim();
    if (q && !out.includes(q)) out.push(q);
  }
  return out;
}

function adminHeaders(deps: ApiDeps): Record<string, string> {
  return { authorization: `Bearer ${deps.adminToken}`, 'content-type': 'application/json' };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchChips(deps: ApiDeps): Promise<string[]> {
  const res = await deps.fetch(`${deps.base}/`);
  if (!res.ok) throw new Error(`GET / answered HTTP ${String(res.status)}`);
  const chips = chipQuestions(await res.text());
  if (chips.length === 0) throw new Error('No chips (data-question) found on the page.');
  return chips;
}

export async function lookupCache(deps: ApiDeps, questions: readonly string[]): Promise<{ ttlDays: number; items: LookupItem[] }> {
  const res = await deps.fetch(`${deps.base}/v1/admin/cache/lookup`, { method: 'POST', headers: adminHeaders(deps), body: JSON.stringify({ questions }) });
  if (!res.ok) throw new Error(`Cache lookup answered HTTP ${String(res.status)}${res.status === 401 ? ' (check ADMIN_TOKEN in .env)' : ''}`);
  const body = (await readJson(res)) as { ttl_days?: number; items?: LookupItem[] } | null;
  const items = body?.items;
  if (items?.length !== questions.length) throw new Error('Unexpected cache lookup response.');
  return { ttlDays: body?.ttl_days ?? 0, items };
}

/** Gemini HTTP calls recorded in api_usage over the last two UTC days (a delta is what matters). */
export async function geminiCalls(deps: ApiDeps): Promise<number> {
  const res = await deps.fetch(`${deps.base}/v1/admin/daily?days=2`, { headers: adminHeaders(deps) });
  if (!res.ok) throw new Error(`/v1/admin/daily answered HTTP ${String(res.status)}`);
  const body = (await readJson(res)) as { api_usage?: { calls: number }[] } | null;
  return (body?.api_usage ?? []).reduce((n, u) => n + u.calls, 0);
}

interface AskResult {
  readonly http: number;
  readonly status: string | null;
  readonly conversationId: string | null;
  readonly cached: boolean;
  readonly cachedAt: string | null;
  readonly ms: number;
}

async function ask(deps: ApiDeps, question: string, refresh: boolean): Promise<AskResult> {
  const started = deps.now();
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (refresh) Object.assign(headers, { [CACHE_REFRESH_HEADER]: '1', authorization: `Bearer ${deps.adminToken}` });
  try {
    const res = await deps.fetch(`${deps.base}/v1/ask`, { method: 'POST', headers, body: JSON.stringify({ question }) });
    const body = (await readJson(res)) as { status?: string; conversation_id?: string; cached?: boolean; cached_at?: string | null } | null;
    return {
      http: res.status,
      status: typeof body?.status === 'string' ? body.status : null,
      conversationId: typeof body?.conversation_id === 'string' ? body.conversation_id : null,
      cached: body?.cached === true,
      cachedAt: typeof body?.cached_at === 'string' ? body.cached_at : null,
      ms: deps.now() - started,
    };
  } catch {
    return { http: 0, status: null, conversationId: null, cached: false, cachedAt: null, ms: deps.now() - started };
  }
}

interface ConversationInfo {
  readonly answeredBy: string | null;
  readonly error: string | null;
}

/** The conversation row (written after the response): one more read after SETTLE_MS if it is not there yet. */
async function conversationInfo(deps: ApiDeps, id: string): Promise<ConversationInfo | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await deps.sleep(SETTLE_MS);
    const res = await deps.fetch(`${deps.base}/v1/admin/conversations/${id}`, { headers: adminHeaders(deps) });
    if (res.ok) {
      const body = (await readJson(res)) as { answered_by?: string | null; error?: string | null } | null;
      return { answeredBy: body?.answered_by ?? null, error: body?.error ?? null };
    }
  }
  return null;
}

export type ChipOutcome =
  | 'already cached'
  | 'warmed'
  | 'refreshed'
  | 'not cached (fallback)'
  | 'kept (fallback)'
  | `failed (${string})`
  | `kept (failed: ${string})`
  | 'not attempted'
  | 'dry run';

export interface ChipReport {
  readonly question: string;
  readonly outcome: ChipOutcome;
  readonly status: string | null;
  readonly answeredBy: string | null;
  readonly cachedAt: string | null;
  readonly expiresAt: string | null;
  readonly askMs: number | null;
}

export interface WarmOptions {
  readonly dryRun?: boolean;
  /** Also re-ask, with the refresh header, the chips whose entry expires within `refreshDays`. */
  readonly refresh?: boolean;
  readonly refreshDays?: number;
  readonly spacingMs?: number;
  readonly maxAsks?: number;
}

export interface WarmReport {
  readonly base: string;
  readonly at: string;
  readonly ttlDays: number;
  readonly asks: number;
  readonly geminiCalls: { readonly before: number; readonly after: number; readonly delta: number } | null;
  readonly stoppedEarly: boolean;
  readonly chips: readonly ChipReport[];
}

const short = (q: string): string => (q.length > 60 ? `${q.slice(0, 57)}...` : q);

/**
 * Asks the chips that have no fresh cache entry (and, with `refresh`, those about to expire),
 * one at a time and spaced for the per-IP limit, at most MAX_ASKS. A chip answered by the
 * fallback model is reported and the run goes on; a failure (unavailable, articles_only,
 * HTTP error, an engine error) stops the run, so the rest waits for another day. Never retries.
 */
export async function warmChips(deps: ApiDeps, options: WarmOptions = {}): Promise<WarmReport> {
  const spacing = options.spacingMs ?? ASK_SPACING_MS;
  const maxAsks = Math.min(options.maxAsks ?? MAX_ASKS, MAX_ASKS);
  const refreshWithin = (options.refreshDays ?? 7) * DAY_MS;
  const chips = await fetchChips(deps);
  const { ttlDays, items } = await lookupCache(deps, chips);
  if (ttlDays === 0) throw new Error('The answer cache is off on this deployment (ANSWER_CACHE_TTL_DAYS=0).');
  const at = new Date(deps.now()).toISOString();

  const due = (item: LookupItem): 'warm' | 'refresh' | null => {
    if (!item.cached) return 'warm';
    if (options.refresh && item.expires_at !== null && Date.parse(item.expires_at) - deps.now() <= refreshWithin) return 'refresh';
    return null;
  };
  const reports: ChipReport[] = items.map((item) => ({
    question: item.question,
    outcome: due(item) === null ? 'already cached' : options.dryRun ? 'dry run' : 'not attempted',
    status: item.status,
    answeredBy: null,
    cachedAt: item.cached_at,
    expiresAt: item.expires_at,
    askMs: null,
  }));

  let calls: WarmReport['geminiCalls'] = null;
  let asks = 0;
  let stoppedEarly = false;
  if (!options.dryRun) {
    const before = await geminiCalls(deps);
    for (const [i, item] of items.entries()) {
      const kind = due(item);
      if (kind === null) continue;
      if (asks >= maxAsks) {
        stoppedEarly = true;
        break;
      }
      if (asks > 0) await deps.sleep(spacing);
      asks++;
      const r = await ask(deps, item.question, kind === 'refresh');
      const info = r.conversationId ? await conversationInfo(deps, r.conversationId) : null;
      let after = (await lookupCache(deps, [item.question])).items[0];
      if (r.http === 200 && r.status !== null && !NEVER_CACHED.has(r.status) && after && (!after.cached || after.cached_at === item.cached_at)) {
        // The cache entry is written after the response too: look once more before concluding.
        await deps.sleep(SETTLE_MS);
        after = (await lookupCache(deps, [item.question])).items[0];
      }
      const written = after !== undefined && after.cached && after.cached_at !== item.cached_at;
      let outcome: ChipOutcome;
      if (r.http !== 200 || r.status === null) outcome = kind === 'refresh' ? `kept (failed: HTTP ${String(r.http)})` : `failed (HTTP ${String(r.http)})`;
      else if (NEVER_CACHED.has(r.status)) outcome = kind === 'refresh' ? `kept (failed: ${r.status})` : `failed (${r.status})`;
      else if (written) outcome = kind === 'refresh' ? 'refreshed' : 'warmed';
      else if (info?.error) outcome = kind === 'refresh' ? `kept (failed: engine error)` : `failed (engine error)`;
      else outcome = kind === 'refresh' ? 'kept (fallback)' : 'not cached (fallback)';
      reports[i] = {
        question: item.question,
        outcome,
        status: r.status,
        answeredBy: info?.answeredBy ?? null,
        cachedAt: after?.cached_at ?? item.cached_at,
        expiresAt: after?.expires_at ?? item.expires_at,
        askMs: r.ms,
      };
      deps.log(`  ${short(item.question)}: ${outcome} (HTTP ${String(r.http)}, ${r.status ?? 'no status'}, ${String(r.ms)} ms${info?.answeredBy ? `, ${info.answeredBy}` : ''})`);
      if (outcome.startsWith('failed') || outcome.startsWith('kept (failed')) {
        stoppedEarly = items.slice(i + 1).some((x) => due(x) !== null);
        break;
      }
    }
    const afterCalls = await geminiCalls(deps);
    calls = { before, after: afterCalls, delta: afterCalls - before };
  }

  for (const c of reports) deps.log(`${c.outcome.padEnd(22)} ${short(c.question)}${c.expiresAt ? `  expires ${c.expiresAt}` : ''}`);
  if (calls) deps.log(`Asks: ${String(asks)} (max ${String(maxAsks)}). Gemini calls: ${String(calls.delta)} (api_usage, before ${String(calls.before)}, after ${String(calls.after)}).`);
  return { base: deps.base, at, ttlDays, asks, geminiCalls: calls, stoppedEarly, chips: reports };
}

export interface VerifyReport {
  readonly passed: boolean;
  readonly asked: number;
  readonly geminiDelta: number;
  readonly chips: readonly { readonly question: string; readonly result: 'cached' | 'NOT cached' | 'skipped (not cached)'; readonly http: number | null; readonly status: string | null; readonly cachedAt: string | null; readonly ms: number | null }[];
}

/**
 * Live check after a warm-up: asks only the chips the lookup reports as cached (spaced for
 * the per-IP limit), and passes when every one of them comes back `cached: true` with no new
 * Gemini call. Uncached chips are listed and never asked.
 */
export async function verifyCached(deps: ApiDeps, options: { readonly spacingMs?: number } = {}): Promise<VerifyReport> {
  const spacing = options.spacingMs ?? ASK_SPACING_MS;
  const chips = await fetchChips(deps);
  const { items } = await lookupCache(deps, chips);
  const before = await geminiCalls(deps);
  const out: VerifyReport['chips'][number][] = [];
  let asked = 0;
  for (const item of items) {
    if (!item.cached || asked >= MAX_ASKS) {
      out.push({ question: item.question, result: 'skipped (not cached)', http: null, status: null, cachedAt: null, ms: null });
      continue;
    }
    if (asked > 0) await deps.sleep(spacing);
    asked++;
    const r = await ask(deps, item.question, false);
    out.push({ question: item.question, result: r.cached ? 'cached' : 'NOT cached', http: r.http, status: r.status, cachedAt: r.cachedAt, ms: r.ms });
    deps.log(`  ${short(item.question)}: HTTP ${String(r.http)} ${r.status ?? 'no status'} cached=${String(r.cached)} cached_at=${r.cachedAt ?? '-'} ${String(r.ms)} ms`);
  }
  await deps.sleep(SETTLE_MS);
  const geminiDelta = (await geminiCalls(deps)) - before;
  const passed = asked > 0 && out.every((c) => c.result !== 'NOT cached') && geminiDelta === 0;
  for (const c of out) if (c.result === 'skipped (not cached)') deps.log(`  ${short(c.question)}: skipped (not cached)`);
  deps.log(`${passed ? 'PASS' : 'FAIL'}: ${String(asked)} asked, ${String(out.filter((c) => c.result === 'cached').length)} cached, Gemini calls delta ${String(geminiDelta)}.`);
  return { passed, asked, geminiDelta, chips: out };
}
