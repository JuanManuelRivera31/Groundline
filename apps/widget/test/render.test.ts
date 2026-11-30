// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { renderAnswer, shortUrl, type CitationTarget } from '../src/render.ts';

function html(text: string, cites: ReadonlyMap<number, CitationTarget> = new Map()): HTMLElement {
  const div = document.createElement('div');
  div.appendChild(renderAnswer(document, text, cites));
  return div;
}

const CITES = new Map<number, CitationTarget>([[1, { n: 1, url: 'https://plausible.io/docs/excluding', title: 'Excluding your own visits' }]]);

describe('renderAnswer', () => {
  it('turns [n] into a link to the cited source with an accessible name', () => {
    const div = html('Use the extension [1].', CITES);
    const a = div.querySelector('a.cite');
    expect(a?.getAttribute('href')).toBe('https://plausible.io/docs/excluding');
    expect(a?.textContent).toBe('[1]');
    expect(a?.getAttribute('aria-label')).toBe('Source 1: Excluding your own visits');
    expect(a?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a?.getAttribute('target')).toBe('_blank');
  });

  it('leaves a marker without a source as text', () => {
    const div = html('Reset [your domain] stats [3].', CITES);
    expect(div.querySelector('a')).toBeNull();
    expect(div.textContent).toBe('Reset [your domain] stats [3].');
  });

  it('renders paragraphs, numbered lists (keeping their start), bullets, code and bold', () => {
    const div = html('Intro **bold** and `code`.\n\n1. one\n2. two\n\nBetween\n3. three\n\n- a\n- b\n\n```js\nplausible("pageview")\n```');
    expect(div.querySelectorAll('p')).toHaveLength(2);
    const ols = div.querySelectorAll('ol');
    expect(ols).toHaveLength(2);
    expect(ols[1]?.getAttribute('start')).toBe('3');
    expect(div.querySelectorAll('ul > li')).toHaveLength(2);
    expect(div.querySelector('strong')?.textContent).toBe('bold');
    expect(div.querySelector('p code')?.textContent).toBe('code');
    expect(div.querySelector('pre code')?.textContent).toBe('plausible("pageview")');
  });

  it('never parses text as HTML', () => {
    const div = html('<img src=x onerror="alert(1)"><script>alert(2)</script> **<b>x</b>**');
    expect(div.querySelector('img, script, b')).toBeNull();
    expect(div.textContent).toContain('<script>alert(2)</script>');
  });

  it('links only http(s) URLs', () => {
    const div = html('See [docs](https://plausible.io/docs) and [bad](javascript:alert(1)) or https://plausible.io/docs/goal-conversions.');
    const hrefs = [...div.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://plausible.io/docs', 'https://plausible.io/docs/goal-conversions']);
    expect(div.textContent).toContain('[bad](javascript:alert(1))');
  });
});

describe('shortUrl', () => {
  it('keeps host and path only', () => {
    expect(shortUrl('https://plausible.io/docs/excluding#anchor')).toBe('plausible.io/docs/excluding');
  });
});
