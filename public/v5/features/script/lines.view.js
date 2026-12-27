// App v5 P1B (PR B4): the lines panel parts: one row per line (number, time, his words, tag button, frame), the look menu,
// the frame of a line, and the one note above the lines. Pure: state + ui in, markup out (core/html.js escapes every value).
// ui: { menu: { lineId, active } | null, lineErrors: { [lineId]: text }, lineBusy: lineId | null }.
// Tag colours come from the look's tag class (home.model.js LOOKS). Text card and Your face are both yellow: the word on the tag
// and the drawn card frame tell them apart.
import { html } from '../../core/html.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { LOOKS } from '../home/home.model.js';
import { menuLooks, roleText, clock, sharedSentence } from './lines.model.js';
import { lineEditView } from './line-edit.view.js';
import { waysView } from './ways.view.js';
import { tellView } from './tell.view.js';

const S = STRINGS.script;
const BY_KEY = Object.freeze(Object.fromEntries(LOOKS.map((l) => [l.key, l])));
const lang = (l) => (l ? html` lang="${l}"` : '');

/** The 40x56 frame of a line: a real image, the drawn text card, a bundled sample (captioned "Sample") or a neutral well. */
export function frameView(frame) {
  const well = html`<span class="fr none"></span>`;
  if (frame.kind === 'card') return html`<span class="fr txtcard"><span>${frame.text ?? ''}</span></span>`;
  if (!frame.url || frame.kind === 'none') return well;
  const img = html`<span class="fr"><img src="${frame.url}" alt="" loading="lazy" decoding="async"></span>`;
  return frame.kind === 'sample' ? html`<span class="frw">${img}<small class="smp">${S.sample}</small></span>` : img;
}

const menuView = (state, line, active) => html`<div class="lmenu" role="listbox" aria-label="${fmt(S.menuAria, { n: line.n })}" data-menu="${line.lineId}" tabindex="-1" data-hold="look">${menuLooks(state).map((m) => html`<button type="button" role="option" class="lo${m.key === active ? ' act' : ''}" data-pick="${m.key}" aria-selected="${m.key === line.look ? 'true' : 'false'}"><span class="tag ${m.tag}">${m.label}</span><span class="use">${m.use}</span>${m.note ? html`<small class="note">${m.note}</small>` : ''}</button>`)}</div>`;

const tagView = (line, open, off) => {
  const aria = html` aria-haspopup="listbox" aria-expanded="${open ? 'true' : 'false'}"`;
  const dis = off ? html` disabled` : '';
  const look = BY_KEY[line.look];
  if (line.unknownLook) return html`<button type="button" class="tag" data-look="other" data-tag="${line.lineId}"${aria} aria-label="${fmt(S.tagAria, { n: line.n, look: S.otherLook })}"${dis}>${S.otherLook}</button>`;
  if (!look) return html`<button type="button" class="btn sm lk-pick" data-tag="${line.lineId}"${aria} aria-label="${fmt(S.pickAria, { n: line.n })}"${dis}>${S.pickLook}</button>`;
  return html`<button type="button" class="tag ${look.tag}" data-look="${look.key}" data-tag="${line.lineId}"${aria} aria-label="${fmt(S.tagAria, { n: line.n, look: look.label })}"${dis}>${look.label}</button>`;
};

function rowView(state, line, ui, shared) {
  const { menu = null, lineErrors = {}, lineBusy = null } = ui;
  const open = menu?.lineId === line.lineId;
  const role = roleText(line.role);
  const error = lineErrors[line.lineId];
  const off = !state.canWrite || lineBusy === line.lineId;
  return html`<div class="ln${line.role === 'hook' ? ' hot' : ''}" role="listitem" data-line="${line.lineId}"><span class="n">${line.n}</span><span class="tm">${clock(line.at)}</span><div class="say"><span class="tw"${lang(state.lang)}>${line.narration}</span>${role ? html`<small class="role">${role}</small>` : ''}${line.unknownLook ? html`<small class="why">${S.otherLookNote}</small>` : line.source === 'ai' && line.reason && line.reason !== shared?.said ? html`<small class="why">${line.reason}</small>` : ''}${error ? html`<p class="say bad" role="alert">${error}</p>` : ''}${lineEditView(state, line, ui)}${waysView(state, line, ui.ways, { editing: ui.editLine === line.lineId })}${tellView(ui.tell, line.lineId)}</div><div class="lk">${tagView(line, open, off)}${line.source === 'owner' ? html`<span class="own">${S.own}</span>` : ''}${frameView(line.frame)}${open ? menuView(state, line, menu.active ?? line.look) : ''}</div></div>`;
}

/** Every line in script order; a sentence many of them share stands once above. */
export function linesView(state, ui = {}) {
  const shared = sharedSentence(state.lines);
  return html`${shared ? html`<p class="lines-all">${shared.text}</p>` : ''}<div class="lines" role="list">${state.lines.map((line) => rowView(state, line, ui, shared))}</div>`;
}

const noteView = (note, canWrite) => {
  if (note.kind === 'pick') return aiPick({ reason: note.reason, undoId: canWrite ? note.undoId : null });
  if (note.kind === 'planning') return html`<div class="pick-note" role="status" aria-live="polite">${S.planning}</div>`;
  return html`<div class="pick-note" role="status" aria-live="polite"><span>${S.note[note.kind]}</span><button type="button" class="btn sm" data-act="plan"${canWrite ? '' : html` disabled`}>${S.note.again}</button></div>`;
};

/**
 * notes = lookNotes(): the AI PICK with its reason and Undo, and under it planning, "taken back" or "no look yet" with a visible
 * Plan looks again. canWrite false (the phone): no Undo, and Plan looks again is disabled.
 */
export const lookNotesView = (notes, { canWrite }) => html`${notes.map((n) => noteView(n, canWrite))}`;
