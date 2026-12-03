/*
 * PlumAge — Doctor summary as a PDF (US Letter). Lays out the model from summary-data.js with the
 * charts from summary-draw.js; pages break as needed and every page gets the footer.
 * Print sizes are in points: body 9.5pt, tables 8.5pt, charts and footer 7.5pt at the smallest.
 */
import { PdfDoc, wrap, textWidth } from './pdf.js';
import {
  headerLines, SCALE_LINE, levelCell, topSentence, heatSentence, bleedSentences, cycleRows, medLine, medTitle, medTimesText,
  footerText, DISCLAIMER, fmtDate, fmtShort, PRESENT_MIN, CYCLE_DAY_COLUMNS, balancedChunks,
} from './summary-data.js';
import {
  PAPER, drawGrid, heatColumns, cycleDayColumns, drawHeatKey, drawLines, drawSample, drawBleedStrip, drawBleedLegend, CHART_FONT,
} from './summary-draw.js';

const PAGE_W = 612, PAGE_H = 792, MARGIN = 48, CONTENT_W = PAGE_W - 2 * MARGIN;
const BOTTOM = PAGE_H - 62; // content stops here; the footer sits below
export const LABEL_W = 104;  // symptom-name column in grids

/**
 * @param m     the report model (buildSummary)
 * @param logo  optional { bytes, width, height } JPEG of the wordmark
 * @returns Uint8Array
 */
