// UI3 step 8 S3: draw the transcript again only where it changed. When only the cuts differ between what is on the page and what should be, the page changes just
// the words (class cut, aria-pressed), the pause chips, the times at the start of each sentence, the counts on the tabs and which sentence is focused. The focus, the
// selection and the scroll stay where they are, and a 700-word transcript does not become 700 new buttons for one click.
//   diffDocView(prev, next) -> [ops] | null     pure; null = something else changed too (or nothing was drawn before): draw it whole, as docView does
//   applyOps(slot, ops) -> boolean              touches the page only when every element the ops need is there; false = nothing was changed, draw it whole
// `prev` and `next` are what docView gets: { doc, clock, tab, selected, focusLine, offer, error, locked, after, marked, loose }.
// A loose-end slip that comes or goes is put into (or taken out of) its sentence: nothing above it is drawn again.
import { STRINGS, fmt } from '../../strings/en.js';
import { visibleLines } from './doc.model.js';
import { lineTime, clockText } from './clock.model.js';
import { looseSlip } from './loose.view.js';
import { countOf, timesNote } from './doc.view.js';

const E = STRINGS.edit;
const TABS = Object.freeze(['all', 'cuts', 'inserts']);
const same = (a, b) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sameList = (a, b) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));

// Everything about the words and sentences except what a cut changes (cut, kept, hasCut) must be equal.
const sameWord = (a, b) => a === b || (a.text === b.text && a.est === b.est && a.line === b.line && a.insert === b.insert && a.speed === b.speed && a.part === b.part && a.start === b.start && a.end === b.end);
const sameLine = (a, b) => a === b || (a.kind === b.kind && a.missed === b.missed && a.id === b.id && a.k === b.k && sameList(a.words, b.words) && same(a.inserts, b.inserts));
const sameInsert = (a, b) => a === b || (a.allCut === b.allCut && same({ ...a, allCut: 0 }, { ...b, allCut: 0 }));

function sameStructure(p, n) {
  return p.words.length === n.words.length && p.lines.length === n.lines.length && p.inserts.length === n.inserts.length
    && same(p.effects, n.effects) && same(p.elsewhere, n.elsewhere)
    && p.words.every((w, i) => sameWord(w, n.words[i])) && p.lines.every((l, i) => sameLine(l, n.lines[i])) && p.inserts.every((x, i) => sameInsert(x, n.inserts[i]));
}

const pauseText = (p) => fmt(E.pauseChip, { s: Number(p.seconds).toFixed(1) });

function pauseOps(p, n) {
  const was = new Map(p.pauses.map((x) => [x.afterWord, x]));
  const now = new Map(n.pauses.map((x) => [x.afterWord, x]));
  return [
    ...[...was.keys()].filter((k) => !now.has(k)).map((after) => ({ op: 'pauseOff', after })),
    ...[...now].filter(([k]) => !was.has(k)).map(([after, x]) => ({ op: 'pauseOn', after, text: pauseText(x) })),
    ...[...now].filter(([k, x]) => was.has(k) && pauseText(was.get(k)) !== pauseText(x)).map(([after, x]) => ({ op: 'pauseText', after, text: pauseText(x) })),
  ];
}

const timeOf = (a, line) => clockText(lineTime(a.doc, a.clock, line));

const looseOps = (prev, next) => visibleLines(next.doc, next.tab)
  .filter((l) => !same(prev.loose?.[l.k], next.loose?.[l.k]))
  .map((l) => ({ op: 'loose', k: l.k, markup: next.loose?.[l.k] ? String(looseSlip(next.loose[l.k])) : '' }));

