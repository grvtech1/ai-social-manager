// UI3 step 8 S4: the dock of the chosen sentence. It sits right under that sentence in the transcript (the words he is working on), so there is no column on the right and
// no sentence picker above the text. It holds: the AI note of an insert (with its Undo), Speed of this part, "Show over these words" as a compact row with the one in use
// marked, and the slot the sentence tools (Compare takes, Suggest cuts) draw into. Pure; no times and no copy of the words (they are right above it).
import { html, raw } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS } from '../../strings/en.js';
import { noteLine } from './insert-note.model.js';
import { lineSpeed, speedLine } from './speed.model.js';
import { speedView } from './speed.view.js';
import { effectRow } from './fx.tags.view.js';
import { WAYS } from '../../strings/en.edit-changes.js';

const E = STRINGS.edit;
const LOOKS = Object.freeze(['text', '3d', 'screen', 'paper', 'none']);
const WAITS = Object.freeze({ '3d': E.waits3d, screen: E.waitsScreen });

/** The number of the sentence that carries the dock for `selected` ({ line: k } or { insert: n }); null when there is none (nothing chosen, or a sentence that is left out). */
export const dockLine = (doc, selected) => speedLine(doc, selected)?.k ?? null;

// The small picture of each look (the same pictures as the looks on Make); a text card and "No insert" are drawn by CSS.
const PIC = Object.freeze({ text: 'p-text', '3d': 'look-3d', screen: 'look-screen', paper: 'look-riso', none: 'p-none' });

const lookButton = (look, current) => {
  const on = look === current;
  return html`<button type="button" class="op${on ? ' on' : ''}" data-look="${look}" aria-pressed="${on ? 'true' : 'false'}"><span class="pic ${PIC[look]}">${on ? html`<span class="use">${E.inUse}</span>` : ''}</span><span class="nm">${E.looks[look]}</span>${WAITS[look] ? html`<span class="why">${WAITS[look]}</span>` : ''}</button>`;
};

const looksView = (current) => html`<div class="elooks"><h3 class="sh">${E.showOver}</h3><div class="opts" role="group" aria-label="${E.showOver}">${LOOKS.map((l) => lookButton(l, current))}</div></div>`;

/**
 * From this sentence to a real web page on it and to his files, in the row the sentence tools have. A saved page makes a new version of the video, which
 * changes not yet saved here could not follow: with `unsaved` the page waits for Next. video: { id, lines (the take plan's, each with its sceneId), unsaved }.
 */
function waysView(line, video) {
  if (!video?.id) return '';
  const scene = video.lines?.find((l) => l.id === line.id)?.sceneId;
  const page = !scene ? '' : video.unsaved ? html`<span class="muted dock-way">${WAYS.pageLater}</span>`
    : html`<a class="link dock-way" href="#/page/${encodeURIComponent(video.id)}/${encodeURIComponent(scene)}?from=edit">${WAYS.page}</a>`;
  return html`${page}<a class="link dock-way" href="#/files">${WAYS.files}</a>`;
}

/** { doc, selected: { insert: n } | { line: k } | null, notes, onScreen } -> the dock, or '' when no sentence is chosen. `onScreen`: its first row, the caption of the sentence (cap.view.js). `notes`: why a card is not in the video (the notes the draft carries). */
export function dockView({ doc, selected, notes = [], fxNotes = [], onScreen = '', video = null }) {
  const line = speedLine(doc, selected);
  if (!line) return '';
  const ins = selected?.insert ? doc.inserts.find((x) => x.n === selected.insert) : null;
  const note = ins ? noteLine(notes.find((x) => x.takeId === ins.takeId && x.fromWord === ins.fromWord), ins.n) : '';
  const pick = ins && ins.by === 'ai' && ins.why ? aiPick({ reason: ins.why, undoId: 'ins' }) : '';
  return html`<div class="edock" role="group" aria-label="${E.dock}">${raw(onScreen)}${note ? html`<p class="muted pickline">${linked(note)}</p>` : ''}${pick}${speedView({ current: lineSpeed(doc, line) })}${looksView(ins ? ins.look : 'none')}<div class="edrow"><div id="e-line-actions"></div>${effectRow(doc, line, { fxNotes })}${waysView(line, video)}<button type="button" class="btn sm" data-dock="close">${E.dockClose}</button></div></div>`;
}