export function makeSummaryPdf(m, { logo } = {}) {
  const doc = new PdfDoc({ width: PAGE_W, height: PAGE_H, title: `Symptom summary${m.profile.name ? ` – ${m.profile.name}` : ''}`, author: m.profile.name });
  const logoId = logo ? doc.addJpeg(logo.bytes, logo.width, logo.height) : null;
  let y = 0;
  const newPage = () => { doc.addPage(); y = MARGIN; };
  const ensure = (h) => { if (y + h > BOTTOM) newPage(); };
  newPage();

  /* ---- Text helpers ---- */
  const para = (text, { size = 9.5, font = 'regular', color = PAPER.ink, x = MARGIN, width = CONTENT_W, after = 4 } = {}) => {
    const lh = size * 1.38;
    for (const line of wrap(text, font, size, width)) {
      ensure(lh);
      doc.text(line, x, y + size, { font, size, color });
      y += lh;
    }
    y += after;
  };
  const heading = (text) => {
    ensure(60); // keep a heading with at least a little of what follows
    y += 12;
    doc.text(text, MARGIN, y + 13, { font: 'serif', size: 14, color: PAPER.plum });
    y += 18;
    doc.line(MARGIN, y, MARGIN + CONTENT_W, y, { stroke: PAPER.line, lineWidth: 0.6 });
    y += 8;
  };
  const subheading = (text) => {
    ensure(40);
    y += 4;
    doc.text(text, MARGIN, y + 9.5, { font: 'bold', size: 9.5, color: PAPER.ink });
    y += 15;
  };
  /** cols: [{ label, w (fraction), align }]; rows: [[string]]. Header repeats after a page break. */
  const table = (cols, rows, { size = 8.5 } = {}) => {
    const widths = cols.map((c) => c.w * CONTENT_W);
    const lh = size * 1.3, pad = 3;
    const header = () => {
      const lines = cols.map((c, i) => wrap(c.label, 'bold', size, widths[i] - 2 * pad));
      const h = Math.max(...lines.map((l) => l.length)) * lh + 2 * pad;
      let cx = MARGIN;
      lines.forEach((ls, i) => {
        ls.forEach((t, k) => doc.text(t, cols[i].align === 'end' ? cx + widths[i] - pad : cx + pad, y + pad + size + k * lh,
          { font: 'bold', size, color: PAPER.muted, anchor: cols[i].align === 'end' ? 'end' : 'start' }));
        cx += widths[i];
      });
      y += h;
      doc.line(MARGIN, y, MARGIN + CONTENT_W, y, { stroke: PAPER.lineStrong, lineWidth: 0.8 });
    };
    ensure(lh * 3 + 12);
    header();
    for (const row of rows) {
      const lines = row.map((cell, i) => wrap(cell ?? '', i === 0 ? 'bold' : 'regular', size, widths[i] - 2 * pad));
      const h = Math.max(...lines.map((l) => l.length)) * lh + 2 * pad;
      if (y + h > BOTTOM) { newPage(); header(); }
      let cx = MARGIN;
      lines.forEach((ls, i) => {
        ls.forEach((t, k) => doc.text(t, cols[i].align === 'end' ? cx + widths[i] - pad : cx + pad, y + pad + size + k * lh,
          { font: i === 0 ? 'bold' : 'regular', size, color: PAPER.ink, anchor: cols[i].align === 'end' ? 'end' : 'start' }));
        cx += widths[i];
      });
      y += h;
      doc.line(MARGIN, y, MARGIN + CONTENT_W, y, { stroke: PAPER.line, lineWidth: 0.5 });
    }
    y += 6;
  };
  /** Draws something of known height, moving to a new page first if it won't fit. */
  const block = (h, draw) => { ensure(h); draw(y); y += h; };
  const measure = (fn) => { const np = { rect() {}, line() {}, polyline() {}, polygon() {}, circle() {}, text() {} }; return fn(np); };

  /* ---- Header ---- */
  if (logoId != null) doc.image(logoId, MARGIN - 4, y - 6, 84, 42);
  y += logoId != null ? 40 : 0;
  doc.text('Symptom summary', MARGIN, y + 22, { font: 'serif', size: 22, color: PAPER.plum });
  y += 32;
  for (const [label, value] of headerLines(m)) {
    ensure(14);
    const lw = textWidth(`${label}: `, 'bold', 9.5);
    doc.text(`${label}:`, MARGIN, y + 9.5, { font: 'bold', size: 9.5 });
    const lines = wrap(value, 'regular', 9.5, CONTENT_W - lw);
    lines.forEach((l, k) => doc.text(l, MARGIN + lw, y + 9.5 + k * 13, { size: 9.5 }));
    y += 13 * lines.length;
  }
  y += 3;
  para(SCALE_LINE, { size: 8.5, color: PAPER.muted, after: 6 });
  doc.line(MARGIN, y, MARGIN + 60, y, { stroke: PAPER.coral, lineWidth: 1.5 });
  y += 4;

  /* ---- Symptom overview ---- */
  if (m.include.overview) {
    heading('Symptom overview');
    if (!m.overview.length) para('No symptoms were rated in this range.');
    else {
      para(`Typical level is the median of the days each symptom was rated. Days present counts days rated ${PRESENT_MIN} (Minimal) or higher. Symptoms never rated in this range are left out.`, { size: 8.5, color: PAPER.muted });
      table([
        { label: 'Symptom', w: 0.37 }, { label: 'Typical level (median)', w: 0.25 }, { label: 'Highest', w: 0.2 }, { label: 'Days present (rated 2+)', w: 0.18, align: 'end' },
      ], m.overview.map((s) => [s.name + (s.archived ? ' (no longer tracked)' : ''), levelCell(s.median), levelCell(s.max), `${s.present} of ${s.rated} rated`]));
    }
  }

  /* ---- Charts ---- */
  if (m.include.charts && m.heat.rows.length) {
    heading('Charts');
    subheading(m.heat.weekly ? 'Heatmap by week' : 'Heatmap by day');
    para(heatSentence(m), { size: 8.5, color: PAPER.muted });
    const keyH = measure((np) => drawHeatKey(np, { x: MARGIN, y: 0, width: CONTENT_W }));
    block(keyH + 8, (yy) => drawHeatKey(doc, { x: MARGIN, y: yy, width: CONTENT_W }));
    const cols = heatColumns(m.heat);
    const gridArgs = { columns: cols, bleeding: m.heat.bleeding, x: MARGIN, width: CONTENT_W, labelW: LABEL_W };
    // Split rows across pages if the heatmap is tall.
    let rows = m.heat.rows.map((r) => ({ name: r.name, cells: r.cells }));
    let first = true;
    while (rows.length) {
      const room = BOTTOM - y - 30 - (first ? 15 : 0);
      const fitN = Math.max(1, Math.min(rows.length, Math.floor(room / 12)));
      if (room < 60) { newPage(); continue; }
      const part = rows.slice(0, fitN);
      const h = measure((np) => drawGrid(np, { ...gridArgs, bleeding: first ? gridArgs.bleeding : null, rows: part, y: 0 }));
      block(h + 6, (yy) => drawGrid(doc, { ...gridArgs, bleeding: first ? gridArgs.bleeding : null, rows: part, y: yy }));
      rows = rows.slice(fitN);
      first = false;
    }
    if (m.top.length) {
      ensure(19 + 158 + 24); // keep the heading with its chart
      subheading(`Top ${m.top.length === 1 ? 'symptom' : `${m.top.length} symptoms`} over time`);
      block(150 + 8, (yy) => drawLines(doc, { dayKeys: m.days, series: m.top, bleeding: m.bleed.values, x: MARGIN, y: yy, width: CONTENT_W, height: 150 }));
      m.top.forEach((s, si) => {
        const lines = wrap(topSentence(s, m), 'regular', 8.5, CONTENT_W - 30);
        ensure(lines.length * 11.5 + 2);
        drawSample(doc, si, MARGIN, y + 5.5);
        lines.forEach((l, k) => doc.text(l, MARGIN + 30, y + 8.5 + k * 11.5, { size: 8.5 }));
        y += lines.length * 11.5 + 2;
      });
      para('Gaps are days not rated. Shaded columns are days with bleeding. Axis: 1 Not at all to 6 Extreme.', { size: CHART_FONT, color: PAPER.muted });
    }
  }

  /* ---- Bleeding and cycles ---- */
  if (m.include.bleeding) {
    heading('Bleeding and cycles');
    block(60, (yy) => {
      const h = drawBleedStrip(doc, { dayKeys: m.days, values: m.bleed.values, startIdx: m.bleed.startIndex, x: MARGIN, y: yy, width: CONTENT_W });
      drawBleedLegend(doc, { x: MARGIN, y: yy + h + 5 });
    });
    for (const s of bleedSentences(m)) para(s, { size: 9 });
    const rows = cycleRows(m);
    if (rows.length) {
      table([{ label: 'Cycle start', w: 0.22 }, { label: 'Ends', w: 0.2 }, { label: 'Length', w: 0.2 }, { label: 'Note', w: 0.38 }],
        rows.map((r) => [r.start, r.end, r.length, r.note]));
    }
    para('Cycle length counts from one period start to the next. A cycle is marked uncertain when some of its days have nothing recorded.', { size: CHART_FONT, color: PAPER.muted });
  }

  /* ---- By cycle day ---- */
  if (m.include.cycleDay) {
    heading('By cycle day');
    if (!m.cycleTables.length) para('No period start is recorded for this range, so cycle days can’t be counted.');
    else {
      para('Rows are symptoms; columns are cycle days counted from each period start (day 1), with the date every 7 days. Numbers are ratings on the 1–6 scale; blank means not rated.', { size: 8.5, color: PAPER.muted });
      for (const t of m.cycleTables) {
        subheading(`Cycle starting ${fmtDate(t.start)}${t.inProgress ? ` (in progress, day ${t.days.at(-1).cycleDay})` : ` (${t.length} days)`}${t.partial ? ', from the start of this range' : ''}`);
        for (const [i, j] of balancedChunks(t.days.length)) {
          const days = t.days.slice(i, j);
          const args = {
            columns: cycleDayColumns(days), bleeding: t.bleeding.slice(i, j),
            rows: t.rows.map((r) => ({ name: r.name, cells: r.cells.slice(i, j) })),
            x: MARGIN, width: LABEL_W + days.length * ((CONTENT_W - LABEL_W) / CYCLE_DAY_COLUMNS), labelW: LABEL_W,
          };
          const h = measure((np) => drawGrid(np, { ...args, y: 0 }));
          block(h + 8, (yy) => drawGrid(doc, { ...args, y: yy }));
        }
      }
    }
  }

  /* ---- Medications ---- */
  if (m.include.meds) {
    heading('Medications and supplements');
    if (!m.meds.length) para('No medications or supplements recorded in this range.');
    else table([{ label: 'Medication or supplement', w: 0.26 }, { label: 'Schedule', w: 0.2 }, { label: 'Days logged', w: 0.11 },
      { label: 'AM / PM (days)', w: 0.15 }, { label: 'Dates', w: 0.28 }],
      m.meds.map((md) => [medTitle(md), md.schedule, String(md.days), medTimesText(md) || '—', medLine(md).replace(/^\d+ days?: /, '')]));
  }

  /* ---- Notes ---- */
  if (m.include.notes) {
    heading('Notes');
    if (!m.notes.length) para('No notes in this range.');
    else table([{ label: 'Date', w: 0.16 }, { label: 'Note', w: 0.6 }, { label: 'Tags', w: 0.24 }],
      m.notes.map((n) => [fmtShort(n.date), n.note, n.tags.join(', ')]));
  }

  /* ---- Footer on every page ---- */
  const total = doc.pageCount;
  for (let i = 0; i < total; i++) {
    doc.setPage(i);
    const fy = PAGE_H - 46;
    doc.line(MARGIN, fy, MARGIN + CONTENT_W, fy, { stroke: PAPER.line, lineWidth: 0.6 });
    doc.text(footerText(m), MARGIN, fy + 12, { size: 7.5, color: PAPER.muted });
    doc.text(`Page ${i + 1} of ${total}`, MARGIN + CONTENT_W, fy + 12, { size: 7.5, color: PAPER.muted, anchor: 'end' });
    doc.text(DISCLAIMER, MARGIN, fy + 23, { size: 7.5, color: PAPER.muted });
  }
  return doc.output();
}
