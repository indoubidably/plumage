/*
 * PlumAge — Doctor summary charts, drawn once for both outputs.
 *
 * Each chart draws through a "painter" with the same small API as PdfDoc (rect, line, polyline, polygon,
 * circle, text; points, origin top left). SvgPainter builds the on-screen/print preview; PdfDoc writes
 * the file; NullPainter just measures. So the preview and the PDF can't drift apart.
 *
 * The report is always on paper colours (white, ink, plum, coral), in light and dark mode alike, so the
 * colours are fixed here rather than CSS tokens. Severity is always readable from numbers or shape too,
 * so it survives black-and-white printing.
 */
import { textWidth, fit } from './pdf.js';
import { IS_BLEEDING, SCALE } from './entry.js';
import { fmtShort, fmtMD } from './summary-data.js';

export const PAPER = Object.freeze({
  ink: '#2A1E24', muted: '#5E4D56', line: '#E8DAD5', lineStrong: '#CDB8B3', edge: '#8C7680',
  plum: '#5B1F4A', coral: '#D96F6A', coralText: '#A8433F', white: '#FFFFFF',
  levels: ['#F2C9C4', '#ECB3AA', '#D96F6A', '#B54A57', '#86304F', '#5B1F4A'], // rating-bar colours, 1–6
  levelInk: '#3D1235', levelCream: '#FFFBF8',                                 // numbers on 1–3 / 4–6
  bleed: { spotting: '#F2C9C4', light: '#ECB3AA', medium: '#D96F6A', heavy: '#86304F' },
  bleedShade: '#F7E1DD',
  series: ['#5B1F4A', '#D96F6A', '#2F7F7A'],
});
/** Line styles for the top-3 chart: solid, dashed, dotted (readable in black and white). */
export const SERIES_STYLE = [
  { name: 'solid', dash: null, cap: 0 },
  { name: 'dashed', dash: [4, 2.5], cap: 0 },
  { name: 'dotted', dash: [0.1, 2.4], cap: 1 },
];
export const CHART_FONT = 7.5; // smallest text in the charts, in points

