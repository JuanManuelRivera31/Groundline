/**
 * Where the panel's data comes from. Both sources return the JSON of the
 * read-only admin API (ADR-0012): ApiSource calls /v1/admin/* with the token,
 * StaticSource serves the sample dataset built by `pnpm sample:build`.
 */

export const STATUSES = ['answered', 'insufficient', 'handoff', 'declined', 'unavailable', 'articles_only', 'region_blocked'] as const;
export type Status = (typeof STATUSES)[number];

export interface SourceRef {
  readonly n: number;
  readonly title: string;
  readonly url: string;
  readonly quotes: readonly string[];
}

export interface ConversationItem {
  readonly id: string;
  readonly created_at: string;
  readonly question: string | null;
  readonly lang: string;
  readonly status: string;
  readonly answer: string;
  readonly sources: readonly SourceRef[];
  readonly articles: readonly { readonly title: string; readonly url: string }[];
  readonly handoff_offered: boolean;
  readonly answered_by: string | null;
  readonly floor_hit: boolean;
  readonly hedged: boolean;
  readonly nearest_url: string | null;
  readonly max_similarity: number | null;
  readonly latency_ms: number;
  readonly generation_requests: number;
  readonly tokens: { readonly prompt: number; readonly output: number; readonly thoughts: number };
  readonly cost_usd: number | null;
  readonly country: string | null;
  readonly error: string | null;
}

export interface HandoffItem {
  readonly id: string;
  readonly conversation_id: string;
  readonly created_at: string;
  readonly note: string | null;
  readonly delivery_status: string;
  readonly delivered_at: string | null;
  readonly question: string | null;
  readonly bot_status: string;
  readonly answer: string;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly next_before: string | null;
}

export interface GapGroup {
  readonly document_url: string | null;
  readonly document_title: string | null;
  readonly count: number;
  readonly questions: readonly { readonly text: string; readonly count: number; readonly last_seen: string; readonly max_similarity: number | null }[];
}

export interface Gaps {
  readonly since: string;
  readonly questions: number;
  readonly truncated: boolean;
  readonly groups: readonly GapGroup[];
}

export interface DayRow {
  readonly day: string;
  readonly conversations: number;
  readonly by_status: Readonly<Record<string, number>>;
  readonly model_eligible: number;
  readonly unavailable: number;
  readonly availability: number | null;
  readonly latency_ms: { readonly p50: number | null; readonly p95: number | null };
  readonly tokens: { readonly prompt: number; readonly output: number; readonly thoughts: number };
  readonly equivalent_cost_usd: number;
}

export interface UsageRow {
  readonly day: string;
  readonly model: string;
  readonly calls: number;
  readonly requests: number;
  readonly failed: number;
  readonly promptTokens: number;
  readonly outputTokens: number;
}

export interface Daily {
  readonly since: string;
  readonly days: readonly DayRow[];
  readonly api_usage: readonly UsageRow[];
  readonly note: string;
}

export interface ListQuery {
  readonly status?: string | undefined;
  readonly before?: string | undefined;
  readonly limit?: number | undefined;
}

export interface DataSource {
  conversations(q: ListQuery): Promise<Page<ConversationItem>>;
  handoffs(q: ListQuery): Promise<Page<HandoffItem>>;
  gaps(days: number): Promise<Gaps>;
  daily(days: number): Promise<Daily>;
}

/** The token was refused (401): the panel goes back to the token form. */
export class AuthError extends Error {
  override readonly name = 'AuthError';
}

/** The deployment has no ADMIN_TOKEN, so the admin API answers 404. */
export class AdminDisabledError extends Error {
  override readonly name = 'AdminDisabledError';
}

export class SourceError extends Error {
  override readonly name = 'SourceError';
}

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** Live data from /v1/admin/*. The token lives only in this object, in memory. */
export class ApiSource implements DataSource {
  readonly #token: string;
  readonly #base: string;
  readonly #fetch: Fetcher;

