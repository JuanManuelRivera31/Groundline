/**
 * Widget palettes: light by default, dark with `data-theme="dark"` on the element.
 * test/contrast.test.ts checks every text pair of both against WCAG AA (4.5:1) and
 * every border or focus ring against 3:1. A deployment can override the CSS custom
 * properties; the built-in palettes are the ones that are verified.
 */
export const PALETTE = {
  ink: '#0c1512',
  muted: '#59655f',
  paper: '#ffffff',
  surface: '#f5f8f6',
  line: '#dfe6e2',
  control: '#717d77',
  accent: '#087552',
  accentInk: '#ffffff',
  accentSoft: '#e4f2eb',
  idkInk: '#7a4800',
  idkBg: '#fdf3e1',
  handoffInk: '#1d4f91',
  handoffBg: '#e9f0fa',
  declinedInk: '#5b3a8c',
  declinedBg: '#f1ecf8',
  // "Busy" and "Please slow down" are temporary states, not errors: the amber status colour, as idk.
  busyInk: '#7a4800',
  busyBg: '#fdf3e1',
  blockedInk: '#3f4750',
  blockedBg: '#eceef0',
  codeBg: '#edf2ef',
} as const;

export type PaletteKey = keyof typeof PALETTE;

/** For dark host pages (the demo page uses it): same roles, light text on near-black green. */
export const DARK_PALETTE: Readonly<Record<PaletteKey, string>> = {
  ink: '#eef4f1',
  muted: '#9db0a7',
  paper: '#0c1612',
  surface: '#13201b',
  line: '#23342d',
  control: '#6b8179',
  accent: '#3fdc98',
  accentInk: '#03130c',
  accentSoft: '#15392a',
  idkInk: '#f6b955',
  idkBg: '#2e2410',
  handoffInk: '#93bdf7',
  handoffBg: '#142338',
  declinedInk: '#cdb1ff',
  declinedBg: '#251b38',
  busyInk: '#f6b955',
  busyBg: '#2e2410',
  blockedInk: '#c5cfd4',
  blockedBg: '#212a2f',
  codeBg: '#08110d',
};

/** [foreground, background, minimum ratio, what it is] */
export const CONTRAST_PAIRS: readonly (readonly [PaletteKey, PaletteKey, number, string])[] = [
  ['ink', 'paper', 4.5, 'body text'],
  ['ink', 'surface', 4.5, 'bot turn text'],
  ['ink', 'accentSoft', 4.5, 'visitor question'],
  ['ink', 'codeBg', 4.5, 'code'],
  ['muted', 'paper', 4.5, 'secondary text'],
  ['muted', 'surface', 4.5, 'source host on a bot turn'],
  ['accent', 'paper', 4.5, 'links'],
  ['accent', 'surface', 4.5, 'citation links on a bot turn'],
  ['accentInk', 'accent', 4.5, 'button text'],
  ['idkInk', 'idkBg', 4.5, '"I don\'t know" label'],
  ['handoffInk', 'handoffBg', 4.5, 'hand-off label'],
  ['declinedInk', 'declinedBg', 4.5, 'declined label'],
  ['busyInk', 'busyBg', 4.5, 'busy label'],
  ['busyInk', 'paper', 4.5, 'over-limit character counter'],
  ['blockedInk', 'blockedBg', 4.5, 'region label'],
  ['control', 'paper', 3, 'text field border'],
  ['accent', 'paper', 3, 'focus ring (the accent)'],
  ['accent', 'surface', 3, 'focus ring on a bot turn'],
  ['accent', 'accentSoft', 3, 'focus ring on the visitor question'],
  ['accent', 'paper', 3, 'launcher button against the page'],
];

/** WCAG 2.x relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
