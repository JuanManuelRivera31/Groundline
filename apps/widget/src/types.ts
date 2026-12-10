/**
 * The /v1/ask and /v1/handoff contract as the widget reads it (ADR-0012).
 * test/contract.test.ts checks that the API's own AskResponse type fits it.
 */

export const API_STATUSES = ['answered', 'insufficient', 'handoff', 'declined', 'unavailable', 'articles_only', 'region_blocked'] as const;
export type ApiStatus = (typeof API_STATUSES)[number];

export interface Source {
  readonly n: number;
  readonly title: string;
  readonly url: string;
  readonly quotes: readonly string[];
}

export interface Article {
  readonly title: string;
  readonly url: string;
}

export interface AskResponseBody {
  readonly conversation_id: string;
  readonly status: ApiStatus;
  readonly answer: string;
  readonly sources: readonly Source[];
  readonly articles: readonly Article[];
  readonly handoff_offered: boolean;
  readonly lang: string;
  /** Served from the API's answer cache (ADR-0017); false when the API does not say. */
  readonly cached: boolean;
  /** When the cached answer was produced (ISO 8601); null unless cached with a valid date. */
  readonly cached_at: string | null;
}

/** Why a request produced no usable answer; every one of these is shown as "unavailable". */
export type FailureReason = 'timeout' | 'network' | 'server' | 'not_json' | 'bad_shape' | 'forbidden';

export type AskOutcome =
  | { readonly kind: 'response'; readonly body: AskResponseBody }
  | { readonly kind: 'failure'; readonly reason: FailureReason; readonly httpStatus: number | null }
  | { readonly kind: 'limited'; readonly message: string; readonly retryAfterSec: number | null }
  | { readonly kind: 'rejected'; readonly message: string };

export type HandoffOutcome = { readonly ok: true; readonly message: string; readonly notified: boolean } | { readonly ok: false };

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
