// App v5 (UI3 Settings slice C2, personalization): the Personalization group as markup. Pure: state in, markup out (core/html.js escapes every value).
// The frame is written once: each card has its name, the one plain label of what it reaches, its words and (on a laptop) its empty file, words and consent
// controls, which are never given a value and never ticked. The status, the buttons, the question and the message of a card are regions of their own, drawn
// again when the state changes, so a file or a sentence that is being typed is never wiped by something else being drawn. A phone gets words only.
import { html, raw } from '../../core/html.js';
import { personal as P } from '../../strings/en.personal.js';
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { fieldHref } from './settings.model.js';
import { fill, scopeOf, localMediaUrl, memorySummary, voiceGroups, READY_IDS } from './personal.model.js';
import { button, chip, messageView, partLine, confirmView } from './personal.parts.js';

export const REGIONS = Object.freeze(['top', 'sample', 'ref-state', 'ref-act', 'photo-state', 'photo-act', 'memory', 'machine', 'ready']);

const scopeLine = (card) => html`<p class="per-scope"><span class="set-hint">${P.scopeLabel}:</span> <span class="chip" data-tone="off" data-scope="${scopeOf(card)}">${P.scopes[scopeOf(card)]}</span></p>`;
const head = (card, title) => html`<div class="acc-head"><h3 id="per-h-${card}">${title}</h3></div>${scopeLine(card)}`;
const card = (id, inner) => html`<section class="set-card acc-card per-card" id="per-${id}" aria-labelledby="per-h-${id}" tabindex="-1" data-card="${id}">${inner}</section>`;
const hint = (text) => html`<p class="set-hint per-text">${text}</p>`;

function fileField(which, label, accept) {
  return html`<div class="per-field"><label class="set-label" for="per-${which}-file">${label}</label><input class="set-in" type="file" id="per-${which}-file" accept="${accept}" data-per-input="file" data-fid="${which}-file"></div>`;
}
const consentField = (which, label) => html`<label class="set-opt per-consent"><input type="checkbox" id="per-${which}-consent" data-per-input="consent" data-fid="${which}-consent"><span>${label}</span></label>`;

/** The fixed frame of the group: written once (and again when the page is written again, or when it turns into a phone's page). */
export function personalSkeletonView({ phone = false } = {}) {
  const ref = P.ref;
  const photo = P.photo;
  const refForm = phone ? '' : html`<div class="per-form">${fileField('ref', ref.fileLabel, '.wav,.mp3')}<div class="per-field"><label class="set-label" for="per-ref-words">${ref.wordsLabel}</label><textarea class="set-in" id="per-ref-words" rows="3" maxlength="500" data-per-input="words" data-fid="ref-words"></textarea></div>${consentField('ref', ref.consentLabel)}</div>`;
  const photoForm = phone ? '' : html`<div class="per-form">${fileField('photo', photo.fileLabel, '.png,.jpg,.jpeg')}${consentField('photo', photo.consentLabel)}</div>`;
  const sample = card('sample', html`${head('sample', P.sample.title)}${hint(P.sample.body)}<div data-region="sample"></div>`);
  const refCard = card('ref', html`${head('ref', ref.title)}${hint(ref.body)}${hint(ref.where)}${hint(ref.after)}<div data-region="ref-state"></div>${refForm}<div data-region="ref-act"></div>`);
  const photoCard = card('photo', html`${head('photo', photo.title)}${hint(photo.body)}${hint(photo.where)}${hint(photo.after)}<div data-region="photo-state"></div>${photoForm}<div data-region="photo-act"></div>`);
  const memory = card('memory', html`${head('memory', P.memory.title)}${hint(P.memory.body)}<div data-region="memory"></div>`);
  const machine = card('machine', html`${head('machine', P.machine.title)}${hint(P.machine.body)}<div data-region="machine"></div>`);
  const ready = card('ready', html`${head('ready', P.ready.title)}${hint(P.ready.body)}<div data-region="ready"></div>`);
  return html`<div data-region="top"></div>${sample}${refCard}${photoCard}${memory}${machine}${ready}`;
}

const reading = (part) => part.status === 'idle' || part.status === 'loading';

function topRegion(state, { phone }) {
  const note = phone ? html`<p class="set-note" data-tone="info">${P.phoneLine}</p>` : '';
  const again = phone ? '' : html`<div class="acc-act">${button({ act: 'refresh', fid: 'refresh', label: P.refresh, small: true, locked: state.busy !== null })}</div>`;
  return html`${note}${again}${messageView(state.message, 'group')}`;
}

