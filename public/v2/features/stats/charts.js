// R4-V2 P6-B3: the Stats charts, as pure functions that return SVG / HTML text (no DOM, no network: runs under node --test).
// The dataviz method, as code:
//  - ONE value scale per chart: the YouTube and Instagram panels share the same ticks (no dual axis, no second axis class at all);
//  - the typical value (the median, a dashed line) and how many videos it is from are printed in every panel title and next to every group, in plain words;
//  - a missing value is a dashed box with its reason in words (failed, not posted, under 24 h, not in yet), never a bar of zero;
//  - colour is never written here: marks carry class names and stats.css paints them with the --pp-chart-* tokens (light and dark);
//  - text is drawn at the real width (viewBox = width, no scaling), 12 px everywhere; below 600 px the panels stack;
//  - every title that comes from data goes through esc(), so it can never become markup; the table view repeats every number.
import { STRINGS } from '../../strings/en.js';

const C = STRINGS.stats.chart;
const TBL = STRINGS.stats.table;
const WIDE_FROM = 600;
const PLATFORMS = Object.freeze(['youtube', 'instagram']);
const STEPS = Object.freeze([0, 0.5, 1]);
const NICE = Object.freeze([1, 2, 3, 5, 10]);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const num = (n) => Number(n).toLocaleString('en-IN');
/** '1 video', '5 videos': how many videos a number is from, in words. */
export const videoCount = (n) => fmt(n === 1 ? C.videos.one : C.videos.other, { n });
const short = (title, max) => (String(title).length > max ? `${String(title).slice(0, max - 1)}…` : String(title));
const safeId = (id) => String(id ?? 'chart').replace(/[^a-z0-9-]/gi, '') || 'chart';
const langOf = (lang) => (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(lang ?? '') ? ` lang="${lang}"` : '');
const f1 = (n) => n.toFixed(1);

export function median(values) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** The scale end: the smallest 1, 2, 3, 5 or 10 times a power of ten that is not below the biggest value. */
export function niceMax(max) {
  if (!(max > 0)) return 10;
  const base = 10 ** Math.floor(Math.log10(max));
  return base * NICE.find((m) => base * m >= max);
}

const svgOpen = ({ id, width, height, layout, title, desc }) => `<svg class="chart" width="${width}" height="${height}" viewBox="0 -4 ${width} ${height}" role="img" aria-labelledby="${id}-t ${id}-d" data-layout="${layout}"><title id="${id}-t">${esc(title)}</title><desc id="${id}-d">${esc(desc)}</desc>`;

// ---------- bars: YouTube and Instagram on one scale ----------
/** list = [{ id, title, lang, values: { youtube, instagram }, reasons: { youtube, instagram } }] (null value = missing, with a reason). */
export function chartBars(list, { width = 720, id = 'c-bars' } = {}) {
  const W = Math.max(300, Math.floor(width));
  const cid = safeId(id);
  const wide = W >= WIDE_FROM;
  const rowH = wide ? 28 : 36;
  const labelW = wide ? Math.min(230, Math.round(W * 0.28)) : 0;
  const gap = 24;
  const top = 28;
  const panelW = wide ? (W - labelW - gap) / 2 : W;
  const span = panelW - 56;
  const bodyH = list.length * rowH;
  const panelH = top + bodyH + 24;
  const H = (wide ? panelH : 2 * panelH + 6) + 8;
  const all = list.flatMap((r) => PLATFORMS.map((p) => r.values[p])).filter(Number.isFinite);
  const xm = niceMax(Math.max(0, ...all));
  const labels = wide ? `<g class="labels">${list.map((r, i) => `<text x="0" y="${top + i * rowH + 17}"${langOf(r.lang)}>${esc(short(r.title, 30))}</text>`).join('')}</g>` : '';
  const panels = PLATFORMS.map((p, k) => {
    const x0 = wide ? labelW + k * (panelW + gap) : 0;
    const y0 = wide ? 0 : k * (panelH + 6);
    const vals = list.map((r) => r.values[p]).filter(Number.isFinite);
    const md = median(vals);
    const head = md === null ? `${C[p]} · ${C.noNumbersYet}` : fmt(C.panel, { platform: C[p], typical: num(md), count: videoCount(vals.length) });
    const ref = md === null ? '' : `<line class="ref" x1="${f1(x0 + (md / xm) * span)}" x2="${f1(x0 + (md / xm) * span)}" y1="${y0 + top - 4}" y2="${y0 + top + bodyH}"/>`;
    const grid = STEPS.map((s) => `<line class="st-grid" x1="${f1(x0 + s * span)}" x2="${f1(x0 + s * span)}" y1="${y0 + top - 6}" y2="${y0 + top + bodyH}"/><text class="ax tick" x="${f1(x0 + s * span)}" y="${y0 + top + bodyH + 16}" text-anchor="${s === 0 ? 'start' : 'middle'}">${num(s * xm)}</text>`).join('');
    const rows = list.map((r, i) => {
      const y = y0 + top + i * rowH + (wide ? 0 : 14);
      const name = wide ? '' : `<text x="${f1(x0)}" y="${y - 2}"${langOf(r.lang)}>${esc(short(r.title, 40))}</text>`;
      const v = r.values[p];
      if (!Number.isFinite(v)) {
        const why = r.reasons?.[p] || C.noNumber;
        return `${name}<rect class="st-bar st-miss" x="${f1(x0)}" y="${y + 6}" width="32" height="12" rx="2"><title>${esc(r.title)}: ${esc(C[p])} ${esc(why)}</title></rect><text class="ax" x="${f1(x0 + 38)}" y="${y + 16}">${esc(why)}</text>`;
      }
      const w = Math.max(2, (v / xm) * span);
      return `${name}<rect class="st-bar" x="${f1(x0)}" y="${y + 7}" width="${f1(w)}" height="12" rx="2"><title>${esc(r.title)}: ${num(v)} ${esc(C[p])}</title></rect><text class="val" x="${f1(x0 + w + 6)}" y="${y + 17}">${num(v)}</text>`;
    }).join('');
    return `<g class="panel" data-platform="${p}" data-scale="views"><text class="ax" x="${f1(x0)}" y="${y0 + 12}">${esc(head)}</text>${grid}${ref}${rows}</g>`;
  }).join('');
  return `${svgOpen({ id: cid, width: W, height: H, layout: wide ? 'wide' : 'narrow', title: fmt(C.barsTitle, { count: list.length }), desc: C.barsDesc })}${labels}${panels}</svg>`;
}

