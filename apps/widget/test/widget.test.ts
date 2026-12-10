// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mount } from '../src/index.ts';
import { SYSTEM_FONT, SYSTEM_MONO, WIDGET_CSS } from '../src/styles.ts';
import { DARK_PALETTE, PALETTE } from '../src/tokens.ts';
import { CACHED_LABEL, cachedDate, CLIENT_FAILURE_TEXT, DEMO_HANDOFF_NOTE, DISCLAIMER, EXAMPLE_LABEL, HANDOFF_FAILED, LABELS, NOTHING_RECORDED } from '../src/view.ts';
import { defineGroundlineChat, GroundlineChat, MAX_QUESTION_CHARS, TAG } from '../src/widget.ts';
import { BODIES, CF_1102_HTML, CONVERSATION_ID, fakeFetch, json, type Call } from './fixtures.ts';

type Responder = (call: Call) => Response | Promise<Response>;

beforeAll(() => {
  defineGroundlineChat();
});

afterEach(() => {
  document.body.replaceChildren();
});

function chat(attrs: Record<string, string> = {}, ...responders: Responder[]) {
  const el = document.createElement(TAG);
  if (!(el instanceof GroundlineChat)) throw new Error('not upgraded');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.setAttribute('data-api', 'https://api.test');
  const f = fakeFetch(...responders);
  el.fetcher = f.fn;
  document.body.appendChild(el);
  const root = el.shadowRoot;
  if (!root) throw new Error('no shadow root');
  return { el, root, calls: f.calls };
}

function lastTurn(root: ShadowRoot): HTMLElement {
  const turns = root.querySelectorAll<HTMLElement>('article.turn');
  const turn = turns[turns.length - 1];
  if (!turn) throw new Error('no turn');
  return turn;
}