const MODEL = new Map([['ready', 'modelReady'], ['missing', 'modelMissing'], ['unknown', 'modelUnknown']]);

function sampleRegion(state, { phone }) {
  const model = state.tools.data ? html`<p class="set-hint per-text" data-model="${state.tools.data.model}">${P.sample[MODEL.get(state.tools.data.model) ?? 'modelUnknown']}</p>` : '';
  const making = state.sample.status === 'making';
  const status = making ? html`<p class="acc-state" role="status">${P.sample.making}</p>` : state.sample.status === 'ready' ? html`<p class="acc-state" role="status">${P.sample.ready}</p>` : '';
  const url = state.sample.status === 'ready' ? localMediaUrl(state.sample.url) : null;
  const audio = url ? html`<audio class="per-audio" controls src="${url}" data-per-audio aria-label="${P.sample.audio}"></audio>` : '';
  const act = phone ? '' : html`<div class="acc-act">${button({ act: 'play', fid: 'play', label: P.sample.button, primary: true, locked: making, busy: making })}<a class="tlink" href="${fieldHref('production.voice.provider')}">${P.sample.openVoice}</a></div>`;
  return html`${model}${act}${status}${audio}${messageView(state.message, 'sample')}`;
}

const CONSENT = new Map([['given', 'consentGiven'], ['none', 'consentNone'], ['unlisted', 'consentUnlisted'], ['unknown', 'consentUnknown']]);
const consentLine = (words, consent) => html`<p class="set-hint per-text" data-consent="${CONSENT.has(consent) ? consent : 'unknown'}">${words[CONSENT.get(consent) ?? 'consentUnknown']}</p>`;

function refState(state) {
  const part = state.ref;
  if (reading(part) || part.status === 'failed') return partLine(part, { id: 'ref' });
  const d = part.data;
  if (d.state !== 'saved') return html`<p class="key-state">${chip('off', P.states.off)} <span>${P.ref.none}</span></p>`;
  const now = fill(P.ref.now, { day: d.day ? fill(P.ref.onDay, { day: d.day }) : '' });
  const words = d.words ? html`<p class="per-words"><span class="set-hint">${P.ref.said}</span>${d.words}</p>` : '';
  return html`<p class="key-state">${chip('ok', P.states.ok)} <span>${now}</span></p>${words}${consentLine(P.ref, d.consent)}`;
}

function photoState(state) {
  const part = state.photo;
  if (reading(part) || part.status === 'failed') return partLine(part, { id: 'photo' });
  const d = part.data;
  if (d.state !== 'set') return html`<p class="key-state">${chip('off', P.states.off)} <span>${P.photo.none}</span></p>`;
  const url = localMediaUrl(d.url);
  const picture = url ? html`<div class="per-photo"><img src="${url}" alt="${P.photo.alt}" width="160"></div>` : html`<p class="set-hint per-text" data-missing>${d.found === false && d.consent === 'unlisted' ? P.photo.missing : P.photo.unread}</p>`;
  return html`<p class="key-state">${chip('ok', P.states.ok)} <span>${P.photo.now}</span></p>${picture}${consentLine(P.photo, d.consent)}`;
}

/** The buttons, the question and the message of one of the two upload cards. `known` = the part was read, so a Remove makes sense. */
function actRegion(which, state, { phone }) {
  const w = P[which];
  const part = state[which];
  const message = messageView(state.message, which);
  if (phone || reading(part)) return message;
  const here = state.busy === which;
  const locked = state.busy !== null;
  const there = which === 'ref' ? part.data?.state === 'saved' : part.data?.state === 'set';
  const doing = state.doing === `${which}-save` ? w.saving : state.doing === `${which}-remove` ? w.removing : null;
  const busyLine = here && doing ? html`<p class="acc-state" role="status">${doing}</p>` : '';
  const buttons = html`${button({ act: `save-${which}`, fid: `save:${which}`, label: w.save, primary: true, locked, busy: here && state.doing === `${which}-save` })}${there ? button({ act: `remove-${which}`, fid: `remove:${which}`, label: w.remove, locked, busy: here && state.doing === `${which}-remove` }) : ''}`;
  const c = state.confirm && state.confirm.kind.startsWith(`${which}-`) ? state.confirm.kind : null;
  const saving = c === `${which}-save`;
  const sure = !c ? '' : confirmView({ kind: c, part: which, title: saving ? w.saveTitle : w.removeTitle, body: saving ? w.saveBody : w.removeBody, confirmLabel: saving ? w.saveConfirm : w.removeConfirm });
  return html`<div class="acc-act">${buttons}</div>${sure}${busyLine}${message}`;
}