// ---------- strip plot by kind ----------
/** groups = [{ key, label, values, n, median, q1, q3 }]: one dot per video, a median tick, the middle half from 4 videos, n printed. */
export function chartStrip(groups, { width = 720, id = 'c-strip' } = {}) {
  const W = Math.max(300, Math.floor(width));
  const cid = safeId(id);
  const wide = W >= WIDE_FROM;
  const labelW = wide ? 120 : 76;
  const rightW = wide ? 170 : 0;
  const pw = W - labelW - rightW - 8;
  const rowH = wide ? 48 : 64;
  const top = 8;
  const H = top + groups.length * rowH + 24;
  const xm = niceMax(Math.max(0, ...groups.flatMap((g) => g.values)));
  const X = (x) => f1(labelW + (x / xm) * pw);
  const grid = STEPS.map((s) => `<line class="st-grid" x1="${f1(labelW + s * pw)}" x2="${f1(labelW + s * pw)}" y1="${top}" y2="${top + groups.length * rowH}"/><text class="ax tick" x="${f1(labelW + s * pw)}" y="${top + groups.length * rowH + 16}" text-anchor="${s === 1 && !wide ? 'end' : 'middle'}">${num(s * xm)}</text>`).join('');
  const rows = groups.map((g, i) => {
    const cy = top + i * rowH + rowH / 2;
    const name = `<text x="0" y="${cy + (wide ? 4 : -4)}">${esc(g.label)}</text>`;
    if (!g.n) return `${name}<text class="ax" x="${labelW + 8}" y="${cy + 4}">${esc(C.noNumbersYet)}</text>`;
    const band = g.q1 !== null && g.q3 !== null ? `<rect class="iqr" x="${X(g.q1)}" y="${cy - 10}" width="${f1(((g.q3 - g.q1) / xm) * pw)}" height="20" rx="4"/>` : '';
    const dots = g.values.map((x) => `<circle class="dot" cx="${X(x)}" cy="${cy}" r="4.5"><title>${esc(g.label)}: ${num(x)}</title></circle>`).join('');
    const tick = `<line class="med" x1="${X(g.median)}" x2="${X(g.median)}" y1="${cy - 14}" y2="${cy + 14}"/>`;
    const words = wide
      ? `<text class="val" x="${labelW + pw + 16}" y="${cy + 4}">${esc(fmt(C.typical, { typical: num(g.median) }))}</text><text class="ax" x="${labelW + pw + 108}" y="${cy + 4}">${esc(videoCount(g.n))}</text>`
      : `<text class="val" x="0" y="${cy + 12}">${esc(fmt(C.typical, { typical: num(g.median) }))}</text><text class="ax" x="0" y="${cy + 28}">${esc(videoCount(g.n))}</text>`;
    return `${name}${band}${dots}${tick}${words}`;
  }).join('');
  return `${svgOpen({ id: cid, width: W, height: H, layout: wide ? 'wide' : 'narrow', title: C.stripTitle, desc: C.stripDesc })}${grid}${rows}</svg>`;
}

// ---------- the table view: every number, with its reason when it is missing ----------
// data-label is the short name a phone row puts before the number (stats.css ::before); a desktop column has its header instead
const cell = (c, label) => (c.value === null
  ? `<td class="num st-miss" data-label="${esc(label)}">${esc(c.note || C.noNumber)}</td>`
  : `<td class="num" data-label="${esc(label)}">${num(c.value)}</td>`);

/** rows = [{ id, title, lang, who, days, cells: { youtube, instagram, facebook } }] where a cell is { value, note }. */
export function statsTable(rows) {
  const head = [TBL.video, TBL.who, TBL.days, TBL.youtube, TBL.instagram, TBL.facebook].map((h) => `<th scope="col">${esc(h)}</th>`).join('');
  const body = rows.map((r) => `<tr><th scope="row"${langOf(r.lang)}>${esc(r.title)}</th><td>${esc(r.who)}</td><td class="num" data-label="${esc(TBL.short.days)}">${r.days === null ? esc(STRINGS.stats.missing.unknown) : r.days}</td>${cell(r.cells.youtube, TBL.short.youtube)}${cell(r.cells.instagram, TBL.short.instagram)}${cell(r.cells.facebook, TBL.short.facebook)}</tr>`).join('');
  return `<div class="tblwrap" tabindex="0" role="region" aria-label="${esc(TBL.caption)}"><table class="tbl"><caption class="u-sr-only">${esc(TBL.caption)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
