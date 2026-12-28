// App v5 P1C (PR C4): his words as a document. Pure: the doc model in, escaped markup out (core/html.js). No style
// attribute. Each word of a kept or left-out sentence is a button (click = keep or cut, Shift+click = a range); retake
// copies are plain struck text; pauses are information chips; inserts are highlighted runs with their look tag.
import { html, raw } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { visibleLines } from './doc.model.js';
import { lineTime, clockText } from './clock.model.js';
import { FX } from '../../strings/en.effects.js';
import { TAKES } from '../../strings/en.takes.js';
import { effectsElsewhere, fxTag } from './fx.tags.view.js';
import { suggestButton } from './fx.suggest.view.js';
import { captionSlip } from './cap.view.js';
import { looseSlip } from './loose.view.js';
import { isOver } from './over.model.js';
import { overTag } from './over.tags.view.js';
import { FIRST } from '../../strings/en.first.js';
import { askView, missedActs, scissorView, tellingList, tellingMark } from './first.text.view.js';

const E = STRINGS.edit;
export const LOOK_CLASS = Object.freeze({ text: 'lk-text', '3d': 'lk-3d', screen: 'lk-screen', paper: 'lk-paper', file: 'lk-file' });
const TABS = Object.freeze([['all', E.tabAll, 'all'], ['cuts', E.tabCuts, 'cuts'], ['inserts', E.tabInserts, 'inserts'], ['effects', FX.tab, 'effects']]);

// An estimated word (time not measured) cannot be cut: plain text with the reason, never a button.
// On a draft made on an older version no word can be cut either: plain text with the reason (Reset first).
const wordButton = (w, locked, marked, fx = '') => (w.unheard ? html`<span class="w miss${fx}">${w.text}</span>` : w.est
  ? html`<span class="w est${fx}" title="${E.notMeasured}">${w.text}</span>`
  : locked ? html`<span class="w${w.cut ? ' cut' : ''}${fx}" title="${E.resetFirst}">${w.text}</span>` : html`<button type="button" class="w${w.cut ? ' cut' : ''}${marked ? ' sel' : ''}${fx}" data-w="${w.i}" aria-pressed="${w.cut ? 'true' : 'false'}">${w.text}</button>`);
const pauseChip = (p) => html`<span class="pz" data-pz="${p.afterWord}">${fmt(E.pauseChip, { s: Number(p.seconds).toFixed(1) })}</span>`;

/** One line's words: runs inside an insert are wrapped in its highlight, followed by the look tag; pause chips between. */
function lineWords(doc, line, selected, locked, marked, fxNotes, over) {
  // the words of an effect carry a thin ink line, and its tag stands after the last of them
  const under = new Set(doc.effects.flatMap((e) => line.words.filter((i) => i >= e.fromWord && i <= e.toWord)));
  const tagsAt = (i) => doc.effects.filter((e) => e.toWord === i).map((e) => fxTag(doc, e, { fxNotes, locked }));
  const pauseAfter = new Map(doc.pauses.map((p) => [p.afterWord, p]));
  const runs = line.words.reduce((out, i) => {
    const n = doc.words[i].insert;
    const last = out.at(-1);
    if (last && last.n === n && n) return [...out.slice(0, -1), { n, words: [...last.words, i] }];
    return [...out, { n, words: [i] }];
  }, []);
  const parts = (words) => words.map((i) => html`${wordButton(doc.words[i], locked, marked.has(i), under.has(i) ? ' fxw' : '')}${pauseAfter.has(i) ? html` ${pauseChip(pauseAfter.get(i))}` : ''} ${tagsAt(i)}`);
  return runs.map((run) => {
    if (!run.n) return parts(run.words);
    const ins = doc.inserts[run.n - 1];
    const on = selected?.insert === ins.n ? ' on' : '';
    return html`<span class="ins ${LOOK_CLASS[ins.look]}${on}" data-ins="${ins.n}">${parts(run.words)}</span>${isOver(ins) ? overTag(ins, over) : html`<button type="button" class="tag ${LOOK_CLASS[ins.look]}" data-ins="${ins.n}" aria-label="${fmt(E.insert, { n: ins.n })}">${E.looks[ins.look]}</button>`}${ins.allCut ? html`<span class="pz">${E.allCut}</span>` : ''} `;
  });
}

function lineView(doc, line, { clock, selected, focusLine, locked, marked, fxNotes, over, slip, loose, ask, telling, lineId, hear }) {
  const focus = focusLine === line.k ? ' focus' : '';
  const miss = line.missed ? ' miss' : '';
  const acts = line.missed ? missedActs(line, { text: doc.words[line.words[0]].text, hear, locked }) : '';
  if (line.kind === 'retake') {
    return html`<p class="ln retake${miss}${focus}" data-line="${line.k}"><span class="ts"></span><span class="rt">${line.words.map((i) => doc.words[i].text).join(' ')}</span> <span class="pz">${line.missed ? E.leftOut : E.retake}</span>${acts}</p>`;
  }
  const at = lineTime(doc, clock, line);
  const dropped = line.kind === 'dropped';
  const time = dropped && line.missed ? html`<span class="ts"></span>` : html`<button type="button" class="ts" data-goline="${line.k}">${dropped ? '' : clockText(at)}</button>`;
  return html`<p class="ln${dropped ? ' dropped' : ''}${miss}${ask || line.missed === 'open' ? ' asked' : ''}${focus}" data-line="${line.k}"${lineId || line.missed ? html` data-lineid="${line.id}"` : ''}>${time}${lineWords(doc, line, selected, locked, marked, fxNotes, over)}${dropped ? html`<span class="pz">${line.missed === 'open' ? FIRST.missedOpen : E.leftOut}</span>` : ''}${acts}${ask ? askView(line.k, ask) : ''}${telling ? tellingMark(line.k, telling) : ''}${slip ? captionSlip(slip, line.k) : ''}${loose ? looseSlip(loose) : ''}</p>`;
}

