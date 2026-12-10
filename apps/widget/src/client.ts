import { API_STATUSES, type AskOutcome, type AskResponseBody, type FetchLike, type HandoffOutcome } from './types.ts';

/** Above the engine's 7.5 s budget plus a Neon cold start (3–5 s) and the network. */
export const ASK_TIMEOUT_MS = 25_000;
const HANDOFF_TIMEOUT_MS = 15_000;

const STATUS_SET: ReadonlySet<string> = new Set(API_STATUSES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

/** Only http(s) links are ever rendered; anything else is dropped. */
export function safeUrl(raw: unknown): string | null {
  if (!isString(raw)) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Validates a /v1/ask body. Anything that is not exactly the documented shape
 * (for example Cloudflare's 1102 page, or a proxy's JSON error) returns null.
 */
export function parseAskResponse(value: unknown): AskResponseBody | null {
  if (!isRecord(value)) return null;
  const { conversation_id: id, status, answer, sources, articles, handoff_offered: handoff, lang, cached: rawCached, cached_at: rawCachedAt } = value;
  if (!isString(id) || !isString(status) || !STATUS_SET.has(status) || !isString(answer)) return null;
  if (!Array.isArray(sources) || !Array.isArray(articles) || typeof handoff !== 'boolean') return null;
  const parsedSources: AskResponseBody['sources'][number][] = [];
  for (const s of sources) {
    if (!isRecord(s) || typeof s.n !== 'number' || !isString(s.title) || !Array.isArray(s.quotes)) return null;
    const url = safeUrl(s.url);
    if (url === null) continue;
    parsedSources.push({ n: s.n, title: s.title, url, quotes: s.quotes.filter(isString) });
  }
  const parsedArticles: AskResponseBody['articles'][number][] = [];
  for (const a of articles) {
    if (!isRecord(a) || !isString(a.title)) return null;
    const url = safeUrl(a.url);
    if (url !== null) parsedArticles.push({ title: a.title, url });
  }
  return {
    conversation_id: id,
    status: status as AskResponseBody['status'],
    answer,
    sources: parsedSources,
    articles: parsedArticles,
    handoff_offered: handoff,
    lang: isString(lang) ? lang : 'en',
    ...cacheInfo(rawCached, rawCachedAt),
  };
}

/** `cached` only when the API says so; its date only when it is a valid date (older APIs send neither). */
function cacheInfo(rawCached: unknown, rawCachedAt: unknown): Pick<AskResponseBody, 'cached' | 'cached_at'> {
  const cached = rawCached === true;
  const valid = cached && isString(rawCachedAt) && !Number.isNaN(Date.parse(rawCachedAt));
  return { cached, cached_at: valid ? rawCachedAt : null };
}

function apiErrorMessage(value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.error)) return null;
  const message = value.error.message;
  return isString(message) && message.length > 0 ? message : null;
}

async function readJson(res: Response): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const type = res.headers.get('content-type') ?? '';
  if (!type.toLowerCase().includes('application/json')) return { ok: false };
  try {
    return { ok: true, value: await res.json() };
  } catch {
    return { ok: false };
  }
}

function withTimeout(ms: number): { signal: AbortSignal; done: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
    controller.abort();
  }, ms);
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
    },
    timedOut: () => fired,
  };
}

export function endpoint(base: string, path: string): string {
  return base.replace(/\/+$/, '') + path;
}

/**
 * POST /v1/ask. Never throws: every outcome, including Cloudflare error pages,
 * timeouts and network failures, maps to one AskOutcome.
 */
export async function askApi(fetchFn: FetchLike, base: string, question: string, timeoutMs = ASK_TIMEOUT_MS): Promise<AskOutcome> {
  const t = withTimeout(timeoutMs);
  let res: Response;
  try {
    res = await fetchFn(endpoint(base, '/v1/ask'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question }),
      signal: t.signal,
      credentials: 'omit',
    });
  } catch {
    t.done();
    return { kind: 'failure', reason: t.timedOut() ? 'timeout' : 'network', httpStatus: null };
  }
  try {
    const body = await readJson(res);
    if (res.status === 429) {
      const header = Number(res.headers.get('retry-after'));
      return {
        kind: 'limited',
        message: (body.ok ? apiErrorMessage(body.value) : null) ?? 'Too many questions in a short time. Please wait a moment and try again.',
        retryAfterSec: Number.isFinite(header) && header > 0 ? header : null,
      };
    }
    if (res.status === 400 || res.status === 413) {
      const message = body.ok ? apiErrorMessage(body.value) : null;
      if (message !== null) return { kind: 'rejected', message };
    }
    if (res.status === 403) return { kind: 'failure', reason: 'forbidden', httpStatus: 403 };
    if (!res.ok) return { kind: 'failure', reason: 'server', httpStatus: res.status };
    if (!body.ok) return { kind: 'failure', reason: t.timedOut() ? 'timeout' : 'not_json', httpStatus: res.status };
    const parsed = parseAskResponse(body.value);
    return parsed ? { kind: 'response', body: parsed } : { kind: 'failure', reason: 'bad_shape', httpStatus: res.status };
  } finally {
    t.done();
  }
}

/** POST /v1/handoff. Idempotent on the API side (201 created, 200 already recorded). */
export async function requestHandoff(fetchFn: FetchLike, base: string, conversationId: string): Promise<HandoffOutcome> {
  const t = withTimeout(HANDOFF_TIMEOUT_MS);
  try {
    const res = await fetchFn(endpoint(base, '/v1/handoff'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversation_id: conversationId }),
      signal: t.signal,
      credentials: 'omit',
    });
    if (res.status !== 200 && res.status !== 201) return { ok: false };
    const body = await readJson(res);
    if (!body.ok || !isRecord(body.value)) return { ok: false };
    const { message, notified } = body.value;
    return { ok: true, message: isString(message) ? message : '', notified: notified === true };
  } catch {
    return { ok: false };
  } finally {
    t.done();
  }
}
