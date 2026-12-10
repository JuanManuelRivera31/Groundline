import { describe, expect, it } from 'vitest';
import { CONTRAST_PAIRS, contrastRatio, DARK_PALETTE, PALETTE } from '../src/tokens.ts';

describe('widget palette (WCAG 2.x AA)', () => {
  it('matches the known reference ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it.each(CONTRAST_PAIRS)('%s on %s reaches %s:1 (%s)', (fg, bg, min) => {
    expect(contrastRatio(PALETTE[fg], PALETTE[bg])).toBeGreaterThanOrEqual(min);
  });

  it.each(CONTRAST_PAIRS)('dark theme: %s on %s reaches %s:1 (%s)', (fg, bg, min) => {
    expect(contrastRatio(DARK_PALETTE[fg], DARK_PALETTE[bg])).toBeGreaterThanOrEqual(min);
  });

  it('the dark palette defines every role of the light one', () => {
    expect(Object.keys(DARK_PALETTE).sort()).toEqual(Object.keys(PALETTE).sort());
  });
});
