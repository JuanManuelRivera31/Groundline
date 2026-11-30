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
    };
    expect(parseAskResponse(JSON.parse(JSON.stringify(response)))).toEqual(fits(response));
  });
});
