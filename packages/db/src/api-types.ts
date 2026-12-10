/**
 * Data contract of the demo API (ADR-0012): conversations, hand-off cases,
 * per-IP rate limiting (hashed, never the IP) and the read-only admin views.
 * Implemented by the Postgres adapters next to `Db`.
 */

export interface ConversationSource {
  /** Marker number as shown in the answer ([1], [2]…). */
  readonly n: number;
  readonly title: string;
  readonly url: string;
  readonly quotes: readonly string[];
}

export interface ArticleRef {
  readonly title: string;
  readonly url: string;
}

export interface ConversationRecord {
  readonly id: string;
  readonly createdAt: Date;
  /** PII-redacted question; null when the request was region-blocked. */
  readonly questionRedacted: string | null;
  readonly lang: 'en' | 'es';
  readonly status: string;
  readonly answer: string;
  readonly sources: readonly ConversationSource[];
  readonly articles: readonly ArticleRef[];
  readonly handoffOffered: boolean;
  readonly answeredBy: string | null;
  readonly floorHit: boolean;
  readonly hedged: boolean;
  readonly nearestUrl: string | null;
  readonly nearestTitle: string | null;
  readonly maxSimilarity: number | null;
  readonly latencyMs: number;
  readonly generationRequests: number;
  readonly promptTokens: number;
  readonly outputTokens: number;
  readonly thoughtsTokens: number;
  readonly costUsd: number | null;
  /** ISO 3166-1 alpha-2 code only. */
  readonly country: string | null;
  readonly error: string | null;
  /** Served from answer_cache, with no Gemini call (ADR-0017). */
  readonly cached: boolean;
}

/** The engine outcomes that may be cached (ADR-0017); the table's CHECK refuses any other. */
export type CacheableStatus = 'answered' | 'insufficient' | 'handoff' | 'declined';

/** One answer_cache entry as written; the corpus version is resolved by the store from `sources`. */
export interface CachedAnswerInput {
  /** SHA-256 hex of [engine fingerprint, normalized redacted question]. */
  readonly questionKey: string;
  readonly questionNorm: string;
  /** Readable engine fingerprint (prompt, embedding model, floor, retrieval, chain). */
  readonly engine: string;
  readonly createdAt: Date;
  readonly originConversationId: string;
  readonly status: CacheableStatus;
  readonly answer: string;
  readonly sources: readonly ConversationSource[];
  readonly articles: readonly ArticleRef[];
  readonly handoffOffered: boolean;
  readonly answeredBy: string | null;
  readonly floorHit: boolean;
  readonly nearestUrl: string | null;
  readonly nearestTitle: string | null;
  readonly maxSimilarity: number | null;
}

export interface CachedAnswer extends CachedAnswerInput {
  /** "key@pinned_commit" of every source when the entry was written. */
  readonly corpusVersion: string;
}

/**
 * When a write meets an entry with the same key and corpus version:
 * `if-expired` replaces it only when it was created at or before `freshSince`;
 * `replace` always replaces it (the admin refresh).
 */
export type CacheWriteMode = { readonly mode: 'if-expired'; readonly freshSince: Date } | { readonly mode: 'replace' };

export interface HandoffInput {
  readonly id: string;
  readonly conversationId: string;
  readonly createdAt: Date;
  readonly noteRedacted: string | null;
  readonly deliveryStatus: string;
}

export interface HandoffRecord extends HandoffInput {
  readonly deliveredAt: Date | null;
}

export interface HandoffWithConversation extends HandoffRecord {
  readonly questionRedacted: string | null;
  readonly status: string;
  readonly answer: string;
}

export interface RateLimitRequest {
  readonly ipHash: string;
  readonly now: Date;
  readonly perMinute: number;
  readonly perDay: number;
  /** Start of the counting day (UTC midnight). */
  readonly dayStart: Date;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  /** Counts before this request. */
  readonly minuteCount: number;
  readonly dayCount: number;
  /** Oldest event inside the last minute (for Retry-After), if any. */
  readonly oldestInMinute: Date | null;
}

