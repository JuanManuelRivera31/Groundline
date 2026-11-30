// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSite, WIDGET_GZIP_BUDGET } from '../build.ts';
import { wireChips } from '../src/site.ts';

const pub = join(import.meta.dirname, '..', 'public');
const read = (f: string): string => readFileSync(join(pub, f), 'utf8');
const PAGES = ['index.html', 'admin/index.html', 'sample-dashboard/index.html'];

function parse(html: string): Document {
  // Stylesheet links are dropped: happy-dom would try to fetch them.
  return new DOMParser().parseFromString(html.replace(/<link [^>]*>/g, ''), 'text/html');
}

describe('demo page content', () => {
  const doc = parse(read('index.html'));
  const text = doc.body.textContent.replace(/\s+/g, ' ');

  it('has the hero, the honest context and the report link', () => {
    expect(doc.querySelector('h1')?.textContent).toBe('A support agent that cites its sources — and says “I don\'t know.”');
    expect(text).toContain('120 synthetic questions');
    expect(text).toContain('another model family');
    expect(doc.querySelector('a[href="https://github.com/JuanManuelRivera31/Groundline/blob/main/evals/plausible/REPORT.md"]')).not.toBeNull();
    expect(doc.querySelectorAll('.metric')).toHaveLength(5);
    expect(doc.querySelector('.metric-target.missed')?.textContent).toContain('missed');
  });

  it('offers six suggestions, one per behavior, and an inline demo chat', () => {
    const kinds = [...doc.querySelectorAll('.chip-kind')].map((k) => k.textContent);
    expect(kinds).toEqual(['Answered from the docs', 'Answered from the docs', 'Not in the docs', 'Account action', 'Competitor comparison', 'Prompt injection (ignored)']);
    for (const chip of doc.querySelectorAll<HTMLButtonElement>('button.chip')) expect(chip.dataset.question).toBe(chip.querySelector('.chip-q')?.textContent);
    const chat = doc.querySelector('groundline-chat');
    expect(chat?.hasAttribute('inline')).toBe(true);
    expect(chat?.hasAttribute('data-demo')).toBe(true);
  });

  it('has the required footer, privacy notice and business links', () => {
    expect(text).toContain("Unofficial demo built on Plausible Analytics' public documentation (CC BY-SA 4.0). Not affiliated with or endorsed by Plausible.");
    expect(text).toContain("We don't store IP addresses (only a daily-rotating hash for rate limiting, deleted after 2 days).");
    expect(text).toContain('Questions are stored with personal data redacted for 30 days.');
    expect(text).toContain("Questions are processed by Google's Gemini API free tier, and Google may use them to improve its products");
    expect(text).toContain('Not available in the EEA, Switzerland or the UK.');
    expect(text).toContain('For business use (18+).');
    expect(text).toContain('MIT License');
    const hrefs = [...doc.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://www.upwork.com/freelancers/~01caaf1d9d12f6d0cb');
    expect(hrefs).toContain('https://www.linkedin.com/in/juan-manuel-rivera-917a14289');
    expect(hrefs).toContain('https://github.com/JuanManuelRivera31/Groundline');
  });

  it('marks up the sections as landmarks with headings', () => {
    for (const id of ['try', 'how', 'limits', 'business']) {
      const section = doc.getElementById(id);
      expect(section?.querySelector(`#${section.getAttribute('aria-labelledby') ?? 'none'}`)?.tagName).toBe('H2');
    }
    expect(doc.querySelectorAll('#limits li')).toHaveLength(5);
    expect(doc.querySelector('svg[role="img"] title')?.textContent).toBe('How a question becomes an answer');
  });
});

describe('pages work under the strict CSP in _headers', () => {
  it.each(PAGES)('%s has no inline script, style element or style attribute, and only https external links', (page) => {
    const html = read(page);
    const doc = parse(html);
    expect(doc.documentElement.getAttribute('lang')).toBe('en');
    for (const s of doc.querySelectorAll('script')) expect(s.getAttribute('src')).toMatch(/^\/[a-z]+\.js$/);
    expect(doc.querySelector('style')).toBeNull();
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\son[a-z]+=/);
    for (const a of doc.querySelectorAll('a[href^="http"]')) expect(a.getAttribute('href')).toMatch(/^https:\/\//);
  });

  it('declares the CSP and the other headers for every asset', () => {
    const headers = read('_headers');
    expect(headers).toContain("script-src 'self'");
    expect(headers).toContain("style-src 'self'");
    expect(headers).toContain("connect-src 'self'");
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).toContain('X-Content-Type-Options: nosniff');
  });

  it('labels the sample dashboard with the exact banner, and keeps /admin out of search engines', () => {
    expect(parse(read('sample-dashboard/index.html')).querySelector('.sample-banner')?.textContent).toBe(
      'Sample data from the evaluation runs — synthetic questions, simulated dates, no visitor data.',
    );
    expect(parse(read('admin/index.html')).querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
  });
});

describe('suggestion chips', () => {
  it('ask their question in the chat', () => {
    document.body.innerHTML = '<button class="chip" data-question="How do goals work?"><span>x</span></button><groundline-chat></groundline-chat>';
    const asked: string[] = [];
    const found = document.querySelector('groundline-chat');
    if (!found) throw new Error('no chat');
    const chat = Object.assign(found, { ask: (_q: string): Promise<void> => Promise.resolve() });
    chat.ask = (q: string) => {
      asked.push(q);
      return Promise.resolve();
    };
    chat.scrollIntoView = () => undefined;
    wireChips(document); // already wired on import; a second call must not double-ask
    document.querySelector<HTMLElement>('.chip span')?.click();
    expect(asked).toEqual(['How do goals work?']);
  });
});

describe('build', () => {
  it(`bundles widget.js under ${String(WIDGET_GZIP_BUDGET / 1024)} KB gzip, with the pages and the sample data`, async () => {
    const { files, widget } = await buildSite();
    expect(widget.gzip).toBeLessThanOrEqual(WIDGET_GZIP_BUDGET);
    const names = files.map((f) => f.file);
    for (const f of ['index.html', 'site.js', 'panel.js', 'panel.css', 'site.css', '_headers', 'favicon.svg', 'admin/index.html', 'sample-dashboard/index.html', 'sample-dashboard/data.json']) {
      expect(names).toContain(f);
    }
  }, 60_000);
});
