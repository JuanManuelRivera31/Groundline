import { describe, expect, it } from 'vitest';
import type { AskResponse } from '../../api/src/ask.ts';
import { parseAskResponse } from '../src/client.ts';
import type { AskResponseBody } from '../src/types.ts';

// Compile-time check: every body the API can produce fits what the widget reads.
const fits = (r: AskResponse): AskResponseBody => r;

describe('API contract', () => {
  it('parses a body built from the API type', () => {
    const response: AskResponse = {
      conversation_id: '0f8a3c1e-5b7d-4c2a-9e1f-1234567890ab',
      status: 'articles_only',
      answer: 'text',
      sources: [{ n: 1, title: 't', url: 'https://plausible.io/docs', quotes: ['q'] }],
      articles: [{ title: 'a', url: 'https://plausible.io/docs/a' }],
      handoff_offered: true,
      lang: 'es',
      cached: false,
      cached_at: null,
    };
    expect(parseAskResponse(JSON.parse(JSON.stringify(response)))).toEqual(fits(response));
  });

  it('parses a cached answer with its date (ADR-0017)', () => {
    const response: AskResponse = {
      conversation_id: '0f8a3c1e-5b7d-4c2a-9e1f-1234567890ab',
      status: 'answered',
      answer: 'Make the dashboard public in the Visibility settings [1].',
      sources: [{ n: 1, title: 'Visibility', url: 'https://plausible.io/docs/visibility', quotes: ['make your website stats public'] }],
      articles: [],
      handoff_offered: false,
      lang: 'en',
      cached: true,
      cached_at: '2026-12-10T15:04:05.000Z',
    };
    expect(parseAskResponse(JSON.parse(JSON.stringify(response)))).toEqual(fits(response));
  });
});
