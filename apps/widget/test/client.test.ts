import { describe, expect, it } from 'vitest';
import { askApi, parseAskResponse, requestHandoff } from '../src/client.ts';
import { BODIES, CF_1102_HTML, CONVERSATION_ID, fakeFetch, json } from './fixtures.ts';

const API = 'https://demo.example.workers.dev/';

describe('askApi', () => {
  it('posts only the question, without credentials, and returns a parsed body', async () => {
    const f = fakeFetch(() => json(BODIES.answered));
    const out = await askApi(f.fn, API, 'How do I track pageviews manually?');
    expect(out).toEqual({ kind: 'response', body: BODIES.answered });
    expect(f.calls[0]?.url).toBe('https://demo.example.workers.dev/v1/ask');
    expect(f.calls[0]?.init.method).toBe('POST');
    expect(f.calls[0]?.init.credentials).toBe('omit');
    expect(JSON.parse(f.calls[0]?.init.body as string)).toEqual({ question: 'How do I track pageviews manually?' });
  });

  it.each(Object.keys(BODIES))('accepts the %s status', async (status) => {
    const body = BODIES[status as keyof typeof BODIES];
    const out = await askApi(fakeFetch(() => json(body)).fn, API, 'q');
    expect(out.kind).toBe('response');
  });

  it("treats Cloudflare's 1102 HTML page (HTTP 503) as unavailable", async () => {
    const out = await askApi(fakeFetch(() => new Response(CF_1102_HTML, { status: 503, headers: { 'content-type': 'text/html' } })).fn, API, 'q');
    expect(out).toEqual({ kind: 'failure', reason: 'server', httpStatus: 503 });
  });

  it('treats a 200 that is not JSON as unavailable', async () => {
    const out = await askApi(fakeFetch(() => new Response(CF_1102_HTML, { status: 200, headers: { 'content-type': 'text/html' } })).fn, API, 'q');
    expect(out).toEqual({ kind: 'failure', reason: 'not_json', httpStatus: 200 });
  });

  it('treats JSON labelled as JSON but malformed as unavailable', async () => {
    const out = await askApi(fakeFetch(() => new Response('{"status": "answ', { status: 200, headers: { 'content-type': 'application/json' } })).fn, API, 'q');
    expect(out).toEqual({ kind: 'failure', reason: 'not_json', httpStatus: 200 });
  });

  it('treats JSON of another shape (an unknown status, a proxy error) as unavailable', async () => {
    const f = fakeFetch(
      () => json({ ...BODIES.answered, status: 'thinking' }),
      () => json({ error: 'upstream' }),
    );
    expect(await askApi(f.fn, API, 'q')).toEqual({ kind: 'failure', reason: 'bad_shape', httpStatus: 200 });
    expect(await askApi(f.fn, API, 'q')).toEqual({ kind: 'failure', reason: 'bad_shape', httpStatus: 200 });
  });

  it('treats a 500 JSON error and a 403 origin refusal as unavailable', async () => {
    const f = fakeFetch(
      () => json({ error: { code: 'internal', message: 'Something went wrong.' } }, 500),
      () => json({ error: { code: 'origin_not_allowed', message: 'This origin is not allowed.' } }, 403),
    );
    expect(await askApi(f.fn, API, 'q')).toEqual({ kind: 'failure', reason: 'server', httpStatus: 500 });
    expect(await askApi(f.fn, API, 'q')).toEqual({ kind: 'failure', reason: 'forbidden', httpStatus: 403 });
  });

  it('maps a network error to unavailable', async () => {
    const out = await askApi(() => Promise.reject(new TypeError('Failed to fetch')), API, 'q');
    expect(out).toEqual({ kind: 'failure', reason: 'network', httpStatus: null });
  });

  it('aborts after the timeout and reports it', async () => {
    const hanging = (_url: string, init: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const out = await askApi(hanging, API, 'q', 20);
    expect(out).toEqual({ kind: 'failure', reason: 'timeout', httpStatus: null });
  });

  it('passes the API message and Retry-After through on 429', async () => {
    const f = fakeFetch(() => json({ error: { code: 'rate_limited', message: "You're asking a bit fast.", retry_after_sec: 42 } }, 429, { 'retry-after': '42' }));
    expect(await askApi(f.fn, API, 'q')).toEqual({ kind: 'limited', message: "You're asking a bit fast.", retryAfterSec: 42 });
  });

  it('shows the API message for a 400 such as question_too_long', async () => {
    const f = fakeFetch(() => json({ error: { code: 'question_too_long', message: 'Your question is too long.' } }, 400));
    expect(await askApi(f.fn, API, 'q')).toEqual({ kind: 'rejected', message: 'Your question is too long.' });
  });
});

describe('parseAskResponse', () => {
  it('drops links that are not http(s)', () => {
    const body = parseAskResponse({
      ...BODIES.answered,
      sources: [{ n: 1, title: 'x', url: 'javascript:alert(1)', quotes: [] }],
      articles: [{ title: 'y', url: 'data:text/html,hi' }],
    });
    expect(body?.sources).toEqual([]);
    expect(body?.articles).toEqual([]);
  });

  it('reads cached and cached_at; older bodies without them are not cached', () => {
    const { cached: _c, cached_at: _a, ...older } = BODIES.answered;
    expect(parseAskResponse(older)).toMatchObject({ cached: false, cached_at: null });
    expect(parseAskResponse({ ...BODIES.answered, cached: true, cached_at: '2026-12-10T15:04:05.000Z' })).toMatchObject({ cached: true, cached_at: '2026-12-10T15:04:05.000Z' });
  });

  it('keeps a cached date only when cached is true and the date is valid', () => {
    expect(parseAskResponse({ ...BODIES.answered, cached: true, cached_at: 'yesterday-ish' })).toMatchObject({ cached: true, cached_at: null });
    expect(parseAskResponse({ ...BODIES.answered, cached: true, cached_at: 42 })).toMatchObject({ cached: true, cached_at: null });
    expect(parseAskResponse({ ...BODIES.answered, cached: 'true', cached_at: '2026-12-10T15:04:05.000Z' })).toMatchObject({ cached: false, cached_at: null });
  });
});

describe('requestHandoff', () => {
  it('posts the conversation id and reads the message (201 created, 200 already recorded)', async () => {
    const reply = { handoff_id: 'h', conversation_id: CONVERSATION_ID, notified: false, message: 'Recorded.' };
    const f = fakeFetch(
      () => json(reply, 201),
      () => json(reply, 200),
    );
    expect(await requestHandoff(f.fn, API, CONVERSATION_ID)).toEqual({ ok: true, message: 'Recorded.', notified: false });
    expect(await requestHandoff(f.fn, API, CONVERSATION_ID)).toEqual({ ok: true, message: 'Recorded.', notified: false });
    expect(f.calls[0]?.url).toBe('https://demo.example.workers.dev/v1/handoff');
    expect(JSON.parse(f.calls[0]?.init.body as string)).toEqual({ conversation_id: CONVERSATION_ID });
  });

  it('fails softly on 404, 5xx and network errors', async () => {
    const f = fakeFetch(
      () => json({ error: { code: 'not_found', message: 'Conversation not found.' } }, 404),
      () => new Response(CF_1102_HTML, { status: 503, headers: { 'content-type': 'text/html' } }),
    );
    expect(await requestHandoff(f.fn, API, CONVERSATION_ID)).toEqual({ ok: false });
    expect(await requestHandoff(f.fn, API, CONVERSATION_ID)).toEqual({ ok: false });
    expect(await requestHandoff(() => Promise.reject(new TypeError('offline')), API, CONVERSATION_ID)).toEqual({ ok: false });
  });
});
