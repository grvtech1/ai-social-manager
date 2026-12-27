// App v5 P1C (PR C4): the timeline under the document. Pure: inserts row on top, a film strip of at most 12 stills of the
// take (loaded lazily from GET /api/takes/:id/frame), the waveform, and red over the cut stretches. Every position is an
// SVG attribute in percent of the take's length (no style attribute, strict CSP); the page moves the playhead line.
import { html } from '../../core/html.js';
import { STRINGS } from '../../strings/en.js';
import { LOOK_CLASS } from './doc.view.js';
import { effectMarks } from './fx.tags.view.js';
import { isOver } from './over.model.js';
import { overBlock } from './over.tags.view.js';

const E = STRINGS.edit;
const FRAMES = 12;
const BARS = 160;
const pct = (x) => `${Math.round(Math.min(100, Math.max(0, x)) * 100) / 100}%`;
const r1 = (x) => Math.round(x * 10) / 10;

/** At most BARS bars: the loudest peak of each bucket (0..1). */
function bars(peaks) {
  if (!Array.isArray(peaks) || !peaks.length) return [];
  const n = Math.min(BARS, peaks.length);
  return Array.from({ length: n }, (_, k) => {
    const from = Math.floor((k * peaks.length) / n);
    const to = Math.max(from + 1, Math.floor(((k + 1) * peaks.length) / n));
    return Math.max(0, Math.min(1, ...peaks.slice(from, to).map((p) => Number(p) || 0)));
  });
}

/** The stretches of the take that are not in the video: cut words, and retake or left-out sentences. */
function leftOutStretches(doc) {
  const cuts = doc.cutRanges.map((r) => ({ cls: 'cz', from: doc.words[r.firstWord]?.start, to: doc.words[r.lastWord]?.end }));
  const unused = doc.lines.filter((l) => l.kind !== 'kept').map((l) => ({ cls: 'cz rt', from: doc.words[l.words[0]].start, to: doc.words[l.words.at(-1)].end }));
  return [...cuts, ...unused].filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to));
}

/** { doc, seconds (the take's length), takeId, peaks (GET .../waveform or null while loading), selected, frame (the address of the still at a second), over: { [first word]: { name, picture } } of his files (over.model.js marksOf) } -> the timeline. */
export function timelineView({ doc, seconds, takeId, peaks = null, selected = null, frame = (t) => `/api/takes/${encodeURIComponent(takeId)}/frame?t=${t}`, over = {} }) {
  const len = Number(seconds) > 0 ? Number(seconds) : 0;
  const at = (t) => (len ? (t / len) * 100 : 0);
  const blocks = len ? doc.inserts.map((ins) => {
    if (isOver(ins)) return overBlock(ins, over, { x: pct(at(ins.from)), width: pct(at(ins.to - ins.from)), on: selected?.insert === ins.n });
    const on = selected?.insert === ins.n ? ' on' : '';
    return html`<svg class="blk ${LOOK_CLASS[ins.look]}${on}" data-ins="${ins.n}" x="${pct(at(ins.from))}" y="0" width="${pct(at(ins.to - ins.from))}" height="100%" role="button" aria-label="${E.looks[ins.look]}"><rect class="bg" x="0" y="0" width="100%" height="100%" rx="6"/><text x="6" y="17">${E.looks[ins.look]}</text></svg>`;
  }) : [];
  const frames = len ? Array.from({ length: FRAMES }, (_, k) => r1(((k + 0.5) * len) / FRAMES)) : [];
  const strip = frames.map((t) => html`<img src="${frame(t)}" alt="" loading="lazy" decoding="async">`);
  const red = len ? leftOutStretches(doc).map((s) => html`<rect class="${s.cls}" x="${pct(at(s.from))}" y="0" width="${pct(at(s.to - s.from))}" height="100%"/>`) : [];
  const wave = bars(peaks);
  const waveBars = wave.map((p, k) => {
    const h = Math.max(6, p * 100);
    return html`<rect class="bar" x="${pct((k / wave.length) * 100)}" y="${pct((100 - h) / 2)}" width="${pct(60 / wave.length)}" height="${pct(h)}"/>`;
  });
  return html`<div class="tline"><div class="tlh"><span><b>${E.timeline}</b> · ${E.timelineNote}</span><span class="keys">${E.keys}</span></div>
<div class="tl" id="e-tl">${blocks.length ? html`<svg class="trk">${blocks}</svg>` : ''}${effectMarks(doc, len)}
<div class="lane" data-seek><div class="strip">${strip}</div><svg class="cuts" aria-hidden="true">${red}</svg></div>
<svg class="wave" data-seek aria-hidden="true">${waveBars}</svg>
<svg class="head" aria-hidden="true"><line class="ph" id="e-ph" x1="0%" x2="0%" y1="0" y2="100%"/></svg></div></div>`;
}
