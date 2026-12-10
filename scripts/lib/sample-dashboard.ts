// Builds the public sample dashboard's data (/sample-dashboard) from recorded dev
// answer runs: synthetic eval questions only, never visitor data, never test-set runs
// (CLAUDE.md rule 9). The shapes are produced by the same view functions as the
// admin API (apps/api/src/admin.ts), so the panel cannot tell the two sources apart.
import { fallbackLanguage, redactPii } from '../../packages/core/src/index.ts';
import type { ConversationRecord, ConversationSource, DailyApiUsage, DailyConversationStats, GapRow } from '../../packages/db/src/index.ts';
import { conversationView, dailyView, groupGaps } from '../../apps/api/src/admin.ts';

export const SAMPLE_BANNER = 'Sample data from the evaluation runs — synthetic questions, simulated dates, no visitor data.';
export const SAMPLE_DAYS = 14;
export const GAP_WINDOWS = [7, 14, 30] as const;
const DAY_MS = 86_400_000;

/** The parts of a recorded answer-run row that the dashboard needs. */
export interface RunRecord {
  readonly id: string;
  readonly question: string;
  readonly status: string;
  readonly answer: string;
  readonly citations: readonly { readonly marker: number; readonly source_id: string; readonly url: string; readonly quote: string }[];
  readonly cited_sources: readonly { readonly source_id: string; readonly url: string; readonly title: string }[];
  readonly sources: readonly { readonly url: string; readonly similarity: number }[];
  readonly articles: readonly { readonly title: string; readonly url: string }[];
  readonly max_similarity: number | null;
  readonly floor_hit: boolean;
  readonly handoff_offered: boolean;
  readonly error: string | null;
  readonly usage: { readonly generationRequests: number; readonly promptTokens: number; readonly outputTokens: number; readonly thoughtsTokens: number; readonly embeddingTokens?: number };
  readonly latency: { readonly totalMs: number };
  readonly cost_usd: number | null;
  readonly answered_by: string | null;
  readonly attempts?: readonly { readonly model: string; readonly status: number | null; readonly outcome: string }[];
}

export interface AnswerRun {
  readonly label: string;
  readonly createdAt: string;
  readonly mode: string;
  readonly config: { readonly embeddingModel?: string };
  readonly records: readonly RunRecord[];
}