const memLabel = (name) => V2.settingsB.f[`memory.${name}`]?.label ?? name;

function memoryRegion(memory) {
  const summary = memorySummary(memory);
  const lists = summary.map((s) => {
    const body = !s.lines.length ? html`<p class="set-hint">${P.memory.empty}</p>` : s.name === 'notes' ? html`<p class="per-notes">${s.lines[0]}</p>` : html`<ul class="per-lines">${s.lines.map((l) => html`<li>${l}</li>`)}</ul>`;
    const count = s.name === 'notes' || !s.lines.length ? '' : html` <span class="set-hint">${fill(s.lines.length === 1 ? P.memory.lines.one : P.memory.lines.other, { n: s.lines.length })}</span>`;
    return html`<div class="per-mem" data-memory="${s.name}"><h4>${memLabel(s.name)}${count}</h4>${body}</div>`;
  });
  return html`${lists}<div class="acc-act"><a class="tlink" href="${fieldHref('memory.doList')}">${P.memory.edit}</a></div>`;
}

const voiceGroup = (g) => html`<details class="per-voices" data-lang="${g.code}"${g.open ? raw(' open') : ''}><summary>${g.label || P.machine.windowsNoLanguage} · ${fill(g.names.length === 1 ? P.machine.voiceCount.one : P.machine.voiceCount.other, { n: g.names.length })}</summary><ul class="acc-rows">${g.names.map((n) => html`<li>${n}</li>`)}</ul></details>`;

const readyLine = (id, ok) => {
  const key = ok ? 'yes' : 'no';
  return html`<li data-ready="${id}" data-ok="${key}"><b>${P.ready.names[id]}</b> <span class="chip" data-tone="${ok ? 'ok' : 'warn'}">${P.ready.marks[key]}</span><p class="set-hint per-text">${P.ready[key][id]}</p></li>`;
};

function readyRegion({ ready }, { phone }) {
  if (phone) return html`<p class="set-hint">${P.ready.phone}</p>`;
  const busy = ready.status === 'loading';
  const lines = ready.status === 'ready' ? html`<ul class="acc-rows checks">${READY_IDS.map((id) => readyLine(id, ready.data[id]))}</ul>` : '';
  const said = busy ? P.ready.checking : ready.status === 'failed' ? P.ready.failed : ready.status === 'ready' ? P.ready.done : '';
  const label = ready.status === 'idle' ? P.ready.check : P.ready.again;
  return html`<p class="per-text" role="status" aria-live="polite">${said}</p>${lines}<div class="acc-act">${button({ act: 'ready', fid: 'ready', label, small: true, locked: busy, busy })}</div>`;
}

function machineRegion(state) {
  const d = state.tools.data;
  if (!d) return reading(state.tools) ? html`<p class="acc-state" role="status">${P.loading}</p>` : partLine(state.tools, { id: 'machine' });
  const voices = d.windows === 'off' ? html`<p class="set-hint">${P.machine.windowsOff}</p>`
    : d.windows === null ? html`<p class="set-hint">${P.readFailed}</p>`
      : d.windows.length ? html`${voiceGroups(d.windows).map(voiceGroup)}<p class="set-hint">${P.machine.windowsHelp}</p>`
        : html`<p class="set-hint">${P.machine.windowsNone}</p><p class="set-hint">${P.machine.windowsHelp}</p>`;
  const rig = d.rig === 'ready' ? P.machine.rigReady : d.rig === 'none' ? P.machine.rigNone : P.machine.rigUnknown;
  return html`<h4>${P.machine.windowsTitle}</h4>${voices}<h4>${P.machine.rigTitle}</h4><p class="per-text" data-rig="${d.rig}">${rig}</p>`;
}

/** Every region's markup from the controller's state: { [region]: markup }. `phone` = this page may not change anything (no button, no field). `memory` = the saved brand memory. */
export function personalRegionViews(state, { phone = false, memory = {} } = {}) {
  const ctx = { phone };
  return Object.freeze({
    top: topRegion(state, ctx),
    sample: sampleRegion(state, ctx),
    'ref-state': refState(state),
    'ref-act': actRegion('ref', state, ctx),
    'photo-state': photoState(state),
    'photo-act': actRegion('photo', state, ctx),
    memory: memoryRegion(memory),
    machine: machineRegion(state),
    ready: readyRegion(state, ctx),
  });
}
