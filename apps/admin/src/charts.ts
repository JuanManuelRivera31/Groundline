import { integer, percent, shortDay, STATUS_COLORS, statusLabel } from './format.ts';
import { STATUSES, type DayRow } from './source.ts';

const SVG = 'http://www.w3.org/2000/svg';
const GRID = '#e3e6e8';
const AXIS_TEXT = '#57606a';
const SURFACE = '#ffffff';
const LINE = '#1f5f4a';

function svgEl<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = doc.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** Round tick step: 1, 2 or 5 × 10^k, giving at most `count` intervals. */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/** Top-rounded bar (4 px radius at the data end, square at the baseline). */
function barPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

interface Frame {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

function frame(width: number): Frame {
  return { width, height: 220, left: 40, right: 12, top: 12, bottom: 28 };
}

function xLabels(doc: Document, svg: SVGSVGElement, f: Frame, days: readonly DayRow[], band: number): void {
  const every = Math.max(1, Math.ceil(52 / band));
  days.forEach((d, i) => {
    if (i % every !== 0 && i !== days.length - 1) return;
    if (i !== days.length - 1 && days.length - 1 - i < every) return;
    const t = svgEl(doc, 'text', { x: f.left + band * i + band / 2, y: f.height - 8, 'text-anchor': 'middle', 'font-size': 12, fill: AXIS_TEXT });
    t.textContent = shortDay(d.day);
    svg.appendChild(t);
  });
}

function yAxis(doc: Document, svg: SVGSVGElement, f: Frame, ticks: readonly number[], scale: (v: number) => number, label: (v: number) => string): void {
  for (const v of ticks) {
    const y = scale(v);
    svg.appendChild(svgEl(doc, 'line', { x1: f.left, x2: f.width - f.right, y1: y, y2: y, stroke: GRID, 'stroke-width': 1, 'shape-rendering': 'crispEdges' }));
    const t = svgEl(doc, 'text', { x: f.left - 6, y: y + 4, 'text-anchor': 'end', 'font-size': 12, fill: AXIS_TEXT });
    t.textContent = label(v);
    svg.appendChild(t);
  }
}

/** Positions the shared tooltip next to the pointer, inside the chart box. */
function tooltipFor(box: HTMLElement): { show: (x: number, rows: readonly (readonly [string | null, string])[], title: string) => void; hide: () => void } {
  const doc = box.ownerDocument;
  const tip = doc.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  box.appendChild(tip);
  return {
    show: (x, rows, title) => {
      tip.replaceChildren();
      const h = doc.createElement('strong');
      h.textContent = title;
      tip.appendChild(h);
      for (const [color, text] of rows) {
        const row = doc.createElement('span');
        if (color) {
          const sw = doc.createElement('i');
          sw.className = 'swatch';
          sw.style.setProperty('--swatch', color);
          row.appendChild(sw);
        }
        row.appendChild(doc.createTextNode(text));
        tip.appendChild(row);
      }
      tip.hidden = false;
      const max = box.clientWidth - tip.offsetWidth - 4;
      tip.style.setProperty('--tip-x', `${String(Math.max(4, Math.min(max, x + 12)))}px`);
    },
    hide: () => {
      tip.hidden = true;
    },
  };
}

/** Stacked columns: conversations per day by status. Legend above; the daily table is the text equivalent. */
export function statusChart(doc: Document, days: readonly DayRow[], width: number): HTMLElement {
  const box = doc.createElement('div');
  box.className = 'chart';
  const present = STATUSES.filter((s) => days.some((d) => (d.by_status[s] ?? 0) > 0));
  const legend = doc.createElement('ul');
  legend.className = 'legend';
  for (const s of present) {
    const li = doc.createElement('li');
    const sw = doc.createElement('i');
    sw.className = 'swatch';
    sw.style.setProperty('--swatch', STATUS_COLORS[s]);
    li.append(sw, doc.createTextNode(statusLabel(s)));
    legend.appendChild(li);
  }
  box.appendChild(legend);

  const f = frame(width);
  const svg = svgEl(doc, 'svg', { viewBox: `0 0 ${String(f.width)} ${String(f.height)}`, width: f.width, height: f.height, role: 'img' });
  svg.setAttribute('aria-label', `Conversations per day by status, ${String(days.length)} days. The table below lists the values.`);
  const ticks = niceTicks(Math.max(1, ...days.map((d) => d.conversations)));
  const top = ticks.at(-1) ?? 1;
  const plotH = f.height - f.top - f.bottom;
  const scale = (v: number): number => f.top + plotH - (v / top) * plotH;
  yAxis(doc, svg, f, ticks, scale, integer);
  const band = (f.width - f.left - f.right) / Math.max(1, days.length);
  const barW = Math.min(24, band * 0.6);
  const tip = tooltipFor(box);

  days.forEach((d, i) => {
    const x = f.left + band * i + (band - barW) / 2;
    let acc = 0;
    const segments = STATUSES.filter((s) => (d.by_status[s] ?? 0) > 0);
    segments.forEach((s, k) => {
      const n = d.by_status[s] ?? 0;
      const y0 = scale(acc);
      const y1 = scale(acc + n);
      acc += n;
      // 2 px surface gap between stacked segments.
      const h = Math.max(1, y0 - y1 - (k < segments.length - 1 ? 2 : 0));
      const isTop = k === segments.length - 1;
      const yTop = y0 - h;
      svg.appendChild(
        isTop
          ? svgEl(doc, 'path', { d: barPath(x, yTop, barW, h, 4), fill: STATUS_COLORS[s] })
          : svgEl(doc, 'rect', { x, y: yTop, width: barW, height: h, fill: STATUS_COLORS[s] }),
      );
    });
    const hit = svgEl(doc, 'rect', { x: f.left + band * i, y: f.top, width: band, height: plotH, fill: 'transparent' });
    hit.addEventListener('mouseenter', () => {
      tip.show(
        f.left + band * i + band / 2,
        segments
          .slice()
          .reverse()
          .map((s) => [STATUS_COLORS[s], `${statusLabel(s)}: ${integer(d.by_status[s] ?? 0)}`] as const),
        `${shortDay(d.day)} · ${integer(d.conversations)} conversations`,
      );
    });
    hit.addEventListener('mouseleave', tip.hide);
    svg.appendChild(hit);
  });
  xLabels(doc, svg, f, days, band);
  box.insertBefore(svg, legend.nextSibling);
  return box;
}

/** Availability per day (0–100%) with the 95% target; a day with no model-eligible conversation is a gap. */
export function availabilityChart(doc: Document, days: readonly DayRow[], width: number): HTMLElement {
  const box = doc.createElement('div');
  box.className = 'chart';
  const f = frame(width);
  const svg = svgEl(doc, 'svg', { viewBox: `0 0 ${String(f.width)} ${String(f.height)}`, width: f.width, height: f.height, role: 'img' });
  svg.setAttribute('aria-label', 'Availability per day against the 95% target. The table below lists the values.');
  const plotH = f.height - f.top - f.bottom;
  const scale = (v: number): number => f.top + plotH - v * plotH;
  yAxis(doc, svg, f, [0, 0.25, 0.5, 0.75, 1], scale, (v) => percent(v));
  const band = (f.width - f.left - f.right) / Math.max(1, days.length);
  const xAt = (i: number): number => f.left + band * i + band / 2;

  const target = scale(0.95);
  svg.appendChild(svgEl(doc, 'line', { x1: f.left, x2: f.width - f.right, y1: target, y2: target, stroke: '#8c2b1d', 'stroke-width': 1, 'shape-rendering': 'crispEdges' }));
  // Below the line, at the right: the points above 95% never cover it.
  const tl = svgEl(doc, 'text', { x: f.width - f.right, y: target + 15, 'text-anchor': 'end', 'font-size': 12, fill: '#8c2b1d' });
  tl.textContent = 'Target 95%';
  svg.appendChild(tl);

  let path = '';
  let pen = false;
  days.forEach((d, i) => {
    if (d.availability === null) {
      pen = false;
      return;
    }
    path += `${pen ? 'L' : 'M'}${String(xAt(i))},${String(scale(d.availability))}`;
    pen = true;
  });
  if (path) svg.appendChild(svgEl(doc, 'path', { d: path, fill: 'none', stroke: LINE, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  const tip = tooltipFor(box);
  days.forEach((d, i) => {
    if (d.availability !== null) {
      svg.appendChild(svgEl(doc, 'circle', { cx: xAt(i), cy: scale(d.availability), r: 4, fill: LINE, stroke: SURFACE, 'stroke-width': 2 }));
    }
    const hit = svgEl(doc, 'rect', { x: f.left + band * i, y: f.top, width: band, height: plotH, fill: 'transparent' });
    hit.addEventListener('mouseenter', () => {
      tip.show(
        xAt(i),
        [[null, d.availability === null ? 'No model-eligible conversations' : `${percent(d.availability, 1)} (${integer(d.unavailable)} unavailable of ${integer(d.model_eligible)})`]],
        shortDay(d.day),
      );
    });
    hit.addEventListener('mouseleave', tip.hide);
    svg.appendChild(hit);
  });
  xLabels(doc, svg, f, days, band);
  box.insertBefore(svg, box.firstChild);
  return box;
}
