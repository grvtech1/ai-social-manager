// Effects in his words: the paper tag after the words of an effect, the row in the sentence's dock and the marks under
// the film strip. Pure views; a press on any of them opens the panel (fx.route.js).
import { html } from '../../core/html.js';
import { FX, fill } from '../../strings/en.effects.js';
import { effectsOnLine, labelOf, nameOf, noteFor, wordsText } from './fx.model.js';

/** The tag of one effect. A note from the server changes its ink and adds "Look here"; the screen reader hears the note. */
export function fxTag(doc, effect, { fxNotes = [], locked = false } = {}) {
  const label = labelOf(effect);
  const note = noteFor(fxNotes, effect.id);
  const say = [fill(FX.tag, { label, words: wordsText(doc, effect.fromWord, effect.toWord) }), note?.message, FX.keysHint].filter(Boolean).join('. ').replace(/\.\./g, '.');
  const inner = html`${label}${note ? html` <b>${note.drawn === false ? FX.leftTag : FX.lookHere}</b>` : ''}`;
  return locked
    ? html`<span class="fxtag${note ? ' look' : ''}">${inner}</span> `
    : html`<button type="button" class="fxtag${note ? ' look' : ''}" data-fx="${effect.id}" aria-label="${say}">${inner}</button> `;
}

/** The dock's "Effects" row: what this sentence has, and Add effect (the way in on a phone, where words cannot be dragged). */
export function effectRow(doc, line, { fxNotes = [] } = {}) {
  const tags = effectsOnLine(doc, line).map((e) => fxTag(doc, e, { fxNotes }));
  return html`<div class="efx-row"><h3 class="sh">${FX.row}</h3><div class="efx-tags">${tags}<button type="button" class="btn sm" data-fxline="${line.k}">${FX.add}</button></div></div>`;
}

const onWords = (e, words) => fill(FX.onWords, { name: nameOf(e.effect), words });
const leftNote = (notes, id) => notes.find((n) => n.id === id && !n.drawn);

/** The line above Next: what will be in the video (every effect and its words), then each one the video leaves out, with why. */
export function effectsLine(doc, notes = []) {
  const said = (e) => onWords(e, wordsText(doc, e.fromWord, e.toWord));
  const inside = doc.effects.filter((e) => !leftNote(notes, e.id));
  const left = doc.effects.filter((e) => leftNote(notes, e.id))
    .map((e) => fill(FX.leftOut, { what: said(e), why: leftNote(notes, e.id).message }));
  return [...(inside.length ? [fill(FX.listed, { list: inside.map(said).join(', ') })] : []), ...left].join(' ');
}

/** Effects whose words are on another recording: their words cannot be shown here, but they can be removed. */
export const effectsElsewhere = (doc, notes = []) => (doc.elsewhere.length ? html`<ul class="fx-else">${doc.elsewhere.map((e) => {
  const note = leftNote(notes, e.id);
  return html`<li><span>${fill(FX.elsewhere, { what: onWords(e, e.heard) })}${note ? `. ${fill(FX.leftElse, { why: note.message })}` : ''}</span> <button type="button" class="link" data-fxremove="${e.id}">${FX.remove}</button></li>`;
})}</ul>` : '');

/** All that stands under the head's sentence about effects, or ''. */
export function effectsHead(doc, notes = [], { off = false } = {}) {
  const line = effectsLine(doc, notes);
  if (!line && !doc.elsewhere.length) return '';
  return html`${off ? html`<p><b>${FX.off}</b></p>` : ''}${line ? html`<p>${line}</p>` : ''}${effectsElsewhere(doc, notes)}`;
}

const pct = (x) => `${Math.round(Math.min(100, Math.max(0, x)) * 100) / 100}%`;

/** One thin track under the inserts: a mark over the words of each effect, at their place on his take. */
export function effectMarks(doc, seconds) {
  if (!doc.effects.length || !(seconds > 0)) return '';
  const marks = doc.effects.map((e) => {
    const from = doc.words[e.fromWord].start;
    const long = Math.max(seconds / 120, doc.words[e.toWord].end - from);
    return html`<svg class="fxm" data-fx="${e.id}" x="${pct((from / seconds) * 100)}" y="0" width="${pct((long / seconds) * 100)}" height="100%" role="button" tabindex="0" aria-label="${labelOf(e)}"><rect x="0" y="0" width="100%" height="100%" rx="2"/></svg>`;
  });
  return html`<svg class="fxtrk">${marks}</svg>`;
}