function humanButton(turn: HTMLElement): HTMLButtonElement | null {
  return turn.querySelector<HTMLButtonElement>('.human button');
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

describe('<groundline-chat> states', () => {
  it('answered: answer with [n] links, a source list and quotes on hover or focus', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.answered));
    await el.ask('How do I track pageviews manually?');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('answered');
    expect(turn.querySelector('.label')).toBeNull();
    const cites = [...turn.querySelectorAll<HTMLAnchorElement>('.body a.cite')];
    expect(cites.map((a) => a.textContent)).toEqual(['[1]', '[2]']);
    expect(cites[0]?.getAttribute('href')).toBe(BODIES.answered.sources[0]?.url);
    const items = turn.querySelectorAll('.refs li');
    expect(items).toHaveLength(2);
    const link = items[0]?.querySelector('a');
    const tipId = link?.getAttribute('aria-describedby') ?? '';
    const tip = root.getElementById(tipId);
    expect(tip?.getAttribute('role')).toBe('tooltip');
    expect(tip?.textContent).toContain('autoCapturePageviews');
    // Markdown in the verbatim quote is rendered, not shown as markers.
    expect(tip?.querySelector('code')?.textContent).toBe('autoCapturePageviews');
    expect(tip?.textContent).not.toContain('`');
    expect(humanButton(turn)).toBeNull();
  });

  it('insufficient: an honest "I don\'t know" and a Talk to a human button', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.insufficient));
    await el.ask('Can Plausible send SMS alerts?');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('idk');
    expect(turn.querySelector('.label')?.textContent).toBe(LABELS.idk);
    expect(turn.querySelector('.body')?.textContent).toContain("I couldn't find this in the documentation");
    expect(humanButton(turn)?.textContent).toBe('Talk to a human');
  });

  it('handoff: explanation and button', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.handoff));
    await el.ask('Please delete my account');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('handoff');
    expect(turn.querySelector('.label')?.textContent).toBe(LABELS.handoff);
    expect(humanButton(turn)).not.toBeNull();
  });

  it('declined: a polite refusal without a button', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.declined));
    await el.ask('Is it better than Acme Analytics?');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('declined');
    expect(turn.querySelector('.label')?.textContent).toBe(LABELS.declined);
    expect(humanButton(turn)).toBeNull();
  });

  it.each(['unavailable', 'articles_only'] as const)('%s: "Our assistant is busy", the articles and the button', async (status) => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES[status]));
    await el.ask('How do goals work?');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('busy');
    expect(turn.querySelector('.label')?.textContent).toBe(LABELS.busy);
    // The article lines are listed once, below the text, not repeated inside it.
    expect(turn.querySelector('.body')?.textContent).not.toContain('https://');
    expect(turn.querySelectorAll('.refs li a')).toHaveLength(1);
    expect(humanButton(turn)).not.toBeNull();
  });

  it('region_blocked: the fixed message and no button', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.region_blocked));
    await el.ask('hello');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('blocked');
    expect(turn.querySelector('.body')?.textContent).toContain("isn't available in your region");
    expect(humanButton(turn)).toBeNull();
  });

  it.each([
    ['the 1102 page', () => new Response(CF_1102_HTML, { status: 503, headers: { 'content-type': 'text/html' } })],
    ['a 500', () => json({ error: { code: 'internal', message: 'x' } }, 500)],
    ['a 200 that is not JSON', () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })],
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
  ] as const)('%s is shown as unavailable with the human button', async (_name, responder) => {
    const { el, root } = chat({ inline: '' }, responder);
    await el.ask('q');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('busy');
    expect(turn.querySelector('.body')?.textContent).toBe(CLIENT_FAILURE_TEXT);
    expect(humanButton(turn)).not.toBeNull();
  });

  it('429: the API message and when to retry, without a button', async () => {
    const { el, root } = chat({ inline: '' }, () => json({ error: { code: 'rate_limited', message: "You're asking a bit fast." } }, 429, { 'retry-after': '30' }));
    await el.ask('q');
    const turn = lastTurn(root);
    expect(turn.dataset.tone).toBe('limited');
    expect(turn.querySelector('.body')?.textContent).toBe("You're asking a bit fast. You can ask again in about 30 s.");
    expect(humanButton(turn)).toBeNull();
  });
});

describe('Talk to a human', () => {
  it('records the case and shows the demo confirmation (data-demo)', async () => {
    const { el, root, calls } = chat({ inline: '', 'data-demo': '' }, () => json(BODIES.insufficient), () =>
      json({ handoff_id: 'h', conversation_id: CONVERSATION_ID, notified: false, message: 'Thanks.' }, 201),
    );
    await el.ask('q');
    const turn = lastTurn(root);
    const button = humanButton(turn);
    button?.click();
    await settle();
    expect(calls[1]?.url).toBe('https://api.test/v1/handoff');
    expect(JSON.parse(calls[1]?.init.body as string)).toEqual({ conversation_id: CONVERSATION_ID });
    expect(turn.querySelector('.human [role="status"]')?.textContent).toBe(DEMO_HANDOFF_NOTE);
    expect(button?.disabled).toBe(true);
    expect(button?.textContent).toBe('Request sent');
  });

  it("shows the API's message outside demo mode", async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.handoff), () =>
      json({ handoff_id: 'h', conversation_id: CONVERSATION_ID, notified: true, message: 'Your request was passed to the support team.' }, 201),
    );
    await el.ask('q');
    const turn = lastTurn(root);
    humanButton(turn)?.click();
    await settle();
    expect(turn.querySelector('.human [role="status"]')?.textContent).toBe('Your request was passed to the support team.');
  });

  it('without a conversation (the API failed) it records nothing and says so, with the support link', async () => {
    const { el, root, calls } = chat({ inline: '', 'data-demo': '', 'data-support-url': 'https://example.com/contact' }, () =>
      new Response(CF_1102_HTML, { status: 503, headers: { 'content-type': 'text/html' } }),
    );
    await el.ask('q');
    const turn = lastTurn(root);
    humanButton(turn)?.click();
    await settle();
    expect(calls).toHaveLength(1);
    const status = turn.querySelector('.human [role="status"]');
    expect(status?.textContent).toContain(DEMO_HANDOFF_NOTE);
    expect(status?.textContent).toContain(NOTHING_RECORDED);
    expect(status?.querySelector('a')?.getAttribute('href')).toBe('https://example.com/contact');
  });

  it('lets the visitor retry when recording fails', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.insufficient), () => Promise.reject(new TypeError('offline')));
    await el.ask('q');
    const turn = lastTurn(root);
    const button = humanButton(turn);
    button?.click();
    await settle();
    expect(turn.querySelector('.human [role="status"]')?.textContent).toBe(HANDOFF_FAILED);
    expect(button?.disabled).toBe(false);
  });
});