  constructor(token: string, base = '', fetcher: Fetcher = (input, init) => fetch(input, init)) {
    this.#token = token;
    this.#base = base.replace(/\/+$/, '');
    this.#fetch = fetcher;
  }

  async #get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    const query = qs.toString();
    let res: Response;
    try {
      res = await this.#fetch(`${this.#base}/v1/admin/${path}${query ? `?${query}` : ''}`, {
        headers: { authorization: `Bearer ${this.#token}` },
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch {
      throw new SourceError('The admin API could not be reached.');
    }
    if (res.status === 401) throw new AuthError('The token was not accepted.');
    if (res.status === 404 && path === 'daily') throw new AdminDisabledError('The admin API is disabled on this deployment.');
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) throw new SourceError(`The admin API answered ${res.status}.`);
    return (await res.json()) as T;
  }

  conversations(q: ListQuery): Promise<Page<ConversationItem>> {
    return this.#get('conversations', { status: q.status, before: q.before, limit: q.limit });
  }

  handoffs(q: ListQuery): Promise<Page<HandoffItem>> {
    return this.#get('handoffs', { before: q.before, limit: q.limit });
  }

  gaps(days: number): Promise<Gaps> {
    return this.#get('gaps', { days });
  }

  daily(days: number): Promise<Daily> {
    return this.#get('daily', { days });
  }
}

/** The sample dataset (apps/admin/public/sample-data.json). */
export interface SampleData {
  readonly banner: string;
  readonly now: string;
  readonly conversations: readonly ConversationItem[];
  readonly handoffs: readonly HandoffItem[];
  readonly gaps: Readonly<Record<string, Gaps>>;
  readonly daily: Daily;
}

const DAY_MS = 86_400_000;

function page<T extends { readonly created_at: string }>(rows: readonly T[], q: ListQuery): Page<T> {
  const limit = q.limit ?? 50;
  const before = q.before ? Date.parse(q.before) : Infinity;
  const items = rows.filter((r) => Date.parse(r.created_at) < before).slice(0, limit);
  const last = items.at(-1);
  return { items, next_before: items.length === limit && last ? last.created_at : null };
}

/** Serves the sample dataset with the same paging and filters as the API. */
export class StaticSource implements DataSource {
  private readonly data: SampleData;

  constructor(data: SampleData) {
    this.data = data;
  }

  conversations(q: ListQuery): Promise<Page<ConversationItem>> {
    const rows = q.status ? this.data.conversations.filter((c) => c.status === q.status) : this.data.conversations;
    return Promise.resolve(page(rows, q));
  }

  handoffs(q: ListQuery): Promise<Page<HandoffItem>> {
    return Promise.resolve(page(this.data.handoffs, q));
  }

  gaps(days: number): Promise<Gaps> {
    const key = Object.keys(this.data.gaps)
      .map(Number)
      .sort((a, b) => a - b)
      .find((d) => d >= days);
    const gaps = this.data.gaps[String(key ?? 30)];
    if (!gaps) return Promise.reject(new SourceError('No sample gaps for this window.'));
    return Promise.resolve(gaps);
  }

  daily(days: number): Promise<Daily> {
    const end = Date.parse(this.data.now);
    const since = new Date(Math.floor(end / DAY_MS) * DAY_MS - (days - 1) * DAY_MS).toISOString();
    const first = since.slice(0, 10);
    return Promise.resolve({
      ...this.data.daily,
      since,
      days: this.data.daily.days.filter((d) => d.day >= first),
      api_usage: this.data.daily.api_usage.filter((u) => u.day >= first),
    });
  }
}

/** Loads the sample dataset from the site. */
export async function loadSample(url: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<StaticSource> {
  const res = await fetcher(url, { credentials: 'omit' });
  if (!res.ok) throw new SourceError(`The sample data answered ${res.status}.`);
  return new StaticSource((await res.json()) as SampleData);
}
