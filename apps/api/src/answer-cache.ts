import type { AnswerResult, AppConfig } from '@groundline/core';
import type { CacheableStatus, CachedAnswer, CachedAnswerInput, ConversationRecord } from '@groundline/db';
import { sha256Hex } from './crypto.ts';

/**
 * Exact-question answer cache of the demo API (ADR-0017). The engine is not
 * involved: this layer decides what is looked up, what may be stored and how a
 * stored answer becomes a conversation.
 */

/**
 * Format of the cached entries. Bump it when the validator, the stored fields or
 * the response shape change, or when the chunker changes at the same corpus commit:
 * every older entry then stops matching.
 */
export const CACHE_FORMAT = 'cache-v1';

/** Sent with the admin token by `pnpm cache:warm --refresh`; ignored without a valid token. */
export const CACHE_REFRESH_HEADER = 'x-groundline-cache-refresh';

const DAY_MS = 86_400_000;
const CACHEABLE: ReadonlySet<string> = new Set<CacheableStatus>(['answered', 'insufficient', 'handoff', 'declined']);

/** Lower case, NFKC, collapsed whitespace, no trailing punctuation: "How do I…?" and "how do i… " are the same question. */
export function normalizeQuestion(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s?!.¿¡]+$/u, '')
    .replace(/^[\s¿¡]+/u, '')
    .trim();
}

/**
 * The engine settings an answer depends on: prompt, embedding model and size,
 * floor, retrieval, and the model chain. Any change makes every entry a miss.
 * The corpus commit is the other part of the key; the store resolves it from `sources`.
 */
export function engineFingerprint(config: AppConfig): string {
  const a = config.answer;
  const e = config.embedding;
  return [
    CACHE_FORMAT,
    `prompt=${a.promptVersion}`,
    `embed=${e.model}@${String(e.dimensions)}`,
    `floor=${String(a.floor)}`,
    `retrieval=${a.retrievalMode}:${String(a.candidates)}:${String(a.sources)}`,
    `chain=${config.generation.models.join('>')}`,
  ].join(' ');
}

export interface CacheKey {
  /** SHA-256 hex of [engine, norm]. */
  readonly key: string;
  readonly norm: string;
  readonly engine: string;
}

/** Key of an already redacted question. */
export async function cacheKeyFor(config: AppConfig, redactedQuestion: string): Promise<CacheKey> {
  const engine = engineFingerprint(config);
  const norm = normalizeQuestion(redactedQuestion);
  return { key: await sha256Hex(JSON.stringify([engine, norm])), norm, engine };
}

/** Entries created after this instant are fresh. */
export function freshSince(now: number, ttlDays: number): Date {
  return new Date(now - ttlDays * DAY_MS);
}

export function expiresAt(createdAt: Date, ttlDays: number): Date {
  return new Date(createdAt.getTime() + ttlDays * DAY_MS);
}

/** Why a live answer was not stored. */
export type CacheSkip = 'status' | 'error' | 'fallback' | 'pii';

/**
 * Whether a live engine result may be cached (ADR-0017):
 * - a valid engine outcome (answered, insufficient, handoff, declined) with no engine error,
 *   so an "insufficient" caused by unusable model output is never kept;
 * - written by the chain's primary model, or by no model at all (floor hit): a fallback
 *   answer is served but not stored, because its measured quality is lower;
 * - for a question that redaction left unchanged: nothing derived from text with personal data is kept.
 */
export function cacheSkipReason(
  result: Pick<AnswerResult, 'status' | 'error' | 'answeredBy' | 'floorHit'>,
  primaryModel: string,
  redactedSpans: number,
): CacheSkip | null {
  if (!CACHEABLE.has(result.status)) return 'status';
  if (result.error !== null) return 'error';
  if (redactedSpans > 0) return 'pii';
  if (!result.floorHit && result.answeredBy !== primaryModel) return 'fallback';
  return null;
}

export function isCacheableStatus(status: string): status is CacheableStatus {
  return CACHEABLE.has(status);
}

/** The entry to store for a conversation the engine just answered. */
export function entryFor(record: ConversationRecord, status: CacheableStatus, key: CacheKey, createdAt: Date): CachedAnswerInput {
  return {
    questionKey: key.key,
    questionNorm: key.norm,
    engine: key.engine,
    createdAt,
    originConversationId: record.id,
    status,
    answer: record.answer,
    sources: record.sources,
    articles: record.articles,
    handoffOffered: record.handoffOffered,
    answeredBy: record.answeredBy,
    floorHit: record.floorHit,
    nearestUrl: record.nearestUrl,
    nearestTitle: record.nearestTitle,
    maxSimilarity: record.maxSimilarity,
  };
}

/** The stored answer's fields for a conversation served from the cache (no tokens, no cost). */
export function cachedFields(hit: CachedAnswer): Pick<
  ConversationRecord,
  'status' | 'answer' | 'sources' | 'articles' | 'handoffOffered' | 'answeredBy' | 'floorHit' | 'nearestUrl' | 'nearestTitle' | 'maxSimilarity' | 'costUsd' | 'cached'
> {
  return {
    status: hit.status,
    answer: hit.answer,
    sources: hit.sources,
    articles: hit.articles,
    handoffOffered: hit.handoffOffered,
    answeredBy: hit.answeredBy,
    floorHit: hit.floorHit,
    nearestUrl: hit.nearestUrl,
    nearestTitle: hit.nearestTitle,
    maxSimilarity: hit.maxSimilarity,
    costUsd: 0,
    cached: true,
  };
}