describe('structure, keyboard and privacy', () => {
  it('floating: the launcher toggles a dialog, Escape closes it and returns focus', () => {
    const { el, root } = chat();
    const launcher = root.querySelector<HTMLButtonElement>('.launcher');
    const panel = root.querySelector<HTMLElement>('.panel');
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.hidden).toBe(true);
    expect(launcher?.getAttribute('aria-controls')).toBe(panel?.id);
    launcher?.click();
    expect(panel?.hidden).toBe(false);
    expect(launcher?.getAttribute('aria-expanded')).toBe('true');
    panel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel?.hidden).toBe(true);
    expect(launcher?.getAttribute('aria-expanded')).toBe('false');
    expect(root.activeElement).toBe(launcher);
    expect(el.isOpen).toBe(false);
  });

  it('inline: an always-open region without a launcher, a labelled field, a live log and the disclaimer', () => {
    const { root } = chat({ inline: '' });
    expect(root.querySelector('.launcher')).toBeNull();
    const panel = root.querySelector('.panel');
    expect(panel?.getAttribute('role')).toBe('region');
    const input = root.querySelector('textarea');
    expect(root.querySelector(`label[for="${input?.id ?? ''}"]`)?.textContent).toBe('Your question');
    const log = root.querySelector('[role="log"]');
    expect(log?.getAttribute('aria-live')).toBe('polite');
    expect(root.querySelector('.notice')?.textContent).toBe(DISCLAIMER);
  });

  it('marks the log busy while waiting', async () => {
    let release: (r: Response) => void = () => undefined;
    const { el, root } = chat({ inline: '' }, () => new Promise<Response>((r) => (release = r)));
    const pending = el.ask('q');
    await settle();
    expect(root.querySelector('[role="log"]')?.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('.turn.loading')).not.toBeNull();
    release(json(BODIES.answered));
    await pending;
    expect(root.querySelector('[role="log"]')?.getAttribute('aria-busy')).toBe('false');
  });

  it(`refuses questions over ${MAX_QUESTION_CHARS} characters without calling the API`, async () => {
    const { el, calls } = chat({ inline: '' });
    await el.ask('x'.repeat(MAX_QUESTION_CHARS + 1));
    expect(calls).toHaveLength(0);
  });

  it('sends each question on its own and keeps history out of storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { el, calls } = chat({ inline: '' }, () => json(BODIES.answered), () => json(BODIES.declined));
    await el.ask('first');
    await el.ask('second');
    expect(calls.map((c) => JSON.parse(c.init.body as string) as unknown)).toEqual([{ question: 'first' }, { question: 'second' }]);
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it('renders the visitor question as text', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.declined));
    await el.ask('<img src=x onerror=alert(1)>');
    expect(root.querySelector('.q')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(root.querySelector('img')).toBeNull();
  });
});