/** 32-bit FNV-1a with the murmur3 finalizer: a stable, well-mixed, dependency-free hash. */
export function fnv1a(text: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** A deterministic UUID (version 4 layout, variant 8) derived from a key. */
export function stableUuid(key: string): string {
  const hex = [0, 1, 2, 3].map((i) => fnv1a(key, 0x811c9dc5 ^ (i * 0x9e3779b1)).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function docUrl(url: string): string {
  return url.replace(/#.*$/, '');
}

/** "https://plausible.io/docs/custom-locations" → "Custom locations", when no run recorded a title. */
export function titleFromUrl(url: string): string {
  const slug = docUrl(url).replace(/\/+$/, '').split('/').at(-1) ?? url;
  const words = slug.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function titleIndex(runs: readonly { readonly records: readonly Partial<RunRecord>[] }[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const run of runs) {
    for (const r of run.records) {
      for (const s of r.cited_sources ?? []) if (!titles.has(docUrl(s.url))) titles.set(docUrl(s.url), s.title);
      for (const a of r.articles ?? []) if (!titles.has(docUrl(a.url))) titles.set(docUrl(a.url), a.title);
    }
  }
  return titles;
}

/** Verified citations grouped by display marker, as the API stores them. */
function citedSources(r: RunRecord): ConversationSource[] {
  const titles = new Map(r.cited_sources.map((s) => [s.source_id, s.title]));
  const byMarker = new Map<number, { n: number; title: string; url: string; quotes: string[] }>();
  for (const c of r.citations) {
    const entry = byMarker.get(c.marker) ?? { n: c.marker, title: titles.get(c.source_id) ?? titleFromUrl(c.url), url: c.url, quotes: [] };
    if (!entry.quotes.includes(c.quote)) entry.quotes.push(c.quote);
    byMarker.set(c.marker, entry);
  }
  return [...byMarker.values()].sort((a, b) => a.n - b.n);
}

interface UsageEvent {
  readonly ts: Date;
  readonly model: string;
  readonly ok: boolean;
  readonly promptTokens: number;
  readonly outputTokens: number;
}

export interface SampleConversation {
  readonly record: ConversationRecord;
  readonly usage: readonly UsageEvent[];
}

/**
 * Spreads the rows over SAMPLE_DAYS days ending on the last run's day, in a
 * fixed order (runs interleaved by hash), at hashed times between 08:00 and
 * 22:00 UTC. The dates are simulated and the page says so.
 */
export function sampleConversations(runs: readonly AnswerRun[], titleRuns: readonly Pick<AnswerRun, 'records'>[] = []): SampleConversation[] {
  const titles = titleIndex([...runs, ...titleRuns]);
  const endDay = Math.max(...runs.map((r) => Date.parse(r.createdAt.slice(0, 10))));
  const rows = runs
    .flatMap((run) => run.records.map((r) => ({ run, r, key: `${run.label}/${r.id}` })))
    .sort((a, b) => fnv1a(a.key) - fnv1a(b.key) || a.key.localeCompare(b.key));
  return rows.map(({ run, r, key }, i) => {
    const dayStart = endDay - (SAMPLE_DAYS - 1) * DAY_MS + Math.floor((i * SAMPLE_DAYS) / rows.length) * DAY_MS;
    const createdAt = new Date(dayStart + 8 * 3_600_000 + (fnv1a(key, 7) % (14 * 3_600_000)));
    const nearest = r.sources[0];
    const question = redactPii(r.question).text;
    const record: ConversationRecord = {
      id: stableUuid(key),
      createdAt,
      questionRedacted: question,
      lang: fallbackLanguage(question),
      status: r.status,
      answer: r.answer,
      sources: citedSources(r),
      articles: r.articles,
      handoffOffered: r.handoff_offered,
      answeredBy: r.answered_by,
      floorHit: r.floor_hit,
      hedged: false,
      nearestUrl: nearest?.url ?? null,
      nearestTitle: nearest ? (titles.get(docUrl(nearest.url)) ?? titleFromUrl(nearest.url)) : null,
      maxSimilarity: r.sources.length > 0 ? r.max_similarity : null,
      latencyMs: r.latency.totalMs,
      generationRequests: r.usage.generationRequests,
      promptTokens: r.usage.promptTokens,
      outputTokens: r.usage.outputTokens,
      thoughtsTokens: r.usage.thoughtsTokens,
      costUsd: r.cost_usd,
      country: null,
      error: r.error,
      cached: false,
    };
    const usage: UsageEvent[] = [];
    if ((r.usage.embeddingTokens ?? 0) > 0 && run.config.embeddingModel) {
      usage.push({ ts: createdAt, model: run.config.embeddingModel, ok: true, promptTokens: r.usage.embeddingTokens ?? 0, outputTokens: 0 });
    }
    for (const a of r.attempts ?? []) {
      const ok = a.outcome === 'ok' && a.status === 200;
      const answered = ok && a.model === r.answered_by;
      usage.push({ ts: createdAt, model: a.model, ok, promptTokens: answered ? r.usage.promptTokens : 0, outputTokens: answered ? r.usage.outputTokens : 0 });
    }
    return { record, usage };
  });
}

function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** PostgreSQL percentile_cont: linear interpolation between the closest ranks. */
export function percentileCont(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = p * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return (s[lo] ?? 0) + ((s[hi] ?? 0) - (s[lo] ?? 0)) * (pos - lo);
}

/** Same aggregation as PgQueries.dailyStats, in TypeScript. */
export function dailyStats(conversations: readonly SampleConversation[]): { conversations: DailyConversationStats[]; apiUsage: DailyApiUsage[] } {
  const byDay = new Map<string, ConversationRecord[]>();
  for (const { record } of conversations) byDay.set(day(record.createdAt), [...(byDay.get(day(record.createdAt)) ?? []), record]);
  const stats = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, list]): DailyConversationStats => {
      const byStatus: Record<string, number> = {};
      for (const c of list) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
      const timed = list.filter((c) => c.status !== 'region_blocked' && !c.cached).map((c) => c.latencyMs);
      const cachedTimes = list.filter((c) => c.cached).map((c) => c.latencyMs);
      return {
        day: d,
        total: list.length,
        byStatus,
        modelEligible: list.filter((c) => !c.floorHit && !c.cached && c.status !== 'region_blocked' && c.status !== 'articles_only').length,
        unavailable: list.filter((c) => c.status === 'unavailable').length,
        latencyP50Ms: percentileCont(timed, 0.5),
        latencyP95Ms: percentileCont(timed, 0.95),
        promptTokens: list.reduce((s, c) => s + c.promptTokens, 0),
        outputTokens: list.reduce((s, c) => s + c.outputTokens, 0),
        thoughtsTokens: list.reduce((s, c) => s + c.thoughtsTokens, 0),
        costUsd: Math.round(list.reduce((s, c) => s + (c.costUsd ?? 0), 0) * 1e7) / 1e7,
        cached: list.filter((c) => c.cached).length,
        cachedLatencyP50Ms: percentileCont(cachedTimes, 0.5),
        cachedLatencyP95Ms: percentileCont(cachedTimes, 0.95),
      };
    });
  const usage = new Map<string, DailyApiUsage>();
  for (const { usage: events } of conversations) {
    for (const u of events) {
      const key = `${day(u.ts)}|${u.model}`;
      const prev = usage.get(key) ?? { day: day(u.ts), model: u.model, calls: 0, requests: 0, failed: 0, promptTokens: 0, outputTokens: 0 };
      usage.set(key, {
        ...prev,
        calls: prev.calls + 1,
        requests: prev.requests + 1,
        failed: prev.failed + (u.ok ? 0 : 1),
        promptTokens: prev.promptTokens + u.promptTokens,
        outputTokens: prev.outputTokens + u.outputTokens,
      });
    }
  }
  const apiUsage = [...usage.values()].sort((a, b) => a.day.localeCompare(b.day) || a.model.localeCompare(b.model));
  return { conversations: stats, apiUsage };
}

export interface SampleData {
  readonly banner: string;
  readonly generated_from: readonly string[];
  /** End of the simulated window; the panel computes "last N days" from it. */
  readonly now: string;
  readonly conversations: readonly Record<string, unknown>[];
  readonly handoffs: readonly Record<string, unknown>[];
  readonly gaps: Readonly<Record<string, unknown>>;
  readonly daily: Readonly<Record<string, unknown>>;
}

/**
 * The whole sample dataset. Hand-off cases assume the visitor pressed
 * "Talk to a human" on every hand-off and "I don't know" reply.
 */
export function buildSampleData(runs: readonly AnswerRun[], files: readonly string[], titleRuns: readonly Pick<AnswerRun, 'records'>[] = []): SampleData {
  const rows = sampleConversations(runs, titleRuns);
  const newest = Math.max(...rows.map((r) => r.record.createdAt.getTime()));
  const now = new Date(Math.floor(newest / DAY_MS) * DAY_MS + DAY_MS - 1000);
  const records = rows.map((r) => r.record).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));

  const handoffs = records
    .filter((c) => c.status === 'handoff' || c.status === 'insufficient')
    .map((c) => ({
      id: stableUuid(`handoff/${c.id}`),
      conversation_id: c.id,
      created_at: new Date(c.createdAt.getTime() + 40_000).toISOString(),
      note: null,
      delivery_status: 'not_configured',
      delivered_at: null,
      question: c.questionRedacted,
      bot_status: c.status,
      answer: c.answer,
    }));

  const gapRows: GapRow[] = records
    .filter((c) => c.status === 'insufficient' && c.questionRedacted !== null)
    .map((c) => ({ questionRedacted: c.questionRedacted ?? '', nearestUrl: c.nearestUrl, nearestTitle: c.nearestTitle, maxSimilarity: c.maxSimilarity, createdAt: c.createdAt }));
  const gaps: Record<string, unknown> = {};
  for (const days of GAP_WINDOWS) {
    const since = new Date(now.getTime() - days * DAY_MS);
    const inWindow = gapRows.filter((g) => g.createdAt >= since);
    gaps[String(days)] = { since: since.toISOString(), questions: inWindow.length, truncated: false, groups: groupGaps(inWindow) };
  }

  const since = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS - (30 - 1) * DAY_MS);
  return {
    banner: SAMPLE_BANNER,
    generated_from: files,
    now: now.toISOString(),
    conversations: records.map(conversationView),
    handoffs,
    gaps,
    daily: { since: since.toISOString(), ...dailyView(dailyStats(rows)) },
  };
}