export interface GapRow {
  readonly questionRedacted: string;
  readonly nearestUrl: string | null;
  readonly nearestTitle: string | null;
  readonly maxSimilarity: number | null;
  readonly createdAt: Date;
}

export interface DailyConversationStats {
  /** UTC day, YYYY-MM-DD. */
  readonly day: string;
  readonly total: number;
  readonly byStatus: Readonly<Record<string, number>>;
  /** Conversations that needed the model: not floor hits, region blocks or articles-only. */
  readonly modelEligible: number;
  readonly unavailable: number;
  readonly latencyP50Ms: number | null;
  readonly latencyP95Ms: number | null;
  readonly promptTokens: number;
  readonly outputTokens: number;
  readonly thoughtsTokens: number;
  readonly costUsd: number;
  /** Conversations served from the answer cache (not model-eligible, not in the engine latency). */
  readonly cached: number;
  readonly cachedLatencyP50Ms: number | null;
  readonly cachedLatencyP95Ms: number | null;
}

export interface DailyApiUsage {
  readonly day: string;
  readonly model: string;
  readonly calls: number;
  readonly requests: number;
  /** Calls whose HTTP status was not 200 (including aborted or cancelled calls, status 0). */
  readonly failed: number;
  readonly promptTokens: number;
  readonly outputTokens: number;
}

export interface PurgeResult {
  readonly conversations: number;
  readonly handoffs: number;
  readonly rateLimitEvents: number;
  readonly answerCache: number;
}

export interface PurgeCutoffs {
  readonly conversationsBefore: Date;
  readonly rateLimitBefore: Date;
  /** answer_cache rows created at or before this instant are deleted (expired). */
  readonly answerCacheBefore: Date;
}

export interface ConversationQuery {
  readonly status?: string | undefined;
  readonly before?: Date | undefined;
  readonly limit: number;
}

export interface ApiStore {
  /** Cheap connectivity check for /v1/health. */
  ping(): Promise<void>;
  /**
   * Counts the hash's events in the minute before `now` and since `dayStart`,
   * and records this request only if both counts are under their limits.
   */
  consumeRateLimit(request: RateLimitRequest): Promise<RateLimitDecision>;

  insertConversation(conversation: ConversationRecord): Promise<void>;
  getConversation(id: string): Promise<ConversationRecord | null>;
  listConversations(query: ConversationQuery): Promise<ConversationRecord[]>;

  /** One case per conversation: returns the existing case when there already is one. */
  insertHandoff(handoff: HandoffInput): Promise<{ readonly created: boolean; readonly handoff: HandoffRecord }>;
  updateHandoffDelivery(id: string, deliveryStatus: string, deliveredAt: Date | null): Promise<void>;
  listHandoffs(query: { readonly before?: Date | undefined; readonly limit: number }): Promise<HandoffWithConversation[]>;

  /** Insufficient-status questions since `since`, newest first. */
  gapRows(query: { readonly since: Date; readonly limit: number }): Promise<GapRow[]>;
  dailyStats(since: Date): Promise<{ readonly conversations: DailyConversationStats[]; readonly apiUsage: DailyApiUsage[] }>;

  /**
   * Answer-cache entries for the current corpus version created after `freshSince`, by question key.
   * The corpus version is resolved from `sources` inside the query (ADR-0017).
   */
  getCachedAnswers(keys: readonly string[], freshSince: Date): Promise<Map<string, CachedAnswer>>;
  /** Writes an entry for the current corpus version; returns whether a row was written. */
  putCachedAnswer(entry: CachedAnswerInput, write: CacheWriteMode): Promise<boolean>;

  /**
   * Deletes conversations (and their hand-off cases) created before `conversationsBefore`,
   * rate-limit events before `rateLimitBefore`, and expired answer-cache entries.
   */
  purgeExpired(cutoffs: PurgeCutoffs): Promise<PurgeResult>;
}
