import { askApi, requestHandoff } from './client.ts';
import { externalLink, renderAnswer, renderInline, shortUrl, type CitationTarget } from './render.ts';
import { WIDGET_CSS } from './styles.ts';
import type { AskResponseBody, FetchLike } from './types.ts';
import { CACHED_LABEL, cachedDate, DEMO_HANDOFF_NOTE, DISCLAIMER, EXAMPLE_LABEL, HANDOFF_FAILED, NOTHING_RECORDED, viewFor, type TurnView } from './view.ts';

export const TAG = 'groundline-chat';
export const MAX_QUESTION_CHARS = 500;
const MAX_QUOTE_CHARS = 420;

let instances = 0;

function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…';
}

const ICON_PATH = 'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6A.5.5 0 0 1 5 19.2V16h0a1 1 0 0 1-1-1V5.5Z';

/**
 * <groundline-chat>: the support chat as a web component.
 * - floating (default): a launcher button and a dialog panel;
 * - inline: an always-open panel placed in the page (`<groundline-chat inline>`).
 * Attributes: data-api, data-title, data-demo, data-support-url.
 */
export class GroundlineChat extends HTMLElement {
  /** Injected in tests; defaults to the global fetch at call time. */
  fetcher: FetchLike = (input, init) => fetch(input, init);

  private readonly root: ShadowRoot;
  private readonly uid = `gl${++instances}`;
  private built = false;
  private busy = false;
  private turns = 0;
  private panel!: HTMLElement;
  private launcher: HTMLButtonElement | null = null;
  private log!: HTMLElement;
  private input!: HTMLTextAreaElement;
  private sendButton!: HTMLButtonElement;
  private counter!: HTMLElement;
  private empty: HTMLElement | null = null;
  private example: HTMLElement | null = null;
  private asked = false;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  get inline(): boolean {
    return this.hasAttribute('inline');
  }

  get apiBase(): string {
    return this.dataset.api ?? this.ownerDocument.location.origin;
  }

  get isOpen(): boolean {
    return this.inline || !this.panel.hidden;
  }

  connectedCallback(): void {
    if (this.built) return;
    this.built = true;
    this.adoptStyles();
    this.build();
  }

  private adoptStyles(): void {
    const root = this.root as ShadowRoot & { adoptedStyleSheets?: CSSStyleSheet[] };
    const Sheet = this.ownerDocument.defaultView?.CSSStyleSheet;
    if (Sheet && Array.isArray(root.adoptedStyleSheets) && 'replaceSync' in Sheet.prototype) {
      const sheet = new Sheet();
      sheet.replaceSync(WIDGET_CSS);
      root.adoptedStyleSheets = [sheet];
      return;
    }
    // Older engines only: a <style> element, which a strict style-src CSP would block.
    const style = this.ownerDocument.createElement('style');
    style.textContent = WIDGET_CSS;
    this.root.appendChild(style);
  }