/* ---------- Painters ---------- */
export class NullPainter {
  rect() {} line() {} polyline() {} polygon() {} circle() {} text() {}
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const FONT_CSS = {
  regular: ['Helvetica, Arial, sans-serif', '400'], bold: ['Helvetica, Arial, sans-serif', '700'],
  serif: ['"Times New Roman", Times, serif', '400'], serifBold: ['"Times New Roman", Times, serif', '700'],
};
export class SvgPainter {
  constructor(width, height) {
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.svg.setAttribute('width', width);
    this.svg.setAttribute('height', height);
  }
  _el(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
    this.svg.append(el);
    return el;
  }
  _stroke({ stroke, lineWidth = 0.75, dash, cap = 0, join = 0 }) {
    return stroke ? { stroke, 'stroke-width': lineWidth, 'stroke-dasharray': dash ? dash.join(' ') : null,
      'stroke-linecap': cap === 1 ? 'round' : 'butt', 'stroke-linejoin': join === 1 ? 'round' : 'miter' } : {};
  }
  rect(x, y, w, h, o = {}) { this._el('rect', { x, y, width: w, height: h, fill: o.fill || 'none', ...this._stroke(o) }); }
  line(x1, y1, x2, y2, o = {}) { this._el('line', { x1, y1, x2, y2, ...this._stroke({ stroke: '#000', ...o }) }); }
  polyline(pts, o = {}) { this._el('polyline', { points: pts.map((p) => p.join(',')).join(' '), fill: 'none', ...this._stroke({ stroke: '#000', ...o }) }); }
  polygon(pts, o = {}) { this._el('polygon', { points: pts.map((p) => p.join(',')).join(' '), fill: o.fill || 'none', ...this._stroke(o) }); }
  circle(cx, cy, r, o = {}) { this._el('circle', { cx, cy, r, fill: o.fill || 'none', ...this._stroke(o) }); }
  text(str, x, y, { font = 'regular', size = 10, color = PAPER.ink, anchor = 'start' } = {}) {
    if (str == null || str === '') return;
    const [family, weight] = FONT_CSS[font];
    const t = this._el('text', { x, y, 'font-family': family, 'font-weight': weight, 'font-size': size, fill: color, 'text-anchor': anchor });
    t.textContent = str;
  }
}

/* ---------- Helpers ---------- */
const levelIndex = (v) => Math.min(6, Math.max(1, Math.round(v))) - 1;
const numText = (v) => (Number.isInteger(v) ? String(v) : String(v));
/** Picks every k-th label so labels of the given width don't collide. */
function labelStep(colW, labelW) { return Math.max(1, Math.ceil((labelW + 3) / colW)); }

/* ---------- Grid (heatmap and by-cycle-day tables) ---------- */
/**
 * columns: [{ label, top? }]   label = under-row text (day number, date or cycle day); top = optional upper label
 * rows:    [{ name, cells: [value | null] }]
 * bleeding: [value | null] | null
 * Returns the height used.
 */
export function drawGrid(p, { columns, rows, bleeding = null, x, y, width, labelW = 118, cellH = 12 }) {
  const fs = CHART_FONT;
  const n = columns.length;
  const colW = (width - labelW) / n;
  const hasTop = columns.some((c) => c.top);
  let cy = y;
  if (hasTop) {
    let lastEnd = -Infinity;
    columns.forEach((c, i) => {
      if (!c.top) return;
      const cx = x + labelW + i * colW;
      if (cx < lastEnd) return;
      p.text(c.top, cx + 0.5, cy + fs, { font: 'bold', size: fs, color: PAPER.ink });
      lastEnd = cx + textWidth(c.top, 'bold', fs) + 4;
    });
    cy += fs + 3;
  }
  const widest = Math.max(...columns.map((c) => textWidth(c.label, 'regular', fs)));
  const step = labelStep(colW, widest);
  columns.forEach((c, i) => {
    if (i % step && i !== n - 1) return;
    if (i === n - 1 && i % step && (i % step) * colW < widest + 3) return;
    p.text(c.label, x + labelW + (i + 0.5) * colW, cy + fs, { size: fs, color: PAPER.muted, anchor: 'middle' });
  });
  cy += fs + 4;
  const nameText = (name, yy, bold = false) => p.text(fit(name, bold ? 'bold' : 'regular', fs, labelW - 6), x, yy + cellH / 2 + fs * 0.35,
    { font: bold ? 'bold' : 'regular', size: fs, color: PAPER.ink });

  if (bleeding) {
    nameText('Bleeding', cy, true);
    bleeding.forEach((b, i) => {
      if (!IS_BLEEDING(b)) return;
      const cx = x + labelW + (i + 0.5) * colW, mid = cy + cellH / 2;
      const max = Math.min(colW, cellH) / 2 - 0.4;
      const r = Math.min(max, { spotting: 1.6, light: 2.2, medium: 3.2, heavy: 4.4 }[b]);
      if (b === 'spotting') p.circle(cx, mid, r, { fill: PAPER.bleed.spotting, stroke: PAPER.edge, lineWidth: 0.6 });
      else p.circle(cx, mid, r, { fill: PAPER.bleed[b] });
    });
    cy += cellH;
    p.line(x, cy + 1, x + width, cy + 1, { stroke: PAPER.line, lineWidth: 0.6 });
    cy += 3;
  }
  const showNumbers = colW >= 7.5;
  for (const row of rows) {
    nameText(row.name, cy);
    row.cells.forEach((v, i) => {
      const cx = x + labelW + i * colW;
      const inset = Math.min(0.6, colW * 0.08);
      if (v == null) {
        p.rect(cx + inset + 0.25, cy + 0.85, colW - 2 * inset - 0.5, cellH - 1.7, { stroke: PAPER.lineStrong, lineWidth: 0.5 });
        return;
      }
      const li = levelIndex(v);
      p.rect(cx + inset, cy + 0.6, colW - 2 * inset, cellH - 1.2, { fill: PAPER.levels[li] });
      if (showNumbers) {
        const t = numText(v);
        const size = textWidth(t, 'bold', fs) > colW - 1 ? fs * 0.85 : fs;
        p.text(t, cx + colW / 2, cy + cellH / 2 + size * 0.36, { font: 'bold', size, color: li < 3 ? PAPER.levelInk : PAPER.levelCream, anchor: 'middle' });
      }
    });
    cy += cellH;
  }
  return cy - y;
}

/** Heatmap columns from the model: day numbers with month names, or week start dates. */
export function heatColumns(heat) {
  return heat.columns.map((c, i) => (heat.weekly
    ? { label: fmtMD(c.from), top: i === 0 || c.from.slice(5, 7) !== heat.columns[i - 1].from.slice(5, 7) ? fmtShort(c.from).split(' ')[0] : null }
    : { label: String(Number(c.from.slice(8))), top: i === 0 || c.from.endsWith('-01') ? fmtShort(c.from).split(' ')[0] : null }));
}

/** By-cycle-day columns: cycle day numbers, with the date every 7 days. */
export function cycleDayColumns(days) {
  return days.map((d, i) => ({ label: String(d.cycleDay), top: i === 0 || d.cycleDay % 7 === 1 ? fmtMD(d.date) : null }));
}

/** The colour key for the heatmap: six numbered swatches, Not rated, four bleeding markers. Returns height. */
export function drawHeatKey(p, { x, y, width }) {
  const fs = CHART_FONT, sw = 10, gap = 10;
  let cx = x, cy = y;
  const item = (draw, label) => {
    const w = sw + 4 + textWidth(label, 'regular', fs);
    if (cx + w > x + width) { cx = x; cy += sw + 5; }
    draw(cx, cy);
    p.text(label, cx + sw + 4, cy + sw / 2 + fs * 0.36, { size: fs, color: PAPER.ink });
    cx += w + gap;
  };
  SCALE.forEach((s, i) => item((ax, ay) => {
    p.rect(ax, ay, sw, sw, { fill: PAPER.levels[i] });
    p.text(String(s.value), ax + sw / 2, ay + sw / 2 + fs * 0.36, { font: 'bold', size: fs, color: i < 3 ? PAPER.levelInk : PAPER.levelCream, anchor: 'middle' });
  }, s.label));
  item((ax, ay) => p.rect(ax + 0.25, ay + 0.25, sw - 0.5, sw - 0.5, { stroke: PAPER.lineStrong, lineWidth: 0.5 }), 'Not rated');
  cx = x; cy += sw + 5;
  for (const [b, label] of [['spotting', 'Spotting'], ['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']]) {
    item((ax, ay) => {
      const r = { spotting: 1.6, light: 2.2, medium: 3.2, heavy: 4.4 }[b];
      if (b === 'spotting') p.circle(ax + sw / 2, ay + sw / 2, r, { fill: PAPER.bleed.spotting, stroke: PAPER.edge, lineWidth: 0.6 });
      else p.circle(ax + sw / 2, ay + sw / 2, r, { fill: PAPER.bleed[b] });
    }, label);
  }
  return cy + sw - y;
}

/* ---------- Line chart of the top symptoms ---------- */
/** series: [{ name, points: [{ i, v }] }]; bleeding: value per day. Returns height. */
export function drawLines(p, { dayKeys, series, bleeding, x, y, width, height = 150 }) {
  const fs = CHART_FONT;
  const m = { left: 14, right: 4, top: 4, bottom: fs + 6 };
  const pw = width - m.left - m.right, ph = height - m.top - m.bottom;
  const n = dayKeys.length;
  const step = pw / n;
  const xi = (i) => x + m.left + (i + 0.5) * step;
  const yv = (v) => y + m.top + ((6 - v) / 5) * ph;
  bleeding.forEach((b, i) => { if (IS_BLEEDING(b)) p.rect(x + m.left + i * step, y + m.top, step + 0.3, ph, { fill: PAPER.bleedShade }); });
  for (let v = 1; v <= 6; v++) {
    p.line(x + m.left, yv(v), x + width - m.right, yv(v), { stroke: v === 1 ? PAPER.lineStrong : PAPER.line, lineWidth: 0.5 });
    p.text(String(v), x + m.left - 5, yv(v) + fs * 0.36, { size: fs, color: PAPER.muted, anchor: 'end' });
  }
  // x labels: first, last and evenly between, never colliding
  const lw = textWidth('Mmm 30', 'regular', fs) + 8;
  const count = Math.max(2, Math.min(n, Math.floor(pw / lw)));
  const ticks = [...new Set(Array.from({ length: count }, (_, k) => Math.round((k * (n - 1)) / Math.max(1, count - 1))))];
  ticks.forEach((i, k) => p.text(fmtShort(dayKeys[i]), xi(i), y + height - 1,
    { size: fs, color: PAPER.muted, anchor: ticks.length > 1 && k === 0 ? 'start' : k === ticks.length - 1 && ticks.length > 1 ? 'end' : 'middle' }));
  series.forEach((s, si) => {
    const style = SERIES_STYLE[si];
    const color = PAPER.series[si];
    const byI = new Map(s.points.map((pt) => [pt.i, pt.v]));
    let runPts = [];
    const flush = () => {
      if (runPts.length > 1) p.polyline(runPts, { stroke: color, lineWidth: si === 2 ? 1.8 : 1.4, dash: style.dash, cap: style.cap, join: 1 });
      else if (runPts.length === 1) p.circle(runPts[0][0], runPts[0][1], 1.9, { fill: color });
      runPts = [];
    };
    for (let i = 0; i < n; i++) {
      if (byI.has(i)) runPts.push([xi(i), yv(byI.get(i))]);
      else flush();
    }
    flush();
  });
  return height;
}

/** A short line sample in a series' colour and style (legends). */
export function drawSample(p, si, x, y, w = 22) {
  const style = SERIES_STYLE[si];
  p.line(x, y, x + w, y, { stroke: PAPER.series[si], lineWidth: si === 2 ? 1.8 : 1.4, dash: style.dash, cap: style.cap });
}

/* ---------- Bleeding strip ---------- */
/** One column per day; bar height grows with flow (so it reads without colour); coral marks at period starts. */
export function drawBleedStrip(p, { dayKeys, values, startIdx, x, y, width }) {
  const fs = CHART_FONT;
  const n = dayKeys.length;
  const step = width / n;
  const markH = 6, barH = 18;
  const base = y + markH + barH;
  startIdx.forEach((i) => {
    const cx = x + (i + 0.5) * step;
    p.polygon([[cx - 3, y], [cx + 3, y], [cx, y + markH - 1]], { fill: PAPER.coral });
  });
  values.forEach((b, i) => {
    if (!IS_BLEEDING(b)) return;
    const h = barH * { spotting: 0.25, light: 0.5, medium: 0.75, heavy: 1 }[b];
    const w = Math.max(0.8, step - Math.min(0.8, step * 0.2));
    if (b === 'spotting') p.rect(x + i * step + 0.25, base - h, w - 0.5, h - 0.25, { fill: PAPER.bleed.spotting, stroke: PAPER.edge, lineWidth: 0.4 });
    else p.rect(x + i * step, base - h, w, h, { fill: PAPER.bleed[b] });
  });
  p.line(x, base + 0.5, x + width, base + 0.5, { stroke: PAPER.lineStrong, lineWidth: 0.6 });
  // Month labels at the first day and each 1st, without collisions
  let lastEnd = -Infinity;
  dayKeys.forEach((d, i) => {
    if (i !== 0 && !d.endsWith('-01')) return;
    const label = i === 0 ? fmtShort(d) : fmtShort(d).split(' ')[0];
    const lx = x + i * step;
    if (lx < lastEnd) return;
    p.line(lx, base + 0.5, lx, base + 3.5, { stroke: PAPER.lineStrong, lineWidth: 0.6 });
    p.text(label, lx, base + 4 + fs, { size: fs, color: PAPER.muted });
    lastEnd = lx + textWidth(label, 'regular', fs) + 6;
  });
  const last = dayKeys.at(-1);
  const endLabel = fmtShort(last);
  if (x + width - textWidth(endLabel, 'regular', fs) > lastEnd) p.text(endLabel, x + width, base + 4 + fs, { size: fs, color: PAPER.muted, anchor: 'end' });
  return markH + barH + 5 + fs;
}

/** Legend for the bleeding strip (shape + words). Returns height. */
export function drawBleedLegend(p, { x, y }) {
  const fs = CHART_FONT;
  let cx = x;
  for (const [b, label, h] of [['spotting', 'Spotting', 0.25], ['light', 'Light', 0.5], ['medium', 'Medium', 0.75], ['heavy', 'Heavy', 1]]) {
    const bh = 9 * h;
    if (b === 'spotting') p.rect(cx, y + 9 - bh, 5, bh, { fill: PAPER.bleed.spotting, stroke: PAPER.edge, lineWidth: 0.4 });
    else p.rect(cx, y + 9 - bh, 5, bh, { fill: PAPER.bleed[b] });
    p.text(label, cx + 8, y + 8, { size: fs, color: PAPER.ink });
    cx += 8 + textWidth(label, 'regular', fs) + 12;
  }
  p.polygon([[cx, y + 2], [cx + 6, y + 2], [cx + 3, y + 7]], { fill: PAPER.coral });
  p.text('Period start', cx + 9, y + 8, { size: fs, color: PAPER.ink });
  return 11;
}
