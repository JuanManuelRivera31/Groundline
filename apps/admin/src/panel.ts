import { renderAnswer, shortUrl, type CitationTarget } from '@groundline/widget/render';
import { availabilityChart, statusChart } from './charts.ts';
import { integer, percent, seconds, shortDay, similarity, STATUS_COLORS, statusLabel, usd, utcTime } from './format.ts';
import { AuthError, STATUSES, type ConversationItem, type DataSource, type Daily, type HandoffItem } from './source.ts';

export const TABS = [
  { id: 'conversations', label: 'Conversations' },
  { id: 'handoffs', label: 'Hand-offs' },
  { id: 'gaps', label: 'Gaps' },
  { id: 'usage', label: 'Usage & availability' },
] as const;
export type TabId = (typeof TABS)[number]['id'];

const PAGE = 25;

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function option(doc: Document, label: string, value: string): HTMLOptionElement {
  const o = doc.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

function link(doc: Document, href: string, text: string): HTMLAnchorElement {
  const a = el(doc, 'a', undefined, text);
  if (/^https?:\/\//.test(href)) a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function badge(doc: Document, status: string): HTMLElement {
  const b = el(doc, 'span', 'badge');
  const sw = el(doc, 'i', 'swatch');
  const color = (STATUS_COLORS as Readonly<Record<string, string>>)[status];
  if (color) sw.style.setProperty('--swatch', color);
  b.append(sw, doc.createTextNode(statusLabel(status)));
  return b;
}

/** `cards`: narrow screens stack each row as a labelled card (text-heavy tables); otherwise the table scrolls sideways. */
function table(doc: Document, caption: string, headers: readonly string[], cards = false): { wrap: HTMLElement; body: HTMLTableSectionElement } {
  const wrap = el(doc, 'div', cards ? 'table-wrap cards' : 'table-wrap');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', caption);
  const t = el(doc, 'table');
  t.appendChild(el(doc, 'caption', 'sr', caption));
  const head = el(doc, 'thead');
  const tr = el(doc, 'tr');
  for (const h of headers) {
    const th = el(doc, 'th', undefined, h);
    th.scope = 'col';
    tr.appendChild(th);
  }
  head.appendChild(tr);
  const body = el(doc, 'tbody');
  t.append(head, body);
  wrap.appendChild(t);
  return { wrap, body };
}

function cell(doc: Document, row: HTMLTableRowElement, content: string | Node, className?: string): HTMLTableCellElement {
  const td = el(doc, 'td', className);
  // The column name, shown before the value when narrow screens stack each row as a card.
  const label = row.closest('table')?.querySelectorAll('thead th')[row.children.length]?.textContent;
  if (label) td.dataset.label = label;
  if (typeof content === 'string') td.textContent = content;
  else td.appendChild(content);
  row.appendChild(td);
  return td;
}

function definitions(doc: Document, pairs: readonly (readonly [string, string | Node])[]): HTMLDListElement {
  const dl = el(doc, 'dl', 'facts');
  for (const [k, v] of pairs) {
    const div = el(doc, 'div');
    const dd = el(doc, 'dd');
    if (typeof v === 'string') dd.textContent = v;
    else dd.appendChild(v);
    div.append(el(doc, 'dt', undefined, k), dd);
    dl.appendChild(div);
  }
  return dl;
}

/** Renders a stored answer with its cited sources (same renderer as the widget). */
export function answerBlock(doc: Document, answer: string, sources: ConversationItem['sources']): HTMLElement {
  const box = el(doc, 'div', 'answer');
  const cites = new Map<number, CitationTarget>(sources.map((s) => [s.n, { n: s.n, url: s.url, title: s.title }]));
  box.appendChild(renderAnswer(doc, answer, cites));
  if (sources.length > 0) {
    const ol = el(doc, 'ol', 'sources');
    for (const s of sources) {
      const li = el(doc, 'li');
      li.append(link(doc, s.url, `[${String(s.n)}] ${s.title}`), el(doc, 'span', 'host', ` — ${shortUrl(s.url)}`));
      for (const q of s.quotes) li.appendChild(el(doc, 'blockquote', undefined, q));
      ol.appendChild(li);
    }
    box.appendChild(ol);
  }
  return box;
}

/**
 * The panel: four views over a DataSource. The same code runs /admin (live
 * API) and /sample-dashboard (static sample data).
 */
export class Panel {
  readonly root: HTMLElement;
  private readonly doc: Document;
  private readonly source: DataSource;
  private readonly onAuthError: () => void;
  private readonly tabs = new Map<TabId, HTMLButtonElement>();
  private readonly view: HTMLElement;
  private current: TabId = 'conversations';
  private seq = 0;

  constructor(doc: Document, source: DataSource, onAuthError: () => void = () => undefined) {
    this.doc = doc;
    this.source = source;
    this.onAuthError = onAuthError;
    this.root = el(doc, 'div', 'panel-app');
    const nav = el(doc, 'div', 'tabs');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Panel views');
    for (const t of TABS) {
      const b = el(doc, 'button', 'tab', t.label);
      b.type = 'button';
      b.id = `tab-${t.id}`;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', 'panel-view');
      b.addEventListener('click', () => void this.show(t.id));
      b.addEventListener('keydown', (e) => {
        const i = TABS.findIndex((x) => x.id === t.id);
        const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
        const target = TABS[next];
        if (next < 0 || !target) return;
        e.preventDefault();
        this.tabs.get(target.id)?.focus();
        void this.show(target.id);
      });
      this.tabs.set(t.id, b);
      nav.appendChild(b);
    }
    this.view = el(doc, 'section', 'view');
    this.view.id = 'panel-view';
    this.view.setAttribute('role', 'tabpanel');
    this.view.tabIndex = 0;
    this.root.append(nav, this.view);
  }

  async show(id: TabId): Promise<void> {
    this.current = id;
    const seq = ++this.seq;
    for (const [tid, b] of this.tabs) {
      const on = tid === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    this.view.setAttribute('aria-labelledby', `tab-${id}`);
    this.view.setAttribute('aria-busy', 'true');
    this.view.replaceChildren(el(this.doc, 'p', 'muted', 'Loading…'));
    try {
      const content = await this.render(id);
      if (seq !== this.seq) return;
      this.view.replaceChildren(content);
    } catch (error) {
      if (seq !== this.seq) return;
      if (error instanceof AuthError) {
        this.onAuthError();
        return;
      }
      const p = el(this.doc, 'p', 'error', error instanceof Error ? error.message : 'Something went wrong.');
      p.setAttribute('role', 'alert');
      this.view.replaceChildren(p);
    } finally {
      if (seq === this.seq) this.view.setAttribute('aria-busy', 'false');
    }
  }

  get tab(): TabId {
    return this.current;
  }

  private render(id: TabId): Promise<HTMLElement> {
    switch (id) {
      case 'conversations':
        return this.conversations();
      case 'handoffs':
        return this.handoffs();
      case 'gaps':
        return this.gaps(30);
      case 'usage':
        return this.usage(30);
    }
  }

  private heading(title: string, lead: string): HTMLElement {
    const head = el(this.doc, 'header', 'view-head');
    head.append(el(this.doc, 'h2', undefined, title), el(this.doc, 'p', 'muted', lead));
    return head;
  }

  private async conversations(status = ''): Promise<HTMLElement> {
    const doc = this.doc;
    const out = el(doc, 'div');
    out.appendChild(this.heading('Conversations', 'Every question, newest first. Questions are stored with personal data redacted and kept for 30 days.'));
    const bar = el(doc, 'div', 'toolbar');
    const label = el(doc, 'label', undefined, 'Status');
    const select = el(doc, 'select');
    select.id = 'filter-status';
    label.htmlFor = select.id;
    select.appendChild(option(doc, 'All statuses', ''));
    for (const s of STATUSES) select.appendChild(option(doc, statusLabel(s), s));
    select.value = status;
    select.addEventListener('change', () => {
      void this.conversations(select.value).then((view) => {
        out.replaceWith(view);
        view.querySelector<HTMLSelectElement>('#filter-status')?.focus();
      });
    });
    bar.append(label, select);
    out.appendChild(bar);

    const { wrap, body } = table(doc, 'Conversations', ['When (UTC)', 'Status', 'Question', 'Answered by', 'Latency', 'Similarity'], true);
    out.appendChild(wrap);
    const more = el(doc, 'button', 'more', 'Load more');
    more.type = 'button';
    const load = async (before?: string): Promise<void> => {
      const page = await this.source.conversations({ status: status || undefined, before, limit: PAGE });
      for (const c of page.items) this.conversationRow(body, c);
      if (page.items.length === 0 && !before) {
        const tr = body.appendChild(el(doc, 'tr'));
        const td = cell(doc, tr, 'No conversations yet.', 'muted');
        td.colSpan = 6;
        body.appendChild(tr);
      }
      more.hidden = page.next_before === null;
      more.onclick = () => {
        more.disabled = true;
        void load(page.next_before ?? undefined).finally(() => {
          more.disabled = false;
        });
      };
    };
    await load();
    out.appendChild(more);
    return out;
  }

  private conversationRow(body: HTMLTableSectionElement, c: ConversationItem): void {
    const doc = this.doc;
    const tr = body.appendChild(el(doc, 'tr'));
    cell(doc, tr, utcTime(c.created_at), 'nowrap');
    cell(doc, tr, badge(doc, c.status));
    const toggle = el(doc, 'button', 'row-toggle', c.question ?? '(not stored: region-blocked request)');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    cell(doc, tr, toggle, 'question');
    cell(doc, tr, c.answered_by ?? (c.floor_hit ? 'Below floor (no model)' : '—'));
    cell(doc, tr, seconds(c.latency_ms), 'num');
    cell(doc, tr, similarity(c.max_similarity), 'num');
    body.appendChild(tr);

    const detail = el(doc, 'tr', 'detail');
    detail.hidden = true;
    const td = cell(doc, detail, '');
    td.colSpan = 6;
    toggle.setAttribute('aria-controls', (detail.id = `d-${c.id}`));
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      detail.hidden = open;
      if (!open && td.childElementCount === 0) {
        td.appendChild(answerBlock(doc, c.answer, c.sources));
        if (c.articles.length > 0) {
          const ul = el(doc, 'ul', 'articles');
          for (const a of c.articles) {
            const li = el(doc, 'li');
            li.appendChild(link(doc, a.url, a.title));
            ul.appendChild(li);
          }
          td.appendChild(ul);
        }
        const nearest = c.nearest_url ? link(doc, c.nearest_url, shortUrl(c.nearest_url)) : '—';
        td.appendChild(
          definitions(doc, [
            ['Nearest document', nearest],
            ['Hand-off offered', c.handoff_offered ? 'Yes' : 'No'],
            ['Generation requests', integer(c.generation_requests)],
            ['Tokens (prompt / output)', `${integer(c.tokens.prompt)} / ${integer(c.tokens.output)}`],
            ['Equivalent cost', usd(c.cost_usd)],
            ['Language', c.lang],
            ['Error', c.error ?? '—'],
          ]),
        );
      }
    });
    body.appendChild(detail);
  }

  private async handoffs(): Promise<HTMLElement> {
    const doc = this.doc;
    const out = el(doc, 'div');
    out.appendChild(this.heading('Hand-offs', 'Cases where a visitor asked for a person. In the demo no webhook is configured, so nobody is notified.'));
    const { wrap, body } = table(doc, 'Hand-off cases', ['When (UTC)', 'Bot status', 'Question', 'Note', 'Delivery'], true);
    out.appendChild(wrap);
    const more = el(doc, 'button', 'more', 'Load more');
    more.type = 'button';
    const load = async (before?: string): Promise<void> => {
      const page = await this.source.handoffs({ before, limit: PAGE });
      for (const h of page.items) this.handoffRow(body, h);
      if (page.items.length === 0 && !before) {
        const tr = body.appendChild(el(doc, 'tr'));
        const td = cell(doc, tr, 'No hand-off cases yet.', 'muted');
        td.colSpan = 5;
        body.appendChild(tr);
      }
      more.hidden = page.next_before === null;
      more.onclick = () => {
        void load(page.next_before ?? undefined);
      };
    };
    await load();
    out.appendChild(more);
    return out;
  }

  private handoffRow(body: HTMLTableSectionElement, h: HandoffItem): void {
    const doc = this.doc;
    const tr = body.appendChild(el(doc, 'tr'));
    cell(doc, tr, utcTime(h.created_at), 'nowrap');
    cell(doc, tr, badge(doc, h.bot_status));
    const toggle = el(doc, 'button', 'row-toggle', h.question ?? '(not stored)');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    cell(doc, tr, toggle, 'question');
    cell(doc, tr, h.note ?? '—');
    cell(doc, tr, h.delivery_status.replace(/_/g, ' '));
    body.appendChild(tr);
    const detail = el(doc, 'tr', 'detail');
    detail.hidden = true;
    const td = cell(doc, detail, '');
    td.colSpan = 5;
    toggle.setAttribute('aria-controls', (detail.id = `h-${h.id}`));
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      detail.hidden = open;
      if (!open && td.childElementCount === 0) {
        td.append(el(doc, 'p', 'muted', 'What the assistant replied:'), answerBlock(doc, h.answer, []));
      }
    });
    body.appendChild(detail);
  }

  private async gaps(days: number): Promise<HTMLElement> {
    const doc = this.doc;
    const out = el(doc, 'div');
    out.appendChild(this.heading('Gaps in the documentation', '"I don\'t know" replies, grouped by the nearest document the search found: the topics the docs are missing.'));
    const bar = el(doc, 'div', 'toolbar');
    const label = el(doc, 'label', undefined, 'Window');
    const select = el(doc, 'select');
    select.id = 'gap-days';
    label.htmlFor = select.id;
    for (const d of [7, 14, 30]) select.appendChild(option(doc, `Last ${String(d)} days`, String(d)));
    select.value = String(days);
    select.addEventListener('change', () => {
      void this.gaps(Number(select.value)).then((view) => {
        out.replaceWith(view);
        view.querySelector<HTMLSelectElement>('#gap-days')?.focus();
      });
    });
    bar.append(label, select);
    out.appendChild(bar);
    const g = await this.source.gaps(days);
    out.appendChild(el(doc, 'p', 'muted', `${integer(g.questions)} unanswered questions since ${utcTime(g.since)}${g.truncated ? ' (truncated to the latest 2,000)' : ''}.`));
    if (g.groups.length === 0) out.appendChild(el(doc, 'p', undefined, 'No gaps in this window.'));
    const list = el(doc, 'ol', 'gaps');
    for (const group of g.groups) {
      const li = el(doc, 'li');
      const head = el(doc, 'p', 'gap-head');
      const title = group.document_title ?? 'No related document';
      head.append(group.document_url ? link(doc, group.document_url, title) : doc.createTextNode(title), el(doc, 'span', 'count', ` · ${integer(group.count)} question${group.count === 1 ? '' : 's'}`));
      const ul = el(doc, 'ul');
      for (const q of group.questions) {
        const item = el(doc, 'li');
        item.append(
          el(doc, 'span', undefined, q.text),
          el(doc, 'span', 'muted', ` — ${q.count > 1 ? `${integer(q.count)}×, ` : ''}last ${utcTime(q.last_seen)}, similarity ${similarity(q.max_similarity)}`),
        );
        ul.appendChild(item);
      }
      li.append(head, ul);
      list.appendChild(li);
    }
    out.appendChild(list);
    return out;
  }

  private async usage(days: number): Promise<HTMLElement> {
    const doc = this.doc;
    const out = el(doc, 'div');
    out.appendChild(this.heading('Usage & availability', 'Per UTC day. Availability = share of conversations that needed the model and got a model answer.'));
    const daily = await this.source.daily(days);
    out.appendChild(this.tiles(daily));
    // The figure's padding and border take 34 px of the view's width.
    const width = Math.max(300, Math.min(1400, (this.view.clientWidth || 720) - 34));
    const charts = el(doc, 'div', 'charts');
    const c1 = el(doc, 'figure');
    c1.append(el(doc, 'figcaption', undefined, 'Conversations per day by status'), statusChart(doc, daily.days, width));
    const c2 = el(doc, 'figure');
    c2.append(el(doc, 'figcaption', undefined, 'Availability per day'), availabilityChart(doc, daily.days, width));
    charts.append(c1, c2);
    out.appendChild(charts);

    const { wrap, body } = table(doc, 'Daily breakdown', ['Day', 'Conversations', ...STATUSES.map(statusLabel), 'Availability', 'p50', 'p95', 'Tokens', 'Equivalent cost']);
    for (const d of [...daily.days].reverse()) {
      const tr = body.appendChild(el(doc, 'tr'));
      cell(doc, tr, shortDay(d.day), 'nowrap');
      cell(doc, tr, integer(d.conversations), 'num');
      for (const s of STATUSES) cell(doc, tr, integer(d.by_status[s] ?? 0), 'num');
      cell(doc, tr, percent(d.availability, 1), 'num');
      cell(doc, tr, seconds(d.latency_ms.p50), 'num');
      cell(doc, tr, seconds(d.latency_ms.p95), 'num');
      cell(doc, tr, integer(d.tokens.prompt + d.tokens.output + d.tokens.thoughts), 'num');
      cell(doc, tr, usd(d.equivalent_cost_usd), 'num');
      body.appendChild(tr);
    }
    out.append(el(doc, 'h3', undefined, 'Daily breakdown'), wrap);

    const usage = table(doc, 'Gemini API calls per model and day', ['Day', 'Model', 'Calls', 'Failed', 'Prompt tokens', 'Output tokens']);
    for (const u of [...daily.api_usage].reverse()) {
      const tr = usage.body.appendChild(el(doc, 'tr'));
      cell(doc, tr, shortDay(u.day), 'nowrap');
      cell(doc, tr, u.model);
      cell(doc, tr, integer(u.calls), 'num');
      cell(doc, tr, integer(u.failed), 'num');
      cell(doc, tr, integer(u.promptTokens), 'num');
      cell(doc, tr, integer(u.outputTokens), 'num');
      usage.body.appendChild(tr);
    }
    out.append(el(doc, 'h3', undefined, 'Gemini API calls'), usage.wrap, el(doc, 'p', 'muted', daily.note));
    return out;
  }

  private tiles(daily: Daily): HTMLElement {
    const doc = this.doc;
    const sum = (f: (d: Daily['days'][number]) => number): number => daily.days.reduce((s, d) => s + f(d), 0);
    const eligible = sum((d) => d.model_eligible);
    const unavailable = sum((d) => d.unavailable);
    const answered = sum((d) => d.by_status.answered ?? 0);
    const total = sum((d) => d.conversations);
    const calls = daily.api_usage.reduce((s, u) => s + u.calls, 0);
    const tiles: [string, string, string][] = [
      ['Conversations', integer(total), `${String(daily.days.length)} days with traffic`],
      ['Answered from the docs', percent(total > 0 ? answered / total : null), `${integer(answered)} of ${integer(total)}`],
      ['Availability', percent(eligible > 0 ? 1 - unavailable / eligible : null, 1), `${integer(unavailable)} unavailable of ${integer(eligible)} model-eligible`],
      ['Equivalent cost', usd(sum((d) => d.equivalent_cost_usd)), `${integer(calls)} Gemini calls · free tier: $0`],
    ];
    const row = el(doc, 'div', 'tiles');
    for (const [label, value, note] of tiles) {
      const t = el(doc, 'div', 'tile');
      t.append(el(doc, 'p', 'tile-label', label), el(doc, 'p', 'tile-value', value), el(doc, 'p', 'tile-note', note));
      row.appendChild(t);
    }
    return row;
  }
}
