// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSite, homeFiles, PAGE_BUDGET, WIDGET_GZIP_BUDGET } from '../build.ts';
import { EXAMPLE_QUESTION, EXAMPLE_RESPONSE } from '../src/example.ts';
import { bringIntoView, showExample, wireChips } from '../src/site.ts';

const pub = join(import.meta.dirname, '..', 'public');
const root = join(import.meta.dirname, '..', '..', '..');
const read = (f: string): string => readFileSync(join(pub, f), 'utf8');
const PAGES = ['index.html', 'og/index.html', 'admin/index.html', 'sample-dashboard/index.html'];
const UPWORK = 'https://www.upwork.com/freelancers/~01caaf1d9d12f6d0cb';
const LINKEDIN = 'https://www.linkedin.com/in/juan-manuel-rivera-917a14289';
const REPO = 'https://github.com/JuanManuelRivera31/Groundline';
const SITE = 'https://groundline.thegroundline.workers.dev';

function parse(html: string): Document {
  // Stylesheet links are dropped: happy-dom would try to fetch them.
  return new DOMParser().parseFromString(html.replace(/<link [^>]*>/g, ''), 'text/html');
}
const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

const doc = parse(read('index.html'));
const text = norm(doc.body.textContent);

/** The primary-model figures of REPORT.md, read from its tables (never from test.jsonl). */
interface Figure {
  readonly value: string;
  readonly count: string;
  readonly target: string;
  readonly met: boolean;
}
function reportFigure(rowStart: string): Figure {
  const report = readFileSync(join(root, 'evals/plausible/REPORT.md'), 'utf8');
  const row = report.split('\n').find((l) => l.startsWith(`| ${rowStart}`));
  if (!row) throw new Error(`REPORT.md has no row starting with ${rowStart}`);
  const cells = row.split('|').map((c) => c.trim());
  const target = cells[2] ?? '';
  const primary = (cells[3] ?? '').replace(/\*\*/g, '');
  const m = /^([\d.]+%|[\d.]+ s)(?: \((\d+)\/(\d+)\))?/.exec(primary);
  if (!m?.[1]) throw new Error(`cannot read ${primary}`);
  return { value: m[1], count: m[2] ? `${m[2]} of ${m[3] ?? ''}` : '', target, met: primary.includes('✓') };
}
const FABRICATED = reportFigure('Fabricated answers');
const IDK = reportFigure('Correct "I don\'t know"');
const CORRECT = reportFigure('Correct answers on answerable');
const CITATIONS = reportFigure('Citations to a labelled source document');
const P95 = reportFigure('Time to any response, p95');
const UNAVAILABLE = reportFigure('Unavailable rate');

describe('figures match REPORT.md (frozen test set, primary model)', () => {
  it('reads the expected rows', () => {
    expect([FABRICATED.value, IDK.value, CORRECT.value, CITATIONS.value, P95.value]).toEqual(['1.2%', '100%', '88.2%', '86.1%', '4.76 s']);
    expect(CITATIONS.met).toBe(false);
  });

  it('the five result cards show each value, count, target and status', () => {
    const cards = [...doc.querySelectorAll('.metric')];
    expect(cards).toHaveLength(5);
    const expected = [FABRICATED, IDK, CORRECT, CITATIONS, P95];
    cards.forEach((card, i) => {
      const f = expected[i];
      if (!f) throw new Error('missing figure');
      expect(norm(card.querySelector('.metric-value')?.textContent)).toBe(f.value);
      if (f.count) expect(norm(card.querySelector('.metric-note')?.textContent)).toContain(f.count);
      expect(norm(card.querySelector('.metric-target')?.textContent)).toBe(`Target ${f.target} · ${f.met ? 'met' : 'missed'}`);
      expect(card.querySelector('.metric-target')?.classList.contains(f.met ? 'met' : 'missed')).toBe(true);
    });
    expect(norm(cards[4]?.querySelector('.metric-note')?.textContent)).toContain(`${UNAVAILABLE.value.replace('%', '')} unavailable`);
  });

  it('the hero proof line and the OG template use the same three figures', () => {
    const proof = doc.querySelector('a.proof');
    expect(proof?.getAttribute('href')).toBe('#results');
    expect(norm(proof?.textContent)).toBe(`${FABRICATED.value} fabricated answers · ${IDK.value} honest “I don't know” · ${CORRECT.value} correct — on a frozen test set`);
    const og = parse(read('og/index.html'));
    expect([...og.querySelectorAll('.og-stats b')].map((b) => b.textContent)).toEqual([FABRICATED.value, IDK.value, CORRECT.value]);
    expect(norm(og.querySelector('.og-honest')?.textContent)).toBe('1 of 5 targets missed — every number is in the open report');
  });
});

