/*
 * PlumAge — a tiny PDF writer (no library, works offline).
 *
 * Draws text, rectangles, lines, polylines, circles and JPEG images onto pages, using the PDF standard
 * fonts (Helvetica, Helvetica-Bold, Times-Roman, Times-Bold) with WinAnsi encoding, so files are small
 * and text stays selectable. Coordinates are in points with the origin at the TOP LEFT (y grows down),
 * like SVG; they are flipped when written.
 *
 * Limitation: standard fonts cover Western European characters only. Anything else (emoji, non-Latin
 * scripts) is written as "?"; use canEncode() to warn people first.
 */
import { WIDTHS, FONT_NAMES } from './pdf-fonts.js';

/* ---------- Text encoding and measuring ---------- */
const HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const CODE = new Map();
for (let c = 32; c < 256; c++) CODE.set(c >= 128 && c < 160 ? HIGH[c - 128] : String.fromCharCode(c), c);
const SUBS = { '↑': '^', '↓': 'v', '→': '->', '←': '<-', '≥': '>=', '≤': '<=', ' ': ' ', ' ': ' ', '−': '-', '‑': '-' };

function codeFor(ch) {
  if (CODE.has(ch)) return [CODE.get(ch)];
  if (ch === '\n' || ch === '\t' || ch === '\r') return [32];
  if (SUBS[ch]) return [...SUBS[ch]].map((c) => CODE.get(c));
  const plain = ch.normalize('NFD').replace(/[̀-ͯ]/g, ''); // é → e when é itself isn't available
  if (plain && plain !== ch && [...plain].every((c) => CODE.has(c))) return [...plain].map((c) => CODE.get(c));
  return null;
}
/** WinAnsi byte codes for a string; characters the fonts can't show become "?". */
export function encode(str) {
  const out = [];
  for (const ch of String(str ?? '').normalize('NFC')) out.push(...(codeFor(ch) ?? [63]));
  return out;
}
/** True when every character can be shown exactly (or with a close substitute such as "->"). */
export function canEncode(str) {
  return [...String(str ?? '').normalize('NFC')].every((ch) => codeFor(ch) != null);
}
/** Width of `str` in points. */
export function textWidth(str, font = 'regular', size = 10) {
  const w = WIDTHS[font];
  return encode(str).reduce((sum, c) => sum + (w[c - 32] || 0), 0) * size / 1000;
}
/** Splits text into lines no wider than maxWidth (breaking long words if needed). Keeps explicit newlines. */
export function wrap(str, font, size, maxWidth) {
  const lines = [];
  for (const para of String(str ?? '').split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (textWidth(tryLine, font, size) <= maxWidth) { line = tryLine; continue; }
      if (line) lines.push(line);
      if (textWidth(word, font, size) <= maxWidth) { line = word; continue; }
      let piece = ''; // a single word wider than the line: break it
      for (const ch of word) {
        if (textWidth(piece + ch, font, size) > maxWidth && piece) { lines.push(piece); piece = ''; }
        piece += ch;
      }
      line = piece;
    }
    lines.push(line);
  }
  return lines;
}
/** Shortens text with "…" to fit maxWidth. */
export function fit(str, font, size, maxWidth) {
  if (textWidth(str, font, size) <= maxWidth) return str;
  let s = String(str);
  while (s.length > 1 && textWidth(`${s}…`, font, size) > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/* ---------- Document ---------- */
const num = (n) => (Math.round(n * 100) / 100).toString();
function rgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => num(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
}
function pdfString(str) {
  let out = '(';
  for (const c of encode(str)) {
    if (c === 40 || c === 41 || c === 92) out += `\\${String.fromCharCode(c)}`;
    else if (c < 32 || c > 126) out += `\\${c.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(c);
  }
  return `${out})`;
}
const FONT_KEYS = { regular: 'F1', bold: 'F2', serif: 'F3', serifBold: 'F4' };

export class PdfDoc {
  /** US Letter by default (612 × 792 pt). */
  constructor({ width = 612, height = 792, title = '', author = '' } = {}) {
    this.width = width;
    this.height = height;
    this.title = title;
    this.author = author;
    this.pages = [];
    this.images = [];
    this.current = -1;
  }

  addPage() { this.pages.push([]); this.current = this.pages.length - 1; return this.current; }
  setPage(i) { this.current = i; }
  get pageCount() { return this.pages.length; }
  _op(s) { this.pages[this.current].push(s); }
  _y(y) { return num(this.height - y); }
  _style({ fill, stroke, lineWidth = 0.75, dash, cap = 0, join = 0 }) {
    let s = '';
    if (fill) s += `${rgb(fill)} rg `;
    if (stroke) s += `${rgb(stroke)} RG ${num(lineWidth)} w ${cap} J ${join} j [${dash ? dash.join(' ') : ''}] 0 d `;
    return s;
  }
  _paint({ fill, stroke }) { return fill && stroke ? 'B' : fill ? 'f' : 'S'; }

  rect(x, y, w, h, opts = {}) {
    if (!opts.fill && !opts.stroke) return;
    this._op(`q ${this._style(opts)}${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re ${this._paint(opts)} Q`);
  }
  line(x1, y1, x2, y2, opts = {}) {
    this._op(`q ${this._style({ stroke: '#000000', ...opts, fill: null })}${num(x1)} ${this._y(y1)} m ${num(x2)} ${this._y(y2)} l S Q`);
  }
  /** Open path through points [[x, y], …]. */
  polyline(points, opts = {}) {
    if (points.length < 2) return;
    const d = points.map(([x, y], i) => `${num(x)} ${this._y(y)} ${i ? 'l' : 'm'}`).join(' ');
    this._op(`q ${this._style({ stroke: '#000000', ...opts, fill: null })}${d} S Q`);
  }
  /** Closed shape through points (filled and/or stroked). */
  polygon(points, opts = {}) {
    const d = points.map(([x, y], i) => `${num(x)} ${this._y(y)} ${i ? 'l' : 'm'}`).join(' ');
    this._op(`q ${this._style(opts)}${d} h ${this._paint(opts)} Q`);
  }
  circle(cx, cy, r, opts = {}) {
    const k = 0.5523 * r, y = this.height - cy;
    const p = (a, b) => `${num(a)} ${num(b)}`;
    const d = `${p(cx + r, y)} m ${p(cx + r, y + k)} ${p(cx + k, y + r)} ${p(cx, y + r)} c ${p(cx - k, y + r)} ${p(cx - r, y + k)} ${p(cx - r, y)} c `
      + `${p(cx - r, y - k)} ${p(cx - k, y - r)} ${p(cx, y - r)} c ${p(cx + k, y - r)} ${p(cx + r, y - k)} ${p(cx + r, y)} c h`;
    this._op(`q ${this._style(opts)}${d} ${this._paint(opts)} Q`);
  }
  /** Text with its baseline at y. anchor: 'start' | 'middle' | 'end'. */
  text(str, x, y, { font = 'regular', size = 10, color = '#2A1E24', anchor = 'start' } = {}) {
    if (str == null || str === '') return;
    let tx = x;
    if (anchor !== 'start') tx -= textWidth(str, font, size) / (anchor === 'middle' ? 2 : 1);
    this._op(`BT /${FONT_KEYS[font]} ${num(size)} Tf ${rgb(color)} rg ${num(tx)} ${this._y(y)} Td ${pdfString(str)} Tj ET`);
  }
  /** Registers JPEG bytes; returns an id for image(). */
  addJpeg(bytes, pxWidth, pxHeight) {
    this.images.push({ bytes, pxWidth, pxHeight });
    return this.images.length - 1;
  }
  image(id, x, y, w, h) {
    this._op(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.height - y - h)} cm /Im${id} Do Q`);
  }

  /** The finished file as bytes. */
  output() {
    const chunks = [];
    let length = 0;
    const offsets = [];
    const push = (data) => { const b = typeof data === 'string' ? latin1(data) : data; chunks.push(b); length += b.length; };
    const latin1 = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
    let n = 0;
    const objects = []; // [id, body (string | [header, bytes, footer])]
    const add = (body) => { objects.push([++n, body]); return n; };

    const catalogId = add(null);
    const pagesId = add(null);
    const fontIds = Object.entries(FONT_KEYS).map(([font, key]) =>
      [key, add(`<< /Type /Font /Subtype /Type1 /BaseFont /${FONT_NAMES[font]} /Encoding /WinAnsiEncoding >>`)]);
    const imageIds = this.images.map((img) => add([
      `<< /Type /XObject /Subtype /Image /Width ${img.pxWidth} /Height ${img.pxHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`,
      img.bytes, '\nendstream']));
    const resources = `<< /Font << ${fontIds.map(([k, id]) => `/${k} ${id} 0 R`).join(' ')} >>`
      + `${imageIds.length ? ` /XObject << ${imageIds.map((id, i) => `/Im${i} ${id} 0 R`).join(' ')} >>` : ''} >>`;
    const pageIds = this.pages.map((ops) => {
      const content = ops.join('\n');
      const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources ${resources} /Contents ${contentId} 0 R >>`);
    });
    objects[catalogId - 1][1] = `<< /Type /Catalog /Pages ${pagesId} 0 R /ViewerPreferences << /DisplayDocTitle true >> >>`;
    objects[pagesId - 1][1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    const d = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    const stamp = `D:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const infoId = add(`<< /Title ${pdfString(this.title)}${this.author ? ` /Author ${pdfString(this.author)}` : ''} /Creator (PlumAge) /Producer (PlumAge) /CreationDate (${stamp}) >>`);

    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    for (const [id, body] of objects) {
      offsets[id] = length;
      push(`${id} 0 obj\n`);
      if (Array.isArray(body)) body.forEach(push); else push(body);
      push('\nendobj\n');
    }
    const xref = length;
    push(`xref\n0 ${n + 1}\n0000000000 65535 f \n`);
    for (let id = 1; id <= n; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<< /Size ${n + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }
}
