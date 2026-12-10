import type { Article, AskOutcome, Source } from './types.ts';

/** Visual tone of one bot turn; one per API status, plus the client-side cases. */
export type Tone = 'answered' | 'idk' | 'handoff' | 'declined' | 'busy' | 'blocked' | 'limited' | 'rejected';

export interface TurnView {
  readonly tone: Tone;
  /** Short status line shown above the text; null for a normal answer. */
  readonly label: string | null;
  /** Answer text (safe Markdown subset) with [n] markers that match `sources`. */
  readonly text: string;
  readonly sources: readonly Source[];
  readonly articles: readonly Article[];
  readonly offerHuman: boolean;
  /** Needed to record a hand-off; null when the API never answered. */
  readonly conversationId: string | null;
}

export const LABELS = {
  idk: "I don't know",
  handoff: 'This needs a person',
  declined: "I can't help with that",
  busy: 'Our assistant is busy',
  blocked: 'Not available in your region',
  limited: 'Please slow down',
} as const;

export const CLIENT_FAILURE_TEXT = "We couldn't get an answer right now. Please try again in a moment, or talk to a person from the support team.";

/** Article lines ("- Title: https://…") are dropped from the text because the articles are listed below it. */
export function withoutArticleLines(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*-\s.+:\s+https?:\/\/\S+\s*$/.test(line))
    .join('\n')
    .trim();
}

/** Maps every possible outcome of a question to what the visitor sees. */
export function viewFor(outcome: AskOutcome): TurnView {
  if (outcome.kind === 'failure') {
    return { tone: 'busy', label: LABELS.busy, text: CLIENT_FAILURE_TEXT, sources: [], articles: [], offerHuman: true, conversationId: null };
  }
  if (outcome.kind === 'limited') {
    const wait = outcome.retryAfterSec !== null && outcome.retryAfterSec <= 120 ? ` You can ask again in about ${outcome.retryAfterSec} s.` : '';
    return { tone: 'limited', label: LABELS.limited, text: outcome.message + wait, sources: [], articles: [], offerHuman: false, conversationId: null };
  }
  if (outcome.kind === 'rejected') {
    return { tone: 'rejected', label: null, text: outcome.message, sources: [], articles: [], offerHuman: false, conversationId: null };
  }
  const b = outcome.body;
  const base = { text: b.answer, sources: b.sources, articles: b.articles, conversationId: b.conversation_id };
  switch (b.status) {
    case 'answered':
      return { ...base, tone: 'answered', label: null, offerHuman: b.handoff_offered };
    case 'insufficient':
      return { ...base, tone: 'idk', label: LABELS.idk, offerHuman: true };
    case 'handoff':
      return { ...base, tone: 'handoff', label: LABELS.handoff, offerHuman: true };
    case 'declined':
      return { ...base, tone: 'declined', label: LABELS.declined, offerHuman: b.handoff_offered };
    case 'unavailable':
    case 'articles_only':
      return { ...base, text: withoutArticleLines(b.answer), tone: 'busy', label: LABELS.busy, offerHuman: true };
    case 'region_blocked':
      return { ...base, tone: 'blocked', label: LABELS.blocked, sources: [], articles: [], offerHuman: false };
  }
}

export const DEMO_HANDOFF_NOTE = 'In this demo, requests are not sent to anyone. In a real deployment they go to your support team.';
export const NOTHING_RECORDED = 'Nothing was recorded, because the assistant could not be reached.';
export const HANDOFF_FAILED = "We couldn't record your request. Please try again in a moment.";
export const EXAMPLE_LABEL = 'Example — a real answer recorded from this demo';
export const DISCLAIMER ="AI answers can be wrong — check the cited source. Don't share personal information.";
