import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@groundline/widget/tokens';

const pub = join(import.meta.dirname, '..', 'public');
const css = readFileSync(join(pub, 'site.css'), 'utf8');

/** The `:root { … }` token block of site.css, and the hex colours it declares. */
const rootBlock = /:root \{([^}]*)\}/.exec(css)?.[1] ?? '';
const TOKENS = Object.fromEntries([...rootBlock.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1] ?? '', m[2] ?? '']));

/** [foreground, background, minimum ratio, what it is]: WCAG 2.2 AA, 1.4.3 for text and 1.4.11 for non-text. */
const PAIRS: readonly (readonly [string, string, number, string])[] = [
  ['ink', 'bg', 4.5, 'body text'],
  ['ink', 'bg-2', 4.5, 'body text on a band'],
  ['ink', 'surface', 4.5, 'card text'],
  ['ink', 'surface-2', 4.5, 'chip text on hover'],
  ['ink', 'brand-tint', 4.5, '"With Groundline" cells'],
  ['white', 'bg', 4.5, 'headings'],
  ['white', 'bg-2', 4.5, 'headings on a band'],
  ['white', 'surface', 4.5, 'card headings and figures'],
  ['ink-2', 'bg', 4.5, 'secondary text'],
  ['ink-2', 'bg-2', 4.5, 'secondary text on a band'],
  ['ink-2', 'surface', 4.5, 'secondary text in cards'],
  ['muted', 'bg', 4.5, 'tertiary text'],
  ['muted', 'bg-2', 4.5, 'footer text'],
  ['muted', 'surface', 4.5, 'card notes, table headers'],
  ['brand', 'bg', 4.5, 'links, eyebrow and kickers'],
  ['brand', 'bg-2', 4.5, 'links and kickers on a band'],
  ['brand', 'surface', 4.5, 'chip labels, step numbers'],
  ['brand', 'surface-2', 4.5, 'chip labels on hover'],
  ['brand', 'brand-tint', 4.5, 'price chips and table header'],
  ['brand-ink', 'brand', 4.5, 'primary button text'],
  ['brand-ink', 'brand-hover', 4.5, 'primary button text on hover'],
  ['ok', 'ok-bg', 4.5, '"met" status'],
  ['warn', 'warn-bg', 4.5, '"missed" status'],
  ['warn', 'surface', 3, 'limitation markers'],
  ['brand', 'brand-tint', 3, 'step icons'],
  ['focus', 'bg', 3, 'focus ring'],
  ['focus', 'bg-2', 3, 'focus ring on a band'],
  ['focus', 'surface', 3, 'focus ring in a card'],
];

describe('demo page palette (WCAG 2.2 AA)', () => {
  it('reads the colour tokens from site.css', () => {
    expect(Object.keys(TOKENS).length).toBeGreaterThanOrEqual(18);
    for (const [fg, bg] of PAIRS) {
      expect(TOKENS[fg], fg).toMatch(/^#[0-9a-f]{6}$/);
      expect(TOKENS[bg], bg).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it.each(PAIRS)('%s on %s reaches %s:1 (%s)', (fg, bg, min) => {
    expect(contrastRatio(TOKENS[fg] ?? '', TOKENS[bg] ?? '')).toBeGreaterThanOrEqual(min);
  });

  it('declares no hex colour outside the token block, so every colour on the page is a checked token', () => {
    const outside = css.replace(rootBlock, '');
    expect(outside.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([]);
    expect(readFileSync(join(pub, 'og/og.css'), 'utf8').match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([]);
  });

  it('uses translucent colours only for shadows, glows, the grid and hover tints', () => {
    for (const line of css.split('\n').filter((l) => l.includes('rgba('))) {
      expect(line).toMatch(/box-shadow|background|radial-gradient|linear-gradient|border-color/);
    }
  });
});