export function diffDocView(prev, next) {
  if (!prev || !next) return null;
  if (prev.tab !== next.tab || prev.offer !== next.offer || prev.error !== next.error || prev.locked !== next.locked || !same(prev.selected, next.selected) || !same(prev.first, next.first)) return null;
  if (!same(prev.after ?? {}, next.after ?? {}) || !same(prev.marked ?? [], next.marked ?? []) || !same(prev.fxNotes, next.fxNotes) || !same(prev.caps, next.caps) || !same(prev.over, next.over)) return null; // the dock, the selection bar, the marked words, the effect tags and the caption slips are drawn with the sentences
  const p = prev.doc;
  const n = next.doc;
  if (!sameStructure(p, n) || (prev.hear !== next.hear && n.lines.some((l) => l.missed))) return null;
  if (!sameList(visibleLines(p, prev.tab).map((l) => l.k), visibleLines(n, next.tab).map((l) => l.k))) return null; // the Cuts tab lists other sentences now
  return [
    ...n.words.filter((w, i) => w.cut !== p.words[i].cut).map((w) => ({ op: 'word', i: w.i, cut: w.cut })),
    ...pauseOps(p, n),
    ...looseOps(prev, next),
    ...n.lines.filter((l) => l.kind === 'kept' && timeOf(prev, p.lines[l.k]) !== timeOf(next, l)).map((l) => ({ op: 'time', k: l.k, text: timeOf(next, l) })),
    ...(timesNote(prev.clock) !== timesNote(next.clock) ? [{ op: 'note', text: timesNote(next.clock) }] : []),
    ...TABS.filter((t) => n.counts[t] !== p.counts[t]).map((tab) => ({ op: 'count', tab, n: countOf(n, tab, next.first) })),
    ...(prev.focusLine !== next.focusLine ? [{ op: 'focus', from: prev.focusLine, to: next.focusLine }] : []),
  ];
}

const line = (k) => `.ln[data-line="${k}"]`;
const word = (i) => `[data-w="${i}"]`;

/** Finds every element the ops need; null when one is missing. Nothing is changed here. */
function resolve(slot, ops) {
  const found = ops.map((o) => {
    const at = (sel) => (sel === null ? undefined : slot.querySelector(sel));
    switch (o.op) {
      case 'word': return at(word(o.i));
      case 'pauseOff': return at(`[data-pz="${o.after}"]`);
      case 'pauseText': return at(`[data-pz="${o.after}"]`);
      case 'pauseOn': return at(word(o.after));
      case 'time': return at(`${line(o.k)} .ts`);
      case 'note': return at('.tools .note');
      case 'loose': return at(line(o.k));
      case 'count': return at(`[data-tab="${o.tab}"] .ct`);
      case 'focus': return [Number.isInteger(o.from) ? at(line(o.from)) : undefined, Number.isInteger(o.to) ? at(line(o.to)) : undefined];
      default: return null;
    }
  });
  const missing = found.some((el, i) => (ops[i].op === 'focus' ? el.some((x, j) => x === null && Number.isInteger(j === 0 ? ops[i].from : ops[i].to)) : !el));
  return missing ? null : found;
}

export function applyOps(slot, ops) {
  const els = resolve(slot, ops);
  if (!els) return false;
  ops.forEach((o, i) => {
    const el = els[i];
    if (o.op === 'word') {
      el.classList.toggle('cut', o.cut);
      if (el.hasAttribute('aria-pressed')) el.setAttribute('aria-pressed', o.cut ? 'true' : 'false');
    } else if (o.op === 'pauseOff') {
      el.remove();
    } else if (o.op === 'pauseOn') {
      const chip = slot.ownerDocument.createElement('span');
      chip.className = 'pz';
      chip.setAttribute('data-pz', String(o.after));
      chip.textContent = o.text;
      el.after(slot.ownerDocument.createTextNode(' '), chip);
    } else if (o.op === 'pauseText' || o.op === 'time' || o.op === 'note' || o.op === 'count') {
      el.textContent = o.op === 'count' ? String(o.n) : o.text;
    } else if (o.op === 'loose') {
      el.querySelector('.loose')?.remove();
      if (o.markup) el.insertAdjacentHTML('beforeend', o.markup);
    } else if (o.op === 'focus') {
      el[0]?.classList.toggle('focus', false);
      el[1]?.classList.toggle('focus', true);
    }
  });
  return true;
}
