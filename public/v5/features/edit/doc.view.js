// App v5 P1C (PR C4): his words as a document. Pure: the doc model in, escaped markup out (core/html.js). No style
// attribute. Each word of a kept or left-out sentence is a button (click = keep or cut, Shift+click = a range); retake
// copies are plain struck text; pauses are information chips; inserts are highlighted runs with their look tag.
import { html, raw } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { visibleLines } from './doc.model.js';
import { lineTime, clockText } from './clock.model.js';

const E = STRINGS.edit;
export const LOOK_CLASS = Object.freeze({ text: 'lk-text', '3d': 'lk-3d', screen: 'lk-screen', paper: 'lk-paper' });
const TABS = Object.freeze([['all', E.tabAll, 'all'], ['cuts', E.tabCuts, 'cuts'], ['inserts', E.tabInserts, 'inserts']]);

// An estimated word (time not measured) cannot be cut: plain text with the reason, never a button.
// On a draft made on an older version no word can be cut either: plain text with the reason (Reset first).
const wordButton = (w, locked, marked) => (w.est
  ? html`<span class="w est" title="${E.notMeasured}">${w.text}</span>`
  : locked ? html`<span class="w${w.cut ? ' cut' : ''}" title="${E.resetFirst}">${w.text}</span>` : html`<button type="button" class="w${w.cut ? ' cut' : ''}${marked ? ' sel' : ''}" data-w="${w.i}" aria-pressed="${w.cut ? 'true' : 'false'}">${w.text}</button>`);
const pauseChip = (p) => html`<span class="pz" data-pz="${p.afterWord}">${fmt(E.pauseChip, { s: Number(p.seconds).toFixed(1) })}</span>`;

/** One line's words: runs inside an insert are wrapped in its highlight, followed by the look tag; pause chips between. */
function lineWords(doc, line, selected, locked, marked) {
  const pauseAfter = new Map(doc.pauses.map((p) => [p.afterWord, p]));
  const runs = line.words.reduce((out, i) => {
    const n = doc.words[i].insert;
    const last = out.at(-1);
    if (last && last.n === n && n) return [...out.slice(0, -1), { n, words: [...last.words, i] }];
    return [...out, { n, words: [i] }];
  }, []);
  const parts = (words) => words.map((i) => html`${wordButton(doc.words[i], locked, marked.has(i))}${pauseAfter.has(i) ? html` ${pauseChip(pauseAfter.get(i))}` : ''} `);
  return runs.map((run) => {
    if (!run.n) return parts(run.words);
    const ins = doc.inserts[run.n - 1];
    const on = selected?.insert === ins.n ? ' on' : '';
    return html`<span class="ins ${LOOK_CLASS[ins.look]}${on}" data-ins="${ins.n}">${parts(run.words)}</span><button type="button" class="tag ${LOOK_CLASS[ins.look]}" data-ins="${ins.n}" aria-label="${fmt(E.insert, { n: ins.n })}">${E.looks[ins.look]}</button>${ins.allCut ? html`<span class="pz">${E.allCut}</span>` : ''} `;
  });
}

function lineView(doc, line, { clock, selected, focusLine, locked, marked }) {
  const focus = focusLine === line.k ? ' focus' : '';
  if (line.kind === 'retake') {
    return html`<p class="ln retake${focus}" data-line="${line.k}"><span class="ts"></span><span class="rt">${line.words.map((i) => doc.words[i].text).join(' ')}</span> <span class="pz">${E.retake}</span></p>`;
  }
  const at = lineTime(doc, clock, line);
  const dropped = line.kind === 'dropped';
  const time = html`<button type="button" class="ts" data-goline="${line.k}">${dropped ? '' : clockText(at)}</button>`;
  return html`<p class="ln${dropped ? ' dropped' : ''}${focus}" data-line="${line.k}">${time}${lineWords(doc, line, selected, locked, marked)}${dropped ? html`<span class="pz">${E.leftOut}</span>` : ''}</p>`;
}

const offerView = () => html`<div class="confirm" role="alert"><b>${E.leaveOutWhy}</b><div class="acts"><button type="button" class="btn sm k" data-offer="drop">${E.leaveOut}</button><button type="button" class="btn sm" data-offer="cancel">${E.keepIt}</button></div></div>`;

/**
 * The document box head (tabs with counts, the times note) and the lines of the chosen tab.
 * opts: { tab, clock, selected: { insert } | { line } | null, focusLine, offer (show "Leave out this sentence"), error, locked (a draft of an older version: words are plain text),
 * after: { [sentence number]: markup } (the dock of the chosen sentence, the selection bar: each is put right under its sentence) }.
 */
export function docView(doc, { tab = 'all', clock, selected = null, focusLine = null, offer = null, error = '', locked = false, after = {}, marked = [] } = {}) {
  const mark = new Set(marked);
  const tabs = TABS.map(([key, name, countKey]) => html`<button type="button" role="tab" aria-selected="${key === tab ? 'true' : 'false'}" data-tab="${key}"${key === tab ? '' : html` tabindex="-1"`}>${name} <span class="ct">${doc.counts[countKey]}</span></button>`);
  const lines = visibleLines(doc, tab);
  // The question about a sentence stands under that sentence (so it is in view when a lower one is meant); with no such sentence on screen it stays at the top.
  const offerAt = offer && lines.find((l) => l.id === offer.lineId);
  const under = (l) => html`${offerAt === l ? offerView() : ''}${after[l.k] ? raw(after[l.k]) : ''}`;
  return html`<div class="tools"><div class="seg" role="tablist" aria-label="${E.tabs}">${tabs}</div><span class="muted note">${E.timesNote}</span></div>
${offer && !offerAt ? offerView() : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}
<div class="tx" role="tabpanel">${lines.length ? lines.map((l) => html`${lineView(doc, l, { clock, selected, focusLine, locked, marked: mark })}${under(l)}`) : html`<p class="muted">${E.noLines}</p>`}</div>`;
}