describe('mount (the script tag)', () => {
  it('adds a floating chat with the API base from data-api and forwards the options', () => {
    const script = document.createElement('script');
    script.src = 'https://cdn.example.com/widget.js';
    script.dataset.api = 'https://groundline.example.workers.dev';
    script.setAttribute('data-title', 'Help');
    script.setAttribute('data-demo', '');
    const [el] = mount(document, script);
    expect(el?.getAttribute('data-api')).toBe('https://groundline.example.workers.dev');
    expect(el?.getAttribute('data-title')).toBe('Help');
    expect(el?.hasAttribute('data-demo')).toBe(true);
    expect(el?.hasAttribute('inline')).toBe(false);
  });

  it("defaults the API to the script's origin and upgrades an existing inline chat instead of adding one", () => {
    const existing = document.createElement(TAG);
    existing.setAttribute('inline', '');
    document.body.appendChild(existing);
    const script = document.createElement('script');
    script.src = 'https://groundline.example.workers.dev/widget.js';
    const mounted = mount(document, script);
    expect(mounted).toEqual([existing]);
    expect(document.querySelectorAll(TAG)).toHaveLength(1);
    expect(existing.getAttribute('data-api')).toBe('https://groundline.example.workers.dev');
  });
});

describe('showExample (a recorded exchange shown until the first question)', () => {
  const QUESTION = 'How do I track pageviews manually?';

  it('shows the labelled question and answer with its citation and source, without calling the API or offering a person', () => {
    const { el, root, calls } = chat({ inline: '', 'data-demo': '' });
    expect(el.showExample(QUESTION, { ...BODIES.answered, handoff_offered: true })).toBe(true);
    const box = root.querySelector('.example');
    expect(box?.querySelector('.example-label')?.textContent).toBe(EXAMPLE_LABEL);
    expect(box?.querySelector('.q')?.textContent).toBe(QUESTION);
    const turn = box?.querySelector<HTMLElement>('article.turn');
    expect(turn?.getAttribute('aria-label')).toBe('Example answer');
    expect(turn?.querySelector('a.cite')?.getAttribute('href')).toBe(BODIES.answered.sources[0]?.url);
    expect(turn?.querySelectorAll('.refs li')).toHaveLength(2);
    expect(turn ? humanButton(turn) : null).toBeNull();
    expect(root.querySelector('.empty')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('is inserted without a live announcement, then the log is polite again', async () => {
    const { el, root } = chat({ inline: '' });
    el.showExample(QUESTION, BODIES.answered);
    const log = root.querySelector('[role=log]');
    expect(log?.getAttribute('aria-live')).toBe('off');
    await settle();
    expect(log?.getAttribute('aria-live')).toBe('polite');
  });

  it('disappears with the first real question, which is numbered as the first answer', async () => {
    const { el, root, calls } = chat({ inline: '' }, () => json(BODIES.declined));
    el.showExample(QUESTION, BODIES.answered);
    await el.ask('Is Plausible better than the others?');
    expect(root.querySelector('.example')).toBeNull();
    expect(root.querySelectorAll('article.turn')).toHaveLength(1);
    expect(lastTurn(root).getAttribute('aria-label')).toBe('Answer 1');
    expect(calls).toHaveLength(1);
  });

  it('is ignored once the visitor has asked something', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.declined));
    await el.ask('first');
    expect(el.showExample(QUESTION, BODIES.answered)).toBe(false);
    expect(root.querySelector('.example')).toBeNull();
  });
});