  private build(): void {
    const doc = this.ownerDocument;
    const id = (s: string): string => `${this.uid}-${s}`;
    const title = this.dataset.title ?? 'Support assistant';

    if (!this.inline) {
      const launcher = el(doc, 'button', 'launcher');
      launcher.type = 'button';
      launcher.setAttribute('aria-expanded', 'false');
      launcher.setAttribute('aria-controls', id('panel'));
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', ICON_PATH);
      path.setAttribute('fill', 'currentColor');
      svg.appendChild(path);
      launcher.append(svg, doc.createTextNode('Ask a question'));
      launcher.addEventListener('click', () => {
        if (this.isOpen) this.close();
        else this.open();
      });
      this.launcher = launcher;
      this.root.appendChild(launcher);
    }

    const panel = el(doc, 'section', 'panel');
    panel.id = id('panel');
    panel.setAttribute('role', this.inline ? 'region' : 'dialog');
    panel.setAttribute('aria-labelledby', id('title'));
    panel.setAttribute('lang', 'en');
    if (!this.inline) panel.hidden = !this.hasAttribute('open');

    const head = el(doc, 'div', 'head');
    const titles = el(doc, 'div');
    const h2 = el(doc, 'h2', undefined, title);
    h2.id = id('title');
    titles.append(h2, el(doc, 'p', undefined, 'Answers only from the documentation, with sources.'));
    head.appendChild(titles);
    if (!this.inline) {
      const close = el(doc, 'button', 'close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close chat');
      close.addEventListener('click', () => {
        this.close();
      });
      head.appendChild(close);
    }

    const log = el(doc, 'div', 'log');
    log.setAttribute('role', 'log');
    log.setAttribute('aria-live', 'polite');
    log.setAttribute('aria-label', 'Conversation');
    log.tabIndex = 0;
    this.empty = el(doc, 'p', 'empty', 'Ask a question about the product. Each question is answered on its own.');
    log.appendChild(this.empty);

    const form = el(doc, 'form');
    form.noValidate = true;
    const label = el(doc, 'label', undefined, 'Your question');
    label.htmlFor = id('q');
    const row = el(doc, 'div', 'row');
    const input = el(doc, 'textarea');
    input.id = id('q');
    input.rows = 2;
    input.setAttribute('aria-describedby', id('meta'));
    input.placeholder = 'e.g. How do I exclude my own visits?';
    const send = el(doc, 'button', 'send', 'Send');
    send.type = 'submit';
    row.append(input, send);
    const meta = el(doc, 'div', 'meta');
    meta.id = id('meta');
    const hint = el(doc, 'span', undefined, 'Enter to send, Shift+Enter for a new line.');
    const counter = el(doc, 'span', undefined, `0 / ${MAX_QUESTION_CHARS}`);
    meta.append(hint, counter);
    form.append(label, row, meta);

    input.addEventListener('input', () => {
      this.updateCounter();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.ask(input.value);
    });

    const notice = el(doc, 'p', 'notice', DISCLAIMER);
    panel.append(head, log, form, notice);
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.inline) {
        e.stopPropagation();
        this.close();
      }
    });
    this.root.appendChild(panel);

    this.panel = panel;
    this.log = log;
    this.input = input;
    this.sendButton = send;
    this.counter = counter;
    if (this.launcher && !panel.hidden) this.launcher.setAttribute('aria-expanded', 'true');
  }

  open(): void {
    if (this.inline || !this.panel.hidden) return;
    this.panel.hidden = false;
    this.launcher?.setAttribute('aria-expanded', 'true');
    this.input.focus();
  }

  close(): void {
    if (this.inline || this.panel.hidden) return;
    this.panel.hidden = true;
    this.launcher?.setAttribute('aria-expanded', 'false');
    this.launcher?.focus();
  }

  /**
   * Shows a recorded exchange as a labelled example until the first real question.
   * It calls nothing, creates no conversation and offers no hand-off. Ignored once the
   * visitor has asked something. Returns whether the example is shown.
   */
  showExample(question: string, body: AskResponseBody, label = EXAMPLE_LABEL): boolean {
    if (!this.built || this.asked || this.busy) return false;
    this.example?.remove();
    const doc = this.ownerDocument;
    const box = el(doc, 'div', 'example');
    box.appendChild(el(doc, 'p', 'example-label', label));
    box.appendChild(el(doc, 'p', 'q', question));
    const view = viewFor({ kind: 'response', body });
    const turn = this.renderTurn({ ...view, offerHuman: false, conversationId: null, cachedAt: null }, 'Example answer');
    box.appendChild(turn);
    // Inserted without a live announcement: it is page content, not a reply.
    this.log.setAttribute('aria-live', 'off');
    this.empty?.remove();
    this.empty = null;
    this.log.appendChild(box);
    this.example = box;
    this.log.scrollTop = 0;
    setTimeout(() => {
      this.log.setAttribute('aria-live', 'polite');
    }, 0);
    return true;
  }

  private updateCounter(): number {
    const n = codePoints(this.input.value.trim());
    this.counter.textContent = `${n} / ${MAX_QUESTION_CHARS}`;
    this.counter.className = n > MAX_QUESTION_CHARS ? 'over' : '';
    return n;
  }

  /** Sends one question (independent of the previous ones) and renders the outcome. */
  async ask(raw: string): Promise<void> {
    const question = raw.trim();
    if (!this.built || this.busy || question === '') return;
    if (!this.inline) this.open();
    const doc = this.ownerDocument;
    if (codePoints(question) > MAX_QUESTION_CHARS) {
      this.updateCounter();
      this.counter.textContent = `Too long: ${codePoints(question)} / ${MAX_QUESTION_CHARS}`;
      this.input.focus();
      return;
    }
    this.busy = true;
    this.asked = true;
    this.empty?.remove();
    this.empty = null;
    this.example?.remove();
    this.example = null;
    this.input.value = '';
    this.updateCounter();
    this.sendButton.disabled = true;

    this.log.appendChild(el(doc, 'p', 'q', question));
    const pending = el(doc, 'div', 'turn loading');
    pending.append(el(doc, 'span', 'sr', 'Searching the documentation'));
    const dots = el(doc, 'span', 'dots');
    dots.setAttribute('aria-hidden', 'true');
    dots.append(el(doc, 'i'), el(doc, 'i'), el(doc, 'i'));
    pending.append(dots, el(doc, 'span', undefined, 'Searching the documentation…'));
    this.log.appendChild(pending);
    this.log.setAttribute('aria-busy', 'true');
    this.scrollToEnd();

    const outcome = await askApi(this.fetcher, this.apiBase, question);
    const turn = this.renderTurn(viewFor(outcome));
    pending.replaceWith(turn);
    this.log.setAttribute('aria-busy', 'false');
    this.busy = false;
    this.sendButton.disabled = false;
    this.scrollToEnd();
    this.dispatchEvent(new CustomEvent('groundline:answer', { detail: { tone: turn.dataset.tone } }));
  }

  private scrollToEnd(): void {
    this.log.scrollTop = this.log.scrollHeight;
  }

  /** A named turn (the example) uses number 0, so real answers stay "Answer 1", "Answer 2"… */
  private renderTurn(view: TurnView, name?: string): HTMLElement {
    const doc = this.ownerDocument;
    const n = name === undefined ? ++this.turns : 0;
    const turn = el(doc, 'article', `turn t-${view.tone}`);
    turn.dataset.tone = view.tone;
    turn.setAttribute('aria-label', name ?? `Answer ${n}`);
    if (view.label) turn.appendChild(el(doc, 'p', 'label', view.label));

    const cites = new Map<number, CitationTarget>(view.sources.map((s) => [s.n, { n: s.n, url: s.url, title: s.title }]));
    const body = el(doc, 'div', 'body');
    body.appendChild(renderAnswer(doc, view.text, cites));
    turn.appendChild(body);

    if (view.sources.length > 0) turn.appendChild(this.renderSources(view, n));
    if (view.articles.length > 0) {
      const refs = el(doc, 'section', 'refs');
      const h = el(doc, 'h3', undefined, 'Articles that may help');
      h.id = `${this.uid}-a${n}`;
      refs.setAttribute('aria-labelledby', h.id);
      const ul = el(doc, 'ul');
      for (const a of view.articles) {
        const li = el(doc, 'li');
        li.append(externalLink(doc, a.url, a.title), el(doc, 'span', 'host', shortUrl(a.url)));
        ul.appendChild(li);
      }
      refs.append(h, ul);
      turn.appendChild(refs);
    }
    if (view.cachedAt !== null) turn.appendChild(this.renderCached(view.cachedAt));
    if (view.offerHuman) turn.appendChild(this.renderHuman(view));
    return turn;
  }

  /** "Cached answer from <date>": the answer was not generated for this question just now (ADR-0017). */
  private renderCached(iso: string): HTMLElement {
    const doc = this.ownerDocument;
    const p = el(doc, 'p', 'cached', `${CACHED_LABEL} `);
    const time = el(doc, 'time', undefined, cachedDate(iso));
    time.setAttribute('datetime', iso);
    p.appendChild(time);
    return p;
  }

  private renderSources(view: TurnView, n: number): HTMLElement {
    const doc = this.ownerDocument;
    const refs = el(doc, 'section', 'refs');
    const h = el(doc, 'h3', undefined, 'Sources');
    h.id = `${this.uid}-s${n}`;
    refs.setAttribute('aria-labelledby', h.id);
    const ol = el(doc, 'ol');
    for (const s of view.sources) {
      const li = el(doc, 'li');
      const link = externalLink(doc, s.url, `[${s.n}] ${s.title}`);
      li.appendChild(link);
      li.appendChild(el(doc, 'span', 'host', shortUrl(s.url)));
      if (s.quotes.length > 0) {
        const tip = el(doc, 'div', 'tip');
        tip.id = `${this.uid}-t${n}-${s.n}`;
        tip.setAttribute('role', 'tooltip');
        tip.appendChild(el(doc, 'p', 'tip-h', 'Quoted from the source:'));
        for (const q of s.quotes) {
          // Quotes are verbatim Markdown from the docs: show bold and code, not their markers.
          const p = el(doc, 'p');
          renderInline(doc, p, `“${clip(q.replace(/```[a-z]*\n?/gi, ''), MAX_QUOTE_CHARS)}”`, new Map());
          tip.appendChild(p);
        }
        link.setAttribute('aria-describedby', tip.id);
        li.appendChild(tip);
      }
      ol.appendChild(li);
    }
    // WCAG 1.4.13: Escape dismisses the quote without moving focus or the pointer.
    refs.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !refs.classList.contains('tips-off')) {
        e.stopPropagation();
        refs.classList.add('tips-off');
      }
    });
    const tipsOn = (): void => {
      refs.classList.remove('tips-off');
    };
    refs.addEventListener('focusout', tipsOn);
    refs.addEventListener('mouseleave', tipsOn);
    refs.append(h, ol);
    return refs;
  }

  private renderHuman(view: TurnView): HTMLElement {
    const doc = this.ownerDocument;
    const box = el(doc, 'div', 'human');
    const button = el(doc, 'button', undefined, 'Talk to a human');
    button.type = 'button';
    const status = el(doc, 'p');
    status.setAttribute('role', 'status');
    box.append(button, status);
    const demo = this.hasAttribute('data-demo');

    button.addEventListener('click', () => {
      void (async () => {
        status.replaceChildren();
        if (view.conversationId === null) {
          button.disabled = true;
          const parts = demo ? [DEMO_HANDOFF_NOTE, NOTHING_RECORDED] : [NOTHING_RECORDED];
          status.textContent = parts.join(' ');
          const support = this.dataset.supportUrl;
          if (support && /^https?:\/\//.test(support)) {
            status.append(' ', externalLink(doc, support, 'Contact support'));
          }
          return;
        }
        button.disabled = true;
        button.textContent = 'Sending…';
        const result = await requestHandoff(this.fetcher, this.apiBase, view.conversationId);
        if (result.ok) {
          button.textContent = 'Request sent';
          status.textContent = demo ? DEMO_HANDOFF_NOTE : result.message || 'Your request was recorded.';
        } else {
          button.disabled = false;
          button.textContent = 'Talk to a human';
          status.textContent = HANDOFF_FAILED;
        }
      })();
    });
    return box;
  }
}

/** Registers the element once per window. */
export function defineGroundlineChat(registry: CustomElementRegistry = customElements): void {
  if (!registry.get(TAG)) registry.define(TAG, GroundlineChat);
}