describe('demo page content', () => {
  it('has the hero, both calls to action and the open-source line', () => {
    expect(doc.querySelector('h1')?.textContent).toBe('A support agent that cites its sources — and says “I don\'t know.”');
    const hero = doc.querySelector('.hero-copy');
    const ctas = [...(hero?.querySelectorAll('.btn-row a') ?? [])].map((a) => [norm(a.textContent), a.getAttribute('href')]);
    expect(ctas).toEqual([
      ['Try the live demo', '#try'],
      ['Get an accuracy audit', UPWORK],
    ]);
    const oss = [...doc.querySelectorAll('.oss a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(oss).toEqual([
      ['Open source', REPO],
      ['MIT', `${REPO}/blob/main/LICENSE`],
    ]);
    expect(norm(doc.querySelector('.nav-cta')?.textContent)).toBe('Get an accuracy audit');
    expect(doc.querySelector('.nav-cta')?.getAttribute('href')).toBe(UPWORK);
  });

  it('keeps the honest context and the report link', () => {
    expect(text).toContain('120 synthetic questions');
    expect(text).toContain('another model family');
    expect(doc.querySelector(`a[href="${REPO}/blob/main/evals/plausible/REPORT.md"]`)).not.toBeNull();
  });

  it('places the chat after the Try it intro and before the six chips, one per behavior', () => {
    const tryEl = doc.getElementById('try');
    const order = [...(tryEl?.children ?? [])].map((c) => c.className || c.tagName);
    expect(order).toEqual(['DIV', 'chat-col', 'chips', 'fine']);
    const kinds = [...doc.querySelectorAll('.chip-kind')].map((k) => k.textContent);
    expect(kinds).toEqual(['Answered from the docs', 'Answered from the docs', 'Not in the docs', 'Account action', 'Competitor comparison', 'Prompt injection (ignored)']);
    for (const chip of doc.querySelectorAll<HTMLButtonElement>('button.chip')) {
      expect(chip.dataset.question).toBe(chip.querySelector('.chip-q')?.textContent);
      expect(chip.querySelector('.chip-go')?.getAttribute('aria-hidden')).toBe('true');
    }
    const chat = doc.querySelector('groundline-chat');
    expect(chat?.hasAttribute('inline')).toBe(true);
    expect(chat?.hasAttribute('data-demo')).toBe(true);
    expect(chat?.getAttribute('data-theme')).toBe('dark');
  });

  it('shows the three layers as steps, with the redaction detail, and the Under load card', () => {
    const steps = [...doc.querySelectorAll('#how .step')];
    expect(steps.map((s) => s.querySelector('h3')?.textContent)).toEqual(['Similarity floor', 'Validated output', 'Citations checked word for word']);
    expect(norm(steps[0]?.querySelector('p')?.textContent)).toBe(
      'The question is matched against your docs and the 6 closest passages are kept (email addresses, phone and card numbers and IP addresses are redacted first). If none is close enough, the model is never called: the customer gets “I don\'t know” and the offer of a person.',
    );
    expect(doc.querySelector('#how .load h3')?.textContent).toBe('Under load');
  });

  it('compares without and with measurement in four rows of a table', () => {
    const rows = [...doc.querySelectorAll('#why tbody tr')].map((r) => [norm(r.querySelector('th')?.textContent), norm(r.querySelector('.without')?.textContent), norm(r.querySelector('.with')?.textContent)]);
    expect(rows).toEqual([
      ['Made-up answers', 'You hear about them from customers', "1.2% of answers had a claim its cited text doesn't support (1 of 81), on a test set frozen before tuning."],
      ["Questions your docs don't cover", 'Unknown until a customer asks', '“I don\'t know” and the offer of a person, on 19 of 19.'],
      ['Where each answer came from', "Can't be checked", 'Every quote is matched word for word against the page it cites; sentences that fail are removed.'],
      ['Weak spots', 'Found in production', 'Published up front: the missed citation target, the small samples and the other limitations below.'],
    ]);
    expect([...doc.querySelectorAll('#why thead th')].map((t) => t.textContent)).toEqual(['Without measurement', 'With Groundline']);
  });

  it('lists the five limitations', () => {
    expect(doc.querySelectorAll('#limits li')).toHaveLength(5);
    expect(norm(doc.querySelector('#limits li strong')?.textContent)).toBe('The citation target was missed.');
  });

  it('prices both offers, with three inclusions and a button each', () => {
    const offers = [...doc.querySelectorAll('#business .offer')];
    expect(offers.map((o) => norm(o.querySelector('.price')?.textContent))).toEqual(['From $120 · 3 days', 'From $450 · 7 days · You pay your AI provider directly, no per-resolution fees.']);
    expect(offers.map((o) => o.querySelectorAll('.includes li').length)).toEqual([3, 3]);
    expect(offers.map((o) => [norm(o.querySelector('.btn')?.textContent), o.querySelector('.btn')?.getAttribute('href')])).toEqual([
      ['Get an accuracy audit', UPWORK],
      ['Start a support agent', UPWORK],
    ]);
    expect(text).toContain("Not sure yet? Message me on LinkedIn and I'll check 10 questions on your bot for free.");
    expect(doc.querySelector('#business a[href="/sample-dashboard/"]')).not.toBeNull();
  });

  it('describes hand-offs as the code sends them: a webhook or Slack, email on request', () => {
    expect(text).toContain('(webhook or Slack; email on request)');
    expect(text).not.toMatch(/Slack or e-?mail/);
  });

  it('says who builds it, with the approved text and three links', () => {
    expect(text).toContain('Full-stack developer (TypeScript, Node.js, PostgreSQL) · UTC-5, full overlap with US business hours.');
    // The name is the card's heading only, not repeated in the line below it.
    expect(text.match(/Juan Manuel Rivera/g)).toHaveLength(1);
    expect([...doc.querySelectorAll('#about .links a')].map((a) => a.getAttribute('href'))).toEqual([LINKEDIN, UPWORK, 'https://github.com/JuanManuelRivera31']);
  });

  it('answers five questions in native disclosure widgets', () => {
    const qs = [...doc.querySelectorAll('#faq details summary')].map((s) => norm(s.textContent));
    expect(qs).toEqual(['Which AI models does it use?', 'Who pays for the AI?', 'Where can it run?', "What happens to my customers' data?", 'How long does an accuracy audit take?']);
    const faq = norm(doc.getElementById('faq')?.textContent);
    expect(faq).toContain('gemini-3.5-flash-lite writes the answers, gemini-3.1-flash-lite takes over');
    expect(faq).not.toContain('Docker');
    expect(faq).toContain("content sent through the free tier, which this demo uses, can be.");
  });

  it('ends with the call-to-action band', () => {
    const final = doc.querySelector('.final');
    expect(final?.querySelector('h2')?.textContent).toBe('Find out how accurate your support bot is');
    expect(norm(final?.querySelector('p')?.textContent)).toBe('I build a question set from your documentation, run your bot on it and grade every answer, with each failure listed. From $120 · 3 days.');
    expect([...(final?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual([UPWORK, '#try']);
  });

  it('keeps the footer, privacy notice and license texts', () => {
    const foot = norm(doc.querySelector('footer')?.textContent);
    expect(foot).toContain("Unofficial demo built on Plausible Analytics' public documentation (CC BY-SA 4.0). Not affiliated with or endorsed by Plausible.");
    expect(foot).toContain("Privacy. We don't store IP addresses (only a daily-rotating hash for rate limiting, deleted after 2 days). Questions are stored with personal data redacted for 30 days. Questions are processed by Google's Gemini API free tier, and Google may use them to improve its products, so don't include personal information. Not available in the EEA, Switzerland or the UK.");
    expect(foot).toContain('For business use (18+). Groundline kit: MIT License.');
  });

  it('marks up the sections as landmarks with an h2 each, and hides decorative icons', () => {
    for (const id of ['try', 'results', 'how', 'why', 'limits', 'business', 'about', 'faq']) {
      const section = doc.getElementById(id);
      expect(section?.tagName).toBe('SECTION');
      expect(section?.querySelector(`#${section.getAttribute('aria-labelledby') ?? 'none'}`)?.tagName).toBe('H2');
    }
    for (const svg of doc.querySelectorAll('svg')) expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
  });

  it('declares the social preview with an absolute https image of 1200×630', () => {
    const meta = (key: string): string | null | undefined => doc.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute('content');
    expect(meta('og:title')).toBe('Groundline — a support agent that cites its sources');
    expect(meta('og:url')).toBe(`${SITE}/`);
    expect(meta('og:image')).toBe(`${SITE}/og-image.png`);
    expect([meta('og:image:width'), meta('og:image:height')]).toEqual(['1200', '630']);
    expect(meta('og:image:alt')).toContain('1 of 5 targets missed');
    expect(meta('twitter:card')).toBe('summary_large_image');
    const png = readFileSync(join(pub, 'og-image.png'));
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(parse(read('og/index.html')).querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
  });

  it('lets every crawler read / and the preview image', () => {
    const rules = read('robots.txt').split('\n').map((l) => l.trim());
    expect(rules).toContain('User-agent: *');
    expect(rules.filter((l) => l.startsWith('Disallow:'))).toEqual(['Disallow: /admin/', 'Disallow: /v1/']);
  });
});

describe('self-hosted fonts', () => {
  const css = read('site.css');
  const fonts = readdirSync(join(pub, 'fonts'));

  it('names each WOFF2 after its content hash, preloads it and declares it in @font-face', () => {
    expect(fonts.sort()).toEqual(['geist-latin.113497fd.woff2', 'geist-mono-latin.b833a24d.woff2']);
    const html = read('index.html');
    for (const f of fonts) {
      const bytes = readFileSync(join(pub, 'fonts', f));
      expect(bytes.subarray(0, 4).toString('latin1')).toBe('wOF2');
      expect(f).toContain(`.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.`);
      expect(css).toContain(`url(/fonts/${f}) format("woff2")`);
      expect(html).toMatch(new RegExp(`<link rel="preload" href="/fonts/${f.replace(/\./g, '\\.')}" as="font" type="font/woff2" crossorigin>`));
    }
    expect(css).toMatch(/font-display: swap/);
    expect(css).toContain('font-family: "Geist Fallback"; src: local("Arial")');
    expect(read('licenses/geist-OFL.txt')).toContain('SIL Open Font License, Version 1.1');
    expect(read('licenses/lucide.txt')).toContain('ISC License');
  });

  it('covers every character of the page text with the declared unicode-range', () => {
    const range = /unicode-range: ([^;]+);/.exec(css)?.[1] ?? '';
    const spans = range.split(',').map((r) => {
      const [a, b] = r.trim().replace('U+', '').split('-');
      return [parseInt(a ?? '', 16), parseInt(b ?? a ?? '', 16)] as const;
    });
    const covered = (cp: number): boolean => spans.some(([a, b]) => cp >= a && cp <= b);
    const pageText = doc.body.textContent + norm(parse(read('og/index.html')).body.textContent);
    const missing = [...new Set(pageText)].filter((ch) => !covered(ch.codePointAt(0) ?? 0));
    expect(missing).toEqual([]);
  });
});

describe('pages work under the strict CSP in _headers', () => {
  it.each(PAGES)('%s has no inline script, style element or style attribute, and only same-origin resources', (page) => {
    const html = read(page);
    const d = parse(html);
    expect(d.documentElement.getAttribute('lang')).toBe('en');
    for (const s of d.querySelectorAll('script')) expect(s.getAttribute('src')).toMatch(/^\/[a-z]+\.js$/);
    expect(d.querySelector('style')).toBeNull();
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\son[a-z]+=/);
    for (const m of html.matchAll(/<link\b[^>]*\shref="([^"]+)"/g)) expect(m[1]).toMatch(/^\/[^/]/);
    for (const a of d.querySelectorAll('a[href^="http"]')) expect(a.getAttribute('href')).toMatch(/^https:\/\//);
  });

  it('stylesheets load nothing from elsewhere', () => {
    for (const f of ['site.css', 'og/og.css', 'panel.css']) {
      const css = read(f);
      expect(css).not.toMatch(/@import/);
      for (const m of css.matchAll(/url\(([^)]+)\)/g)) expect(m[1]).toMatch(/^\/[^/]/);
    }
  });

  it('declares the CSP and the other headers for every asset, and caches the fonts for a year', () => {
    const headers = read('_headers');
    expect(headers).toContain("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect(headers).toContain('X-Content-Type-Options: nosniff');
    expect(headers).toMatch(/\/fonts\/\*\n {2}Cache-Control: public, max-age=31536000, immutable/);
  });

  it('labels the sample dashboard with the exact banner, and keeps /admin out of search engines', () => {
    expect(parse(read('sample-dashboard/index.html')).querySelector('.sample-banner')?.textContent).toBe(
      'Sample data from the evaluation runs — synthetic questions, simulated dates, no visitor data.',
    );
    expect(parse(read('admin/index.html')).querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
  });
});

describe('page behaviour', () => {
  function stubChat(): { asked: string[]; scrolled: ScrollIntoViewOptions[]; examples: string[] } {
    const state = { asked: [] as string[], scrolled: [] as ScrollIntoViewOptions[], examples: [] as string[] };
    const chat = document.querySelector('groundline-chat');
    if (!chat) throw new Error('no chat');
    Object.assign(chat, {
      ask: (q: string): Promise<void> => {
        state.asked.push(q);
        return Promise.resolve();
      },
      showExample: (q: string): boolean => {
        state.examples.push(q);
        return true;
      },
      scrollIntoView: (o: ScrollIntoViewOptions) => state.scrolled.push(o),
    });
    return state;
  }

  it('a chip asks its question once, without moving focus', () => {
    document.body.innerHTML = '<button class="chip" data-question="How do goals work?"><span>x</span></button><groundline-chat></groundline-chat>';
    const state = stubChat();
    wireChips(document);
    wireChips(document); // a second call must not double-ask
    document.querySelector<HTMLElement>('.chip span')?.click();
    expect(state.asked).toEqual(['How do goals work?']);
    expect(document.activeElement?.tagName).not.toBe('GROUNDLINE-CHAT');
  });

  it('brings the chat into view only when part of it is hidden, smoothly unless motion is reduced', () => {
    const calls: ScrollIntoViewOptions[] = [];
    const chat = { getBoundingClientRect: () => ({ top: -300, bottom: 260 }), scrollIntoView: (o: ScrollIntoViewOptions) => calls.push(o) } as unknown as HTMLElement;
    const win = (reduce: boolean, height = 844): Window =>
      ({ innerHeight: height, document: { querySelector: () => ({ getBoundingClientRect: () => ({ height: 64 }) }) }, matchMedia: () => ({ matches: reduce }) }) as unknown as Window;
    bringIntoView(chat, win(false));
    bringIntoView(chat, win(true));
    expect(calls).toEqual([
      { behavior: 'smooth', block: 'start' },
      { behavior: 'auto', block: 'start' },
    ]);
    const visible = { getBoundingClientRect: () => ({ top: 100, bottom: 700 }), scrollIntoView: () => calls.push({}) } as unknown as HTMLElement;
    bringIntoView(visible, win(false));
    expect(calls).toHaveLength(2);
  });

  it('shows the recorded example in the chat on load', async () => {
    document.body.innerHTML = '<groundline-chat></groundline-chat>';
    const state = stubChat();
    if (!customElements.get('groundline-chat')) customElements.define('groundline-chat', class extends HTMLElement {});
    expect(await showExample(document)).toBe(true);
    // The module also shows it on import, so the stub may be called twice with the same question.
    expect(new Set(state.examples)).toEqual(new Set([EXAMPLE_QUESTION]));
  });

  it('the example is the recorded answer to the first chip, with its citation', () => {
    expect(EXAMPLE_QUESTION).toBe(doc.querySelector('button.chip')?.getAttribute('data-question'));
    expect(EXAMPLE_RESPONSE.status).toBe('answered');
    expect(EXAMPLE_RESPONSE.answer).toContain('[1]');
    expect(EXAMPLE_RESPONSE.sources.map((s) => s.url)).toEqual(['https://plausible.io/docs/visibility']);
  });
});

describe('build', () => {
  it(`bundles widget.js under ${String(WIDGET_GZIP_BUDGET / 1024)} KB gzip and keeps the first visit to / under ${String(PAGE_BUDGET / 1024)} KB`, async () => {
    const { files, widget, home } = await buildSite();
    expect(widget.gzip).toBeLessThanOrEqual(WIDGET_GZIP_BUDGET);
    expect(home.transfer).toBeLessThanOrEqual(PAGE_BUDGET);
    expect(home.files.sort()).toEqual(homeFiles().sort());
    expect(home.files).toEqual(expect.arrayContaining(['index.html', 'site.css', 'widget.js', 'site.js', 'favicon.svg', 'fonts/geist-latin.113497fd.woff2', 'fonts/geist-mono-latin.b833a24d.woff2']));
    expect(home.files).not.toContain('og-image.png');
    const names = files.map((f) => f.file);
    for (const f of ['index.html', 'site.js', 'panel.js', 'panel.css', 'site.css', '_headers', 'favicon.svg', 'og-image.png', 'og/index.html', 'og/og.css', 'licenses/geist-OFL.txt', 'licenses/lucide.txt', 'admin/index.html', 'sample-dashboard/index.html', 'sample-dashboard/data.json']) {
      expect(names).toContain(f);
    }
  }, 60_000);
});
