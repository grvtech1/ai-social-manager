// The strip in his text, under the sentence he works on: what a press does to the chosen words ("Cut 2 sentences and 3 words"), the one question before
// something of his goes along, and why something could not be done, with the way on. Pure; '' when there is nothing to show.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { CUT } from '../../strings/en.cut.js';
import { FX } from '../../strings/en.effects.js';
import { OVER } from '../../strings/en.over.js';
import { nameOf } from './fx.model.js';
import { isOver } from './over.model.js';

const E = STRINGS.edit;

const press = (what, name, first = '') => html`<button type="button" class="btn sm${first}" data-sel="${what}">${name}</button>`;
const counted = (n, one, many) => (n === 1 ? one : fmt(many, { n }));

/** What a step (cut.model.js stepOf) does, by what goes or comes back: "Cut 1 sentence and 3 words", "Put back 2 words". */
export function stepName({ out, count }) {
  const lines = count.lines ? counted(count.lines, CUT.lineOne, CUT.lines) : '';
  const words = count.words ? counted(count.words, CUT.wordOne, CUT.words) : '';
  return fmt(out ? CUT.cut : CUT.back, { what: lines && words ? fmt(CUT.both, { lines, words }) : lines || words });
}

/**
 * The bar. `selection` = selection.model.js selectionOf. `over`: the panel of a file over his words asks for words (over.route.js): 'move' = the
 * one that is there goes to these, 'new' = these do not do for one (the panel says why). The bar offers nothing else then. `play`: there is a video to play.
 */
export function selectionBarView({ step }, { over = null, play = true } = {}) {
  if (!step) return '';
  const uses = over === 'move' ? press('over', OVER.moveHere, ' k') : over ? ''
    : html`${press('apply', stepName(step), ' k')}${step.out ? html`${play ? press('play', OVER.play) : ''}${press('over', OVER.open)}${press('fx', FX.add)}` : ''}`;
  return html`<div class="esel" role="group" aria-label="${E.selected}">${uses}${press('clear', E.selClear)}</div>`;
}

/** The question: `things` of his go out along with the words of `step`. */
export const alongView = ({ step, things }) => html`<div class="confirm" role="alert"><b>${fmt(CUT.along, { things })}</b><div class="acts"><button type="button" class="btn sm k" data-offer="drop">${stepName(step)}</button><button type="button" class="btn sm" data-offer="cancel">${CUT.keep}</button></div></div>`;

const WAYS = Object.freeze({
  retry: () => html`<button type="button" class="btn sm" data-retry>${E.retry}</button>`,
  script: (id) => html`<a class="btn sm" href="#/script/${encodeURIComponent(id)}">${E.toScript}</a>`,
});
/** Why it could not be done. `act`: the way on that stands beside it, 'retry' or 'script' (of video `id`). */
export const saidView = ({ text, act = null }, id = '') => html`<div class="esaid" role="alert"><p class="say bad">${text}</p>${WAYS[act]?.(id) ?? ''}</div>`;
/** A caption of his that could not be saved, given back with its words: it stays until he saved a caption again or closes it. */
export const lostView = ({ text }) => html`<div class="esaid lost" role="alert"><p class="say bad">${text}</p><button type="button" class="btn sm" data-lostclose>${CS.closePanel}</button></div>`;
/** The same message in the captions sheet, which covers his words. The sheet's own Close is the one dismiss there; what he typed can be copied (`copy`: the
 *  button's words), and put back where that is exact (`back`: [{ n, label }]). */
export const lostSheetView = ({ text }, { copy = null, back = [] } = {}) => html`<div class="esaid lost" role="alert"><p class="say bad">${text}</p>${copy ? html`<button type="button" class="btn sm" data-cs="copylost">${copy}</button>` : ''}${back.map((b) => html`<button type="button" class="btn sm" data-cs="again:${b.n}">${b.label}</button>`)}</div>`;
/** The one strip: `parts` are the views above that stand in it now. */
export const stripView = (parts) => html`<div class="estrip">${parts}</div>`;

const NAMED = 3; // things of his that are named one by one
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const short = (text) => { const words = text.split(' '); return words.length > 6 ? `${words.slice(0, 6).join(' ')}…` : text; };
/**
 * What he made that goes out along with the words of a step, by name; '' when nothing does. A card the app put there is not asked about.
 * files: { [first word]: { name } } (over.model.js marksOf); captionOf(k): the caption he wrote for sentence k, or ''; shots: cut.model.js shotsOf.
 */
export function alongText({ out, with: along }, { files = {}, captionOf = () => '', shots = [] } = {}) {
  if (!out) return '';
  const names = [
    ...shots.map((kind) => (kind === 'page' ? CUT.page : CUT.shot)),
    ...along.inserts.filter((x) => x.by === 'owner').map((x) => (isOver(x) ? fmt(CUT.file, { name: files[x.fromWord]?.name ?? OVER.noName }) : x.text ? fmt(CUT.card, { name: short(x.text) }) : CUT.noName)),
    ...along.effects.map((e) => fmt(CUT.effect, { name: nameOf(e.effect) })),
    ...along.lines.map((l) => captionOf(l.k)).filter(Boolean).map((text) => fmt(CUT.caption, { name: short(text) })),
  ];
  const rest = names.length - NAMED;
  return LIST.format(rest > 1 ? [...names.slice(0, NAMED), fmt(CUT.more, { n: rest })] : names);
}
