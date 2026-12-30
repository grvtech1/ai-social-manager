// App v5 P1D (PR D4): the selected shot panel. Pure: a larger 9:16 preview of the shot with its number, times and line,
// why it has this look (the AI PICK note, or "You chose this look"), the "Show this line as" tiles, and the side buttons
// ("Make it again", "Undo last change") with the note under them. Off on the phone with "Change this at the laptop".
import { html } from '../../core/html.js';
import { linked } from '../../ui/text-links.js';
import { icon } from '../../ui/icons.js';
import { aiPick } from '../../ui/ai-pick.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PAGECARD } from '../../strings/en.pagecard.js';
import { playsRecording, shotCards, shotOf, timeText } from './board.model.js';
import { recordingsLink } from '../files/way-in.view.js';
import { fullShot, madeLine, panelTiles, reuseButton, reuseNote, sideButtons, threeChoice } from './shot.model.js';
import { frameView, watchView } from './board.view.js';
import { freshView, previewTag, sourceView } from './preview.view.js';
import { optionsView } from './options.view.js';
import { makeReturn } from '../../core/return-target.js';
import { offAttr } from './off.js';
import { boxWords } from './clip-words.model.js';
import { clipExtraView } from './clip-words.view.js';
import { fileButton } from './line-file.view.js';

const M = STRINGS.make;
const langOf = (lang) => (lang ? html` lang="${lang}"` : '');

const spanText = (line) => {
  const from = timeText(line.start, false);
  const to = timeText(line.end, false);
  if (!from) return '';
  const span = to ? `${from} – ${to}` : from;
  return line.timeApprox ? fmt(M.about, { t: span }) : span;
};

/**
 * Why this look. Paper drawing is his hand pick only, so it always reads as his choice, whatever the answer's source says.
 * The AI PICK note has no Undo here: one plan pick covers every line, so undoing it from one shot would change the others;
 * the side "Undo last change" is this shot's undo (P1D-PLAN section 4).
 */
function whyView(line) {
  const mine = html`<p class="mk-mine">${icon('check', { small: true })}${M.youChose}</p>`;
  if (line.look === 'riso' || line.source === 'owner') return mine;
  if (line.source === 'ai' && line.reason) return aiPick({ reason: line.reason });
  return '';
}

function shotBox(state, line) {
  const card = shotCards(state).find((c) => c.lineId === line.lineId);
  const made = madeLine(state, line);
  return html`<div class="box mk-shotbox"><div class="mk-big">${frameView(card, { lang: state.lang, cls: 'mk-bfr' })}</div>
<div class="mk-info"><h3 id="mk-sel-h">${fmt(M.shotTitle, { n: line.n })} <span class="mk-span-t">${spanText(line)}</span></h3><p class="mk-line"${langOf(state.lang)}>“${line.text}”</p>${whyView(line)}${made ? html`<p class="mk-why mk-made">${made}</p>` : ''}${card.previewOnly ? html`<p class="mk-why">${previewTag(true)}</p>` : ''}${watchView(card, state.canWrite)}${freshView(card)}${sourceView(card)}</div></div>`;
}

/** An AI clip line: the box with what the clip shows, above the Make button: the words written with the script until he changes them. */
function shotTextBox(state, line, shotTexts, shotNotes, clipInfo) {
  const shot = line.look === 'clip' ? shotOf(state, line.lineId, 'clip') : null;
  if (line.look !== 'clip' || ['queued', 'making', 'paused'].includes(shot?.state)) return '';
  // W1.4: kept typing came back. This box has no saved version (the words only go out with Make this shot), so the button clears it.
  const note = shotNotes[line.lineId] === 'restored'
    ? html`<div class="confirm draft-note" role="status"><b>${STRINGS.draft.restored}</b><div class="acts"><button type="button" class="btn sm" data-shotdraft="discard">${STRINGS.draft.discardTyping}</button></div></div>` : '';
  return html`<div class="mk-shottext">${note}<label for="mk-shot-text">${M.clipShotLabel}</label>
<p class="mk-why" id="mk-shot-hint">${M.clipShotHint}</p>
<textarea id="mk-shot-text" class="mk-ta" rows="3" maxlength="1000" data-shottext="${line.lineId}" aria-describedby="mk-shot-hint"${offAttr(!state.canWrite)}>${boxWords(clipInfo?.versionId === state.versionId ? clipInfo : null, line.lineId, shotTexts[line.lineId])}</textarea></div>`;
}