/** The times beside the sentences are the plan's, or an estimate (clock.model.js). */
export const timesNote = (clock) => (clock.about ? E.timesAbout : E.timesNote);

/** How many changes a tab counts: with a first edit, the lines that are out are cuts too. */
export const countOf = (doc, tab, first) => (doc.counts[tab] ?? 0) + (first && (tab === 'all' || tab === 'cuts') ? first.scissors.reduce((n, p) => n + p.n, 0) : 0);

const offerView = () => html`<div class="confirm" role="alert"><b>${E.leaveOutWhy}</b><div class="acts"><button type="button" class="btn sm k" data-offer="drop">${E.leaveOut}</button><button type="button" class="btn sm" data-offer="cancel">${E.keepIt}</button></div></div>`;

/**
 * The document box head (tabs with counts, the way to his takes, the times note) and the lines of the chosen tab.
 * opts: { tab, clock, takes (the video's id: the way to its takes stands beside the tabs), selected: { insert } | { line } | null, focusLine, offer (show "Leave out this sentence"), error, locked (a draft of an older version: words are plain text),
 * after: { [sentence number]: markup } (the dock of the chosen sentence, the selection bar: each is put right under its sentence),
 * caps: { [sentence number]: the slip of a caption that is not what he says } (cap.model.js slipsOf),
 * loose: { [sentence number]: the slip of a sentence that leans on a cut one } (loose.view.js looseSlips),
 * first: the first edit in the text (first.route.js text()): the places where lines are out, the lines that are asked about, the other tellings,
 * hear: 'on' | 'wait' | 'none': whether a part of the recording can be heard now (the lines nobody understood),
 * suggest: the "Suggest places" button stands on the Effects tab,
 * over: { [first word]: { name, picture } } of his files over his words (over.model.js marksOf) }.
 */
export function docView(doc, { tab = 'all', clock, takes = '', selected = null, focusLine = null, offer = null, error = '', locked = false, after = {}, marked = [], fxNotes = [], over = {}, caps = {}, loose = {}, first = null, hear = 'none', suggest = false } = {}) {
  const mark = new Set(marked);
  const tabs = TABS.map(([key, name, countKey]) => html`<button type="button" role="tab" aria-selected="${key === tab ? 'true' : 'false'}" data-tab="${key}"${key === tab ? '' : html` tabindex="-1"`}>${name} <span class="ct">${countOf(doc, countKey, first)}</span></button>`);
  const lines = visibleLines(doc, tab);
  // The question about a sentence stands under that sentence (so it is in view when a lower one is meant); with no such sentence on screen it stays at the top.
  const offerAt = offer && lines.find((l) => l.id === offer.lineId);
  const under = (l) => html`${offerAt === l ? offerView() : ''}${after[l.k] ? raw(after[l.k]) : ''}`;
  // With a first edit, lines that are out are one thin row per place, not struck text between the others.
  const places = new Map(first && (tab === 'all' || tab === 'cuts') ? first.scissors.map((p) => [p.key, p]) : []);
  const row = (l) => {
    if (places.size && l.kind !== 'kept' && l.missed !== 'open') return places.has(l.k) ? scissorView(places.get(l.k), first, tab === 'cuts' ? { open: true, fixed: true } : {}) : '';
    return html`${lineView(doc, l, { clock, selected, focusLine, locked, marked: mark, fxNotes, over, slip: caps[l.k], loose: loose[l.k], ask: first?.asks[l.k], telling: first?.tellings[l.k], lineId: Boolean(first), hear })}${first?.tellings[l.k]?.open ? tellingList(l.k, first.tellings[l.k]) : ''}${under(l)}`;
  };
  return html`<div class="tools"><div class="seg" role="tablist" aria-label="${E.tabs}">${tabs}</div>${takes ? html`<a class="link" id="e-takes" href="#/takes/${encodeURIComponent(takes)}">${TAKES.entry}</a>` : ''}<span class="muted note">${timesNote(clock)}</span></div>
${offer && !offerAt ? offerView() : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}
<div class="tx" role="tabpanel">${tab === 'effects' ? html`${suggest ? suggestButton() : ''}${effectsElsewhere(doc, fxNotes)}` : ''}${lines.length ? lines.map(row) : tab === 'effects' && doc.elsewhere.length ? '' : html`<p class="muted">${E.noLines}</p>`}</div>`;
}
