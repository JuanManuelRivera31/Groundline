import { describe, expect, it } from 'vitest';
import { CONTRAST_PAIRS, contrastRatio, PALETTE } from '../src/tokens.ts';

describe('widget palette (WCAG 2.x AA)', () => {
  it('matches the known reference ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it.each(CONTRAST_PAIRS)('%s on %s reaches %s:1 (%s)', (fg, bg, min) => {
    expect(contrastRatio(PALETTE[fg], PALETTE[bg])).toBeGreaterThanOrEqual(min);
  });
});