/** A made AI clip is watched in its own tab (a plain link: nothing plays by itself). */
function watchLink(state, line) {
  const shot = line.look === 'clip' ? shotOf(state, line.lineId, 'clip') : null;
  return shot?.state === 'ready' && shot.previewUrl ? html`<p class="mk-watch"><a href="${shot.previewUrl}" target="_blank" rel="noopener">${M.watchClip}</a></p>` : '';
}

/** The engine's queue was full when this shot was asked for: a visible status (not an error) with what to do; the button stays on to try again. */
const waitView = (wait) => (wait?.message
  ? html`<p class="mk-wait" role="status"><b>${M.waitTitle}</b> ${wait.message} <span class="mk-fix"><b>${M.state.fix}</b> ${wait.fix || M.fixGeneric}</span></p>` : '');

/** What the 3D shot shows: Word, Repair, or the object the line names. A press only chooses; the choice goes out with Make it again (a made shot says it still shows the old one). */
function choiceView(state, line, { busy, draft }) {
  const c = threeChoice(state, line, draft);
  if (!c) return '';
  const one = (key, label) => html`<button type="button" data-act="three-${key}" aria-pressed="${c.on === key ? 'true' : 'false'}"${offAttr(c.off, c.wait || busy)}>${label}</button>`;
  return html`<div class="mk-three"><p class="mk-three-h" id="mk-three-h">${M.three.label}</p><div class="mk-mode" role="group" aria-labelledby="mk-three-h">${one('word', M.three.word)}${one('repair', M.three.repair)}${line.object3d ? one('object', fmt(M.three.thing, { name: line.object3d })) : ''}</div>
<p class="mk-why">${M.three.hint}${line.object3d ? ` ${M.three.thingHint}` : ''}</p>${c.on === 'gauge' || c.on === 'compare' ? html`<p class="mk-why">${M.three.object}</p>` : ''}${c.changed ? html`<p class="mk-why mk-fresh" role="status">${M.three.old}</p>` : ''}</div>`;
}

/** The full-size 3D shot of the line (P06 C1): its state sentence, why it waits or failed, and its one button; or the one off sentence. Nothing for any other line. */
function fullView(state, line, { busy, savedNow, back, draft }) {
  const f = fullShot(state, line, { savedNow, draft });
  if (!f) return '';
  if (f.off) return html`<p class="mk-why mk-full-off">${linked(f.off, { back })}</p>`;
  const b = f.button;
  const button = b ? html`<button type="button" class="btn sm" data-act="${b.act}"${offAttr(b.off, b.why !== '' || busy)}${b.see ? html` aria-describedby="${b.see}"` : b.why ? html` aria-describedby="mk-full-why"` : ''}>${b.label}</button>
${b.why && state.canWrite ? html`<p class="mk-why" id="mk-full-why">${b.why}</p>` : ''}` : '';
  return html`<div class="mk-full"><p class="mk-why mk-full-say">${f.say}</p>${f.detail ? html`<p class="mk-why">${f.detail}</p>` : ''}${f.reason ? html`<p class="mk-why">${f.reason}</p>` : ''}${f.note ? html`<p class="mk-why mk-full-note">${f.note}</p>` : ''}${button}</div>`;
}

/** The file he chooses for the line (a clip from one of his reels, his own Paper drawing): its one button, and for a clip the second of the reel it starts at. */
function reuseView(state, line, { busy, reuseFrom }) {
  const b = reuseButton(state, line);
  if (!b) { const note = reuseNote(state, line); return note ? html`<p class="mk-why" id="mk-reuse-why">${note}</p>` : ''; } // the reason the button is not here
  const start = b.from ? html`<label for="mk-reuse-from">${M.reuse.startLabel}</label><input id="mk-reuse-from" type="number" min="0" step="0.1" inputmode="decimal" placeholder="0" value="${reuseFrom[line.lineId] ?? ''}" data-reusefrom="${line.lineId}" aria-describedby="mk-reuse-hint"${offAttr(b.off)}><p class="mk-why" id="mk-reuse-hint">${M.reuse.startHint}</p>` : '';
  return html`<div class="mk-reuse">${start}<button type="button" class="btn sm" data-act="${b.act}"${offAttr(b.off, busy)}>${b.label}</button></div>`;
}

