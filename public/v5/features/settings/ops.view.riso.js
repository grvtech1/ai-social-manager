// App v5 (UI3 Settings slice C3): the Riso engine card as markup. It is drawn ONLY while the saved Riso switch is exactly on (the older screen's own rule): with
// the switch off, unknown or not read yet, this returns nothing at all, so the page has no trace of a feature that is turned off. The two changes (make a new
// pack, activate a pack by its name) are not drawn on a phone (the card says "Do this on the laptop" instead). Neither one makes a video. Pure: state in,
// markup out (core/html.js escapes every value, the typed pack name included). Nothing here carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { fill, whenText } from './ops.text.model.js';
import { button, lineView, partRow, saidOf, stateLine } from './ops.view.parts.js';

const sub = (text) => html`<p class="set-hint">${text}</p>`;
/** Both rows are on the page only while the switch of the paper reels is exactly on. */
const isOn = (state) => state.src.riso.data?.enabled === true;

/** "In use since 3 Dec, 2:30 pm." A value the app did not report says so, never a zero. */
function engineLine(engine, timeZone) {
  if (!engine.scratchConfigured) return S.riso.notSet;
  if (!engine.activeSha) return S.riso.noneActive;
  return fill(S.riso.made, { when: whenText(engine.createdAt, timeZone) || S.notReported });
}
const packLine = (e) => (e.activeSha ? sub(e.fileCount === null ? fill(S.riso.inUseNoFiles, { sha: e.activeSha }) : fill(S.riso.inUse, { sha: e.activeSha, files: e.fileCount })) : '');

function chooser(locked, typed) {
  const activate = button({ act: 'act', kind: 'riso-activate', fid: 'riso-activate', part: 'riso', label: S.riso.activateButton, locked });
  return html`<div class="ops-act"><div class="ops-pick"><label class="set-label" for="ops-riso-sha">${S.riso.shaLabel}</label><input class="set-in" id="ops-riso-sha" data-fid="pick:riso" type="text" maxlength="12" autocomplete="off" spellcheck="false" data-ops-pick="riso" aria-describedby="ops-riso-sha-hint" value="${typed}"><span class="set-hint" id="ops-riso-sha-hint">${S.riso.shaHint}</span></div>${activate}</div>`;
}

/** The room old voice takes use, with the button that deletes them (laptop only). */
export function takesView(state, ctx) {
  if (!isOn(state)) return '';
  const src = state.src.riso;
  const takes = src.data.takes;
  const line = !takes ? S.riso.takesNotRead : !takes.count ? S.riso.takesNone : fill(takes.count === 1 ? S.riso.takesOne : S.riso.takesLine, { n: takes.count, mb: takes.mb });
  const action = takes?.count && !ctx.phone ? button({ act: 'act', kind: 'riso-free-takes', fid: 'riso-free-takes', part: 'takes', label: S.riso.takesButton, small: false, locked: state.busy !== null || src.reading }) : '';
  return partRow('takes', { does: S.riso.takesDoes, line: lineView('takes', line), action, said: saidOf(state, 'takes'), ctx });
}

/** The engine of the paper reels: make a new one, and in the details choose which one is used. */
export function risoView(state, ctx) {
  if (!isOn(state)) return '';
  const src = state.src.riso;
  const engine = src.data.engine;
  const base = { does: S.riso.does, said: saidOf(state, 'riso'), ctx };
  if (!engine) return partRow('riso', { ...base, line: stateLine('riso', src.status === 'failed' ? src : { status: 'failed', kind: 'other' }) });
  const locked = state.busy !== null || src.reading;
  const doable = engine.scratchConfigured && !ctx.phone;
  const action = doable ? button({ act: 'act', kind: 'riso-update', fid: 'riso-update', part: 'riso', label: S.riso.updateButton, small: false, locked }) : '';
  return partRow('riso', { ...base, line: lineView('riso', engineLine(engine, ctx.timeZone)), action, body: html`${packLine(engine)}${doable ? chooser(locked, ctx.picks.riso ?? '') : ''}` });
}
