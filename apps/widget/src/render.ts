/**
 * A small, safe Markdown subset for answers: paragraphs, bullet and numbered
 * lists, fenced code, `inline code`, **bold**, [text](https://…) links, bare
 * URLs and citation markers [n]. Every piece of text goes in through
 * createTextNode; nothing is ever parsed as HTML.
 */

export interface CitationTarget {
  readonly n: number;
  readonly url: string;
  readonly title: string;
}

const INLINE =
  /`(?<code>[^`\n]+)`|\*\*(?<bold>[^*\n]+)\*\*|\[(?<label>[^\]\n]+)\]\((?<href>https?:\/\/[^\s)]+)\)|\[(?<cite>\d{1,2})\]|(?<url>https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/g;

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const FENCE = /^\s*```/;

function httpUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function externalLink(doc: Document, href: string, text: string): HTMLAnchorElement {
  const a = doc.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = text;
  return a;
}

/** Appends one line of inline Markdown to `parent`. */
export function renderInline(doc: Document, parent: Node, text: string, cites: ReadonlyMap<number, CitationTarget>): void {
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const g = m.groups ?? {};
    const start = m.index;
    if (start > last) parent.appendChild(doc.createTextNode(text.slice(last, start)));
    last = start + m[0].length;
    if (g.code !== undefined) {
      const code = doc.createElement('code');
      code.textContent = g.code;
      parent.appendChild(code);
    } else if (g.bold !== undefined) {
      const strong = doc.createElement('strong');
      renderInline(doc, strong, g.bold, cites);
      parent.appendChild(strong);
    } else if (g.label !== undefined && g.href !== undefined) {
      const href = httpUrl(g.href);
      parent.appendChild(href ? externalLink(doc, href, g.label) : doc.createTextNode(m[0]));
    } else if (g.cite !== undefined) {
      const target = cites.get(Number(g.cite));
      if (target) {
        const a = externalLink(doc, target.url, `[${target.n}]`);
        a.className = 'cite';
        a.setAttribute('aria-label', `Source ${target.n}: ${target.title}`);
        parent.appendChild(a);
      } else {
        parent.appendChild(doc.createTextNode(m[0]));
      }
    } else if (g.url !== undefined) {
      const href = httpUrl(g.url);
      parent.appendChild(href ? externalLink(doc, href, g.url) : doc.createTextNode(g.url));
    }
  }
  if (last < text.length) parent.appendChild(doc.createTextNode(text.slice(last)));
}

function paragraph(doc: Document, lines: readonly string[], cites: ReadonlyMap<number, CitationTarget>): HTMLParagraphElement {
  const p = doc.createElement('p');
  lines.forEach((line, i) => {
    if (i > 0) p.appendChild(doc.createElement('br'));
    renderInline(doc, p, line.replace(/^#{1,6}\s+/, ''), cites);
  });
  return p;
}

/** Renders an answer as block elements into a fragment. */
export function renderAnswer(doc: Document, text: string, cites: ReadonlyMap<number, CitationTarget> = new Map()): DocumentFragment {
  const out = doc.createDocumentFragment();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  const state: { list: HTMLOListElement | HTMLUListElement | null } = { list: null };
  const flushPara = (): void => {
    if (para.length > 0) out.appendChild(paragraph(doc, para, cites));
    para = [];
  };
  const endList = (): void => {
    state.list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (FENCE.test(line)) {
      flushPara();
      endList();
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      const pre = doc.createElement('pre');
      const code = doc.createElement('code');
      code.textContent = body.join('\n');
      pre.appendChild(code);
      out.appendChild(pre);
      continue;
    }
    if (line.trim() === '') {
      flushPara();
      endList();
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flushPara();
      const ordered = numbered !== null;
      let current = state.list;
      if (current === null || (current.tagName === 'OL') !== ordered) {
        const created: HTMLOListElement | HTMLUListElement = ordered ? doc.createElement('ol') : doc.createElement('ul');
        if (numbered && numbered[1] !== '1') created.setAttribute('start', numbered[1] ?? '1');
        out.appendChild(created);
        current = created;
        state.list = created;
      }
      const li = doc.createElement('li');
      renderInline(doc, li, (bullet ? bullet[1] : numbered?.[2]) ?? '', cites);
      current.appendChild(li);
      continue;
    }
    endList();
    para.push(line);
  }
  flushPara();
  return out;
}

/** "plausible.io/docs/goal-conversions" from a full URL, for a compact source line. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return (u.host + u.pathname).replace(/\/$/, '');
  } catch {
    return url;
  }
}