describe('cached answers (ADR-0017)', () => {
  // Noon UTC, so the calendar date is the same in every time zone from UTC-11 to UTC+11.
  const AT = '2026-12-10T12:00:00.000Z';

  it('labels a cached answer with its date, below the sources and above the hand-off button', async () => {
    const { el, root } = chat({ inline: '' }, () => json({ ...BODIES.answered, handoff_offered: true, cached: true, cached_at: AT }));
    await el.ask('How do I track pageviews manually?');
    const turn = lastTurn(root);
    const note = turn.querySelector('.cached');
    expect(note?.textContent).toBe(`${CACHED_LABEL} ${cachedDate(AT)}`);
    expect(cachedDate(AT)).toBe('Dec 10, 2026');
    expect(note?.querySelector('time')?.getAttribute('datetime')).toBe(AT);
    const order = [...turn.children].map((c) => c.className.split(' ')[0]);
    expect(order.indexOf('cached')).toBeGreaterThan(order.indexOf('refs'));
    expect(order.indexOf('cached')).toBeLessThan(order.indexOf('human'));
  });

  it.each(['insufficient', 'handoff', 'declined'] as const)('labels a cached %s answer too', async (status) => {
    const { el, root } = chat({ inline: '' }, () => json({ ...BODIES[status], cached: true, cached_at: AT }));
    await el.ask('q');
    expect(lastTurn(root).querySelector('.cached')?.textContent).toBe(`${CACHED_LABEL} Dec 10, 2026`);
  });

  it('shows no label on a fresh answer, on a cached flag without a valid date, or on statuses that are never cached', async () => {
    const { el, root } = chat(
      { inline: '' },
      () => json(BODIES.answered),
      () => json({ ...BODIES.answered, cached: true, cached_at: 'not a date' }),
      () => json({ ...BODIES.unavailable, cached: true, cached_at: AT }),
    );
    for (const q of ['a', 'b', 'c']) await el.ask(q);
    expect(root.querySelectorAll('.cached')).toHaveLength(0);
  });

  it('never labels the recorded example', () => {
    const { el, root } = chat({ inline: '' });
    el.showExample('q', { ...BODIES.answered, cached: true, cached_at: AT });
    expect(root.querySelector('.example article.turn')).not.toBeNull();
    expect(root.querySelector('.cached')).toBeNull();
  });
});

describe('busy is a temporary state: the amber status colour, not red', () => {
  it('uses the amber of "I don\'t know" in both palettes, also for "Please slow down" and the over-limit counter', () => {
    for (const palette of [PALETTE, DARK_PALETTE]) {
      expect(palette.busyInk).toBe(palette.idkInk);
      expect(palette.busyBg).toBe(palette.idkBg);
    }
    expect(WIDGET_CSS).toContain('.t-busy .label,.t-limited .label{color:var(--gl-busy-ink);background:var(--gl-busy-bg)}');
    expect(WIDGET_CSS).toContain('.meta .over{color:var(--gl-busy-ink)');
  });

  it('renders the busy label for a failure', async () => {
    const { el, root } = chat({ inline: '' }, () => json(BODIES.unavailable));
    await el.ask('q');
    const turn = lastTurn(root);
    expect(turn.classList.contains('t-busy')).toBe(true);
    expect(turn.querySelector('.label')?.textContent).toBe(LABELS.busy);
  });
});

describe('theme variables', () => {
  it('uses --gl-font and --gl-font-mono with system fallbacks, without declaring them on :host', () => {
    expect(WIDGET_CSS).toContain(`font:15px/1.5 var(--gl-font,${SYSTEM_FONT})`);
    expect(WIDGET_CSS).toContain(`var(--gl-font-mono,${SYSTEM_MONO})`);
    expect(WIDGET_CSS).not.toMatch(/--gl-font(-mono)?\s*:/);
  });

  it('switches to the dark palette with data-theme="dark"', () => {
    const dark = /:host\(\[data-theme="dark"\]\)\{([^}]*)\}/.exec(WIDGET_CSS)?.[1] ?? '';
    for (const [k, v] of Object.entries(DARK_PALETTE)) expect(dark).toContain(`--gl-${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:${v};`);
    expect(dark).toContain('color-scheme:dark');
  });

  it('draws the focus ring with the accent, so overriding --gl-accent moves it too', () => {
    expect(WIDGET_CSS).toContain(':focus-visible{outline:2px solid var(--gl-accent)');
    expect(WIDGET_CSS).not.toContain('--gl-focus');
  });
});
