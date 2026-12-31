// Notes on a finished video: markup. Pure (core/html.js escapes every value). No black button: Approve is the screen's.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { NOTES as N } from '../../strings/en.video-notes.js';
import { stamp } from './video-notes.model.js';

const at = (words, note) => fmt(words, { at: stamp(note.second) });

/** Beside the video: the button. */
export const addView = (label) => html`<button type="button" class="btn sm vn-new" data-vn-new>${label}</button><p class="vn-help vn-hint">${N.addHelp}</p>`;

/** On a posted video, in the paper: the way to a note he had started before. New ones are not made there. */
export const restView = (label) => html`<button type="button" class="btn sm" data-vn-new>${label}</button>`;

/** The paper the notes stand on. Each part is drawn by itself, so a list that changes never touches what he is typing. */
export const frameView = () => html`<section class="box vn-box" data-vn-box hidden aria-labelledby="vn-h"><h3 class="sh" id="vn-h">${N.heading}</h3><p class="vn-help" data-vn-newer hidden>${N.newer}</p><div data-vn-form></div><div data-vn-list></div><div data-vn-older></div><div data-vn-rest></div><div data-vn-foot></div><div class="vn-told"><p class="vn-say" data-vn-say role="status"></p><button type="button" class="btn sm" data-vn-undo hidden>${N.undo}</button></div><div data-vn-brief></div></section>`;

/** The one box he types in, for a new note or a changed one. Its words are set by script, exactly as he left them. */
export const formView = ({ title }) => html`<form class="vn-form" novalidate><label class="vn-label" for="vn-text">${title}</label><textarea id="vn-text" data-vn-text rows="3" placeholder="${N.what}" aria-describedby="vn-keys"></textarea><p class="vn-help" id="vn-keys">${N.keys}</p><div class="vn-acts"><button type="submit" class="btn sm" data-vn-save>${N.save}</button><button type="button" class="btn sm" data-vn-close>${N.close}</button><button type="button" class="btn sm" data-vn-use hidden></button></div></form>`;

/** A press on the note plays from its second (the screen's own data-seek). Where no video plays (a posted one) it is plain words. */
const play = (note, when, plays) => {
  const words = html`<b>${when}</b><span class="vn-words">${note.text}</span>`;
  return plays ? html`<button type="button" class="vn-play" data-seek="${note.second}">${words}</button>` : html`<p class="vn-play vn-plain">${words}</p>`;
};

const ways = (note) => html`<span class="vn-acts"><button type="button" class="btn sm" data-vn-change="${note.id}" aria-label="${at(N.changeName, note)}">${N.change}</button><button type="button" class="btn sm" data-vn-remove="${note.id}" aria-label="${at(N.removeName, note)}">${N.remove}</button></span>`;

const question = (note) => html`<span class="confirm vn-ask"><b>${N.ask}</b><button type="button" class="btn sm" data-vn-yes="${note.id}">${N.yes}</button><button type="button" class="btn sm" data-vn-no="${note.id}">${N.no}</button></span>`;

/** The notes of the video on screen. asking = the id he pressed Remove on; unsaved = ids with a change not saved yet; plays = a video plays here. */
export function listView(notes, { asking = null, unsaved = new Set(), plays = true }) {
  if (!notes.length) return '';
  return html`<ul class="vn-list" aria-label="${N.list}">${notes.map((note) => html`<li class="vn-note">${play(note, stamp(note.second), plays)}${asking === note.id ? question(note) : ways(note)}${unsaved.has(note.id) ? html`<p class="vn-help vn-wide">${N.unsaved}</p>` : ''}</li>`)}</ul>`;
}

const said = (note) => (note.said ? html`<p class="vn-help vn-said">${fmt(note.saidHow === 'estimated' ? N.saidAbout : N.said, { said: note.said })}</p>` : '');

/** A change he typed and did not save stays reachable when the note has become an earlier video's. */
const changeAgain = (note) => html`<button type="button" class="btn sm" data-vn-change="${note.id}" aria-label="${at(N.changeName, note)}">${N.change}</button>`;

/** The notes of an earlier video: its second and sentence, because times move in a new cut. */
export function olderView(notes, { unsaved = new Set(), plays = true } = {}) {
  if (!notes.length) return '';
  return html`<h4 class="vn-sub">${N.olderHeading}</h4>${plays ? html`<p class="vn-help">${N.olderHelp}</p>` : ''}<ul class="vn-list">${notes.map((note) => html`<li class="vn-note">${play(note, fmt(N.olderAt, { n: note.versionNo ?? '?', at: stamp(note.second) }), plays)}${said(note)}<span class="vn-acts">${unsaved.has(note.id) ? changeAgain(note) : ''}<button type="button" class="btn sm" data-vn-fixed="${note.id}" aria-label="${at(N.fixedName, note)}">${N.fixed}</button>${plays ? html`<button type="button" class="btn sm" data-vn-still="${note.id}" aria-label="${at(N.stillName, note)}">${N.still}</button>` : ''}</span>${unsaved.has(note.id) ? html`<p class="vn-help vn-wide">${N.unsaved}</p>` : ''}</li>`)}</ul>`;
}

export const footView = () => html`<button type="button" class="btn sm vn-copy" data-vn-copy>${N.copy}</button>`;

/** What was copied, to read (or to copy by hand where the browser refused); the status line above it says which. */
export const briefView = ({ text }) => html`<textarea class="vn-brief" readonly rows="10" aria-label="${N.briefLabel}">${text}</textarea><div class="vn-acts"><button type="button" class="btn sm" data-vn-hide>${N.hide}</button></div>`;

export const loadFailedView = () => html`<p class="vn-help">${N.loadFailed}</p><button type="button" class="btn sm" data-vn-retry>${N.retry}</button>`;
