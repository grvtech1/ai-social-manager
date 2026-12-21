// App v5 P1C (PR C4): the insert panel on the right. Pure. The chosen insert ("Insert 2 0:17 - 0:24"), its words, the AI
// PICK note with Undo (an AI insert only), and "Show over these words": Text card, 3D, Real screen, Paper drawing (last;
// he picks it, the AI never does), No insert. 3D and Real screen say what they wait for. A sentence with no insert
// can get one from the same buttons.
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { lineTime, insertSpan, clockText } from './clock.model.js';
import { noteLine } from './insert-note.model.js';
import { lineSpeed, speedLine } from './speed.model.js';
import { speedView } from './speed.view.js';

const E = STRINGS.edit;
const LOOKS = Object.freeze(['text', '3d', 'screen', 'paper', 'none']);
const WAITS = Object.freeze({ '3d': E.waits3d, screen: E.waitsScreen });
const PICTURE = Object.freeze({ '3d': 'look-3d', screen: 'look-screen', paper: 'look-riso' });

function lookButton(look, current) {
  const on = look === current;
  const frame = look === 'text' ? html`<span class="fr ecard"><span>${E.looks.text}</span></span>`
    : look === 'none' ? html`<span class="fr none"></span>`
      : html`<span class="fr ${PICTURE[look]}"></span>`;
  return html`<button type="button" class="op${on ? ' on' : ''}" data-look="${look}" aria-pressed="${on ? 'true' : 'false'}">${frame}<span class="nm"><b>${E.looks[look]}</b>${on ? html`<span class="use">${E.inUse}</span>` : ''}</span>${WAITS[look] ? html`<span class="wt">${WAITS[look]}</span>` : ''}</button>`;
}

const looksView = (current) => html`<h3 class="sh">${E.showOver}</h3><div class="opts">${LOOKS.map((l) => lookButton(l, current))}</div>`;

/** Phase 1: the speed buttons of the sentence the selection is in ('' when there is none). */
const speedOf = (doc, selected) => {
  const line = speedLine(doc, selected);
  return line ? speedView({ current: lineSpeed(doc, line) }) : '';
};

/** { doc, clock, selected: { insert: n } | { line: k } | null, notes } -> the panel. `notes`: why a card is not in the video (the notes the draft carries). */
export function insertPanelView({ doc, clock, selected, notes = [] }) {
  const ins = selected?.insert ? doc.inserts.find((x) => x.n === selected.insert) : null;
  if (ins) {
    const span = insertSpan(doc, clock, ins);
    const words = doc.words.slice(ins.fromWord, ins.toWord + 1).map((w) => w.text).join(' ');
    const note = noteLine(notes.find((x) => x.takeId === ins.takeId && x.fromWord === ins.fromWord), ins.n);
    return html`<div class="ih"><b>${fmt(E.insert, { n: ins.n })}</b><span class="tm">${span ? `${clockText(span.from)} - ${clockText(span.to)}` : E.allCut}</span></div>
<p class="quote">"${words}"</p>${note ? html`<p class="muted pickline">${linked(note)}</p>` : ''}${ins.by === 'ai' && ins.why ? aiPick({ reason: ins.why, undoId: 'ins' }) : ''}${speedOf(doc, selected)}${looksView(ins.look)}`;
  }
  const line = Number.isInteger(selected?.line) ? doc.lines[selected.line] : null;
  if (line && line.kind === 'kept') {
    const words = line.words.filter((i) => doc.words[i].kept).map((i) => doc.words[i].text).join(' ');
    return html`<div class="ih"><b>${fmt(E.lineTitle, { at: clockText(lineTime(doc, clock, line)) })}</b></div><p class="quote">"${words}"</p>${speedOf(doc, selected)}${looksView('none')}`;
  }
  return html`<p class="muted pickline">${E.pickLine}</p>`;
}
