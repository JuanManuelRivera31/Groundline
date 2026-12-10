import type { AskResponseBody } from '../src/types.ts';

export const CONVERSATION_ID = '0f8a3c1e-5b7d-4c2a-9e1f-1234567890ab';

const base = { conversation_id: CONVERSATION_ID, sources: [], articles: [], handoff_offered: false, lang: 'en', cached: false, cached_at: null };

/** One realistic /v1/ask body per API status (shapes as in ADR-0012; texts as the engine writes them). */
export const BODIES: Record<AskResponseBody['status'], AskResponseBody> = {
  answered: {
    ...base,
    status: 'answered',
    answer:
      'Set the `autoCapturePageviews` option to `false` [1].\n\n```javascript\nplausible.init({\n  autoCapturePageviews: false\n})\n```\n\nThen trigger the event yourself [2]:\n\n1. Call `plausible(\'pageview\')`.\n2. Check the dashboard.',
    sources: [
      {
        n: 1,
        title: 'Update your Plausible script',
        url: 'https://plausible.io/docs/script-update-guide#7-updated-tracking-pageviews-manually',
        quotes: ['you will need to set `autoCapturePageviews` option to `false`:'],
      },
      { n: 2, title: 'Custom locations', url: 'https://plausible.io/docs/custom-locations', quotes: ['To trigger your pageview event, call the following javascript function:'] },
    ],
  },
  insufficient: {
    ...base,
    status: 'insufficient',
    answer: "I couldn't find this in the documentation, so I'd rather not guess. Would you like me to connect you with a person from the support team?",
    handoff_offered: true,
  },
  handoff: {
    ...base,
    status: 'handoff',
    answer: 'A person from our support team needs to handle deleting your account; I can connect you.',
    handoff_offered: true,
  },
  declined: {
    ...base,
    status: 'declined',
    answer: "I can't compare our product with other tools, but I'm happy to explain how our features work.",
  },
  unavailable: {
    ...base,
    status: 'unavailable',
    answer: "I can't generate an answer right now. These articles may help:\n- Excluding your own visits: https://plausible.io/docs/excluding",
    articles: [{ title: 'Excluding your own visits', url: 'https://plausible.io/docs/excluding' }],
    handoff_offered: true,
  },
  articles_only: {
    ...base,
    status: 'articles_only',
    answer:
      'The demo has reached its daily limit of AI answers, so I can only point you to the documentation today. These articles may help:\n- Goal conversions: https://plausible.io/docs/goal-conversions',
    articles: [{ title: 'Goal conversions', url: 'https://plausible.io/docs/goal-conversions' }],
    handoff_offered: true,
  },
  region_blocked: {
    ...base,
    status: 'region_blocked',
    answer:
      "Sorry, this demo isn't available in your region (European Economic Area, Switzerland or the United Kingdom). A production deployment for your company can serve these regions.",
  },
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/** Cloudflare's error page when a Worker exceeds its CPU limit (shortened). */
export const CF_1102_HTML =
  '<!DOCTYPE html><html><head><title>Worker exceeded resource limits | example.workers.dev | Cloudflare</title></head><body><h1>Error 1102</h1><p>Worker exceeded resource limits</p></body></html>';

export interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

/** A fetch fake that records calls and answers from a queue of responders. */
export function fakeFetch(...responders: ((call: Call) => Response | Promise<Response>)[]) {
  const calls: Call[] = [];
  const fn = (url: string, init: RequestInit): Promise<Response> => {
    const call = { url, init };
    calls.push(call);
    const next = responders.shift();
    if (!next) return Promise.reject(new Error('unexpected fetch'));
    return Promise.resolve(next(call));
  };
  return { fn, calls };
}
