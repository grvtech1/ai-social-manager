// App v5 (UI3 Settings slice C3): the Riso engine card as markup. It is drawn ONLY while the saved Riso switch is exactly on (the older screen's own rule): with
// the switch off, unknown or not read yet, this returns nothing at all, so the page has no trace of a feature that is turned off. The two changes (make a new
// pack, activate a pack by its name) are not drawn on a phone (the card says "Do this on the laptop" instead). Neither one makes a video. Pure: state in,
// markup out (core/html.js escapes every value, the typed pack name included). Nothing here carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { whenText } from './ops.text.model.js';
import { button, headView, lineView, stateLine, messageView, confirmView, laptopLine } from './ops.view.parts.js';

const PART = 'riso';
const sub = (text) => html`<p class="set-hint">${text}</p>`;

/** "Active pack: a1b2c3d4e5f6. Made: 3 Dec, 14:30. Files: 42." A value the app did not report says so, never a zero. */
function engineLine(engine, timeZone) {
  if (!engine.scratchConfigured) return S.riso.notSet;
  if (!engine.activeSha) return S.riso.noneActive;
  const made = whenText(engine.createdAt, timeZone) || S.notReported;
  const files = engine.fileCount === null ? S.notReported : String(engine.fileCount);
  return `${S.riso.activeLabel}: ${engine.activeSha}. ${S.riso.madeLabel}: ${made}. ${S.riso.filesLabel}: ${files}.`;
}

function actions(locked, typed) {
  const update = button({ act: 'act', kind: 'riso-update', fid: 'riso-update', part: PART, label: S.riso.updateButton, locked });
  const activate = button({ act: 'act', kind: 'riso-activate', fid: 'riso-activate', part: PART, label: S.riso.activateButton, locked });
  const field = html`<div class="ops-pick"><label class="set-label" for="ops-riso-sha">${S.riso.shaLabel}</label><input class="set-in" id="ops-riso-sha" data-fid="pick:riso" type="text" maxlength="12" autocomplete="off" spellcheck="false" data-ops-pick="riso" aria-describedby="ops-riso-sha-hint" value="${typed}"><span class="set-hint" id="ops-riso-sha-hint">${S.riso.shaHint}</span></div>`;
  return html`<div class="ops-act">${update}</div><div class="ops-act">${field}${activate}</div>`;
}

/** The room old voice takes use, with the button that deletes them (laptop only). */
function takesView(takes, phone, locked) {
  if (!takes) return sub(S.riso.takesNotRead);
  if (!takes.count) return sub(S.riso.takesNone);
  const line = (takes.count === 1 ? S.riso.takesOne : S.riso.takesLine).replace('{n}', takes.count).replace('{mb}', takes.mb);
  return html`${sub(line)}${phone ? '' : html`<div class="ops-act">${button({ act: 'act', kind: 'riso-free-takes', fid: 'riso-free-takes', part: PART, label: S.riso.takesButton, locked })}</div>`}`;
}

/** The Riso engine card, or '' while the Riso switch is not exactly on. */
export function risoView(state, { phone, timeZone, picks }) {
  const src = state.src.riso;
  if (src.data?.enabled !== true) return '';
  const locked = state.busy !== null || src.reading;
  const top = html`${headView(PART, { locked: state.busy !== null, busy: src.reading })}${sub(S.riso.sub)}`;
  const note = html`${messageView(state.notes.riso, PART)}${state.confirm?.part === PART ? confirmView(state.confirm) : ''}`;
  const engine = src.data.engine;
  if (!engine) return html`${top}${stateLine(PART, src.status === 'failed' ? src : { status: 'failed', kind: 'other' })}${note}`;
  const doable = engine.scratchConfigured && !phone;
  const body = phone ? laptopLine() : doable ? actions(locked, picks.riso ?? '') : '';
  return html`${top}${lineView(PART, engineLine(engine, timeZone))}${body}${takesView(src.data.takes, phone, locked)}${note}`;
}