function sideBox(state, line, { session, busy, error, remaking, shotTexts, shotNotes, wait, savedNow, reuseFrom, draft, back, clipInfo, clipCopy, fileDone }) {
  const b = sideButtons(state, line, { ...session, draft });
  const phone = !state.canWrite;
  const remakeWait = b.remake.disabled || busy || remaking === line.lineId;
  const remake = b.remake.hidden ? '' : html`<button type="button" class="btn sm" data-act="remake"${offAttr(phone, remakeWait)}${b.remakeSeen ? html` aria-describedby="${b.remakeSeen}"` : ''}>${icon('redo', { small: true })}${remaking === line.lineId ? M.remaking : b.remake.label}</button>
${b.remakeWhy && state.canWrite ? html`<p class="mk-why" id="mk-remake-why">${b.remakeWhy}</p>` : ''}${b.pageHref ? html`<a class="btn sm" href="${b.pageHref}">${PAGECARD.title}</a>` : ''}`;
  return html`<div class="box mk-side">${b.laptop ? html`<p class="mk-laptop" role="status">${b.laptop}</p>` : ''}${shotTextBox(state, line, shotTexts, shotNotes, clipInfo)}${choiceView(state, line, { busy, draft })}
${remake}${waitView(wait)}${clipExtraView(state, line, { clipInfo, clipCopy })}${fullView(state, line, { busy, savedNow, back, draft })}${reuseView(state, line, { busy, reuseFrom })}${playsRecording(line) ? recordingsLink() : ''}${fileButton(state, line, fileDone?.lineId === line.lineId ? fileDone.text : '')}
<button type="button" class="btn sm q" data-act="undo"${offAttr(phone, b.undo.disabled || busy)}>${icon('undo', { small: true })}${b.undo.label}</button>
${watchLink(state, line)}<p class="mk-note">${b.note}</p>${b.makeNote ? html`<p class="mk-note mk-paper-run">${b.makeNote}</p>` : ''}${errorView(error)}</div>`;
}

/** A failed change on this shot: what went wrong and a visible Fix. */
export const errorView = (error) => (error?.message ? html`<p class="mk-err" role="alert">${icon('warn', { small: true })}<span>${error.message} <span class="mk-fix"><b>${M.state.fix}</b> ${error.fix || M.fixGeneric}</span></span></p>` : '');

/** ui = { session: { changes, mixPickId }, busy, error ({ where: 'shot', message, fix }), remaking (lineId), shotTexts, shotNotes ({ lineId: 'restored' }), wait ({ lineId, message, fix }), savedNow ([lineId]: saved in this visit), reuseFrom ({ lineId: the seconds he typed for the clip }), threeAction ({ lineId: 'word' | 'repair' }: his choice for a 3D shot, not made yet) }. */
export function detailView(state, line, { session = {}, busy = false, error = null, remaking = null, shotTexts = {}, shotNotes = {}, wait = null, savedNow = [], reuseFrom = {}, threeAction = {}, clipInfo = null, clipCopy = null, fileDone = null } = {}) {
  if (!line) return '';
  const mine = error?.where === 'shot' ? error : null;
  // A sentence that sends him to a Settings switch remembers this video and this shot, so Settings can bring him back to it (U1a).
  const back = makeReturn({ route: 'make', id: state.id, shot: line.lineId, n: line.n });
  return html`<section class="mk-sel" aria-labelledby="mk-sel-h">${shotBox(state, line)}
<div class="box mk-optbox"><h3>${M.showAs}</h3>${optionsView(panelTiles(state, line), { lang: state.lang, busy, back })}</div>
${sideBox(state, line, { session, busy, error: mine, remaking, shotTexts, shotNotes, wait: wait?.lineId === line.lineId ? wait : null, savedNow, reuseFrom, draft: threeAction[line.lineId], back, clipInfo, clipCopy, fileDone })}</section>`;
}
