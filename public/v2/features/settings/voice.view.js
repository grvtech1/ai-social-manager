// R4-V2 P7-S2: Settings > Voice and video. Six tabs of fields (voice, captions, video, sound and cuts, recordings, reel engine) drawn by settings-b.form.js,
// plus the voice cards that act at once and do not use the save bar: hear a sample, your cloned-voice clip, and the Windows voices on this PC.
// The Reel engine tab is two switches (fields, saved with the bar) and its status card (reel.view.js).
// Section contract (the route calls it): render(host, rest, params, ctx) -> { destroy }. ctx: { edits, laptop, api, say, refresh }.
import { html, mount } from '../../core/dom.js';
import { button } from '../../ui/button.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { STRINGS } from '../../strings/en.js';
import { appendCards, mountForm, setBusy, showCardError } from './settings-b.form.js';
import { FIELDS, TAB_ORDER } from './settings-b.fields.js';
import { parseControl, uploadErrorKey } from './settings-b.logic.js';
import { reelCards } from './reel.view.js';
import { failText } from '../../core/request.js';

const T = STRINGS.settingsB;
const C = T.voiceCard;
const BUSY = Object.freeze({ buttons: ['pps-ref-save', 'pps-ref-clear'], inputs: ['pps-ref-file', 'pps-ref-text', 'pps-ref-consent'] });
// which box an upload refusal is about (focus goes there)
const ERR_CONTROL = Object.freeze({ consent: 'pps-ref-consent', transcriptNeeded: 'pps-ref-text', transcriptLong: 'pps-ref-text', fileType: 'pps-ref-file', fileContent: 'pps-ref-file', other: null });
const KOKORO_PATH = 'production.voice.kokoroVoice';
const SPEED_PATH = 'production.voice.kokoroSpeed';
const MAX_CLIP_BYTES = 30 * 1024 * 1024;

const soft = (promise) => promise.catch(() => null);
const value = (panel, path, input) => panel.querySelector(`[data-path="${path}"] ${input}`)?.value;
const PROVIDER_PATH = 'production.voice.provider';
const CLONE_ENGINES = new Set(['indicf5', 'voxcpm2']);

function sampleCard() {
  return html`<section class="pps-card" aria-labelledby="pps-sample-h"><h3 class="pps-card-h" id="pps-sample-h">${C.previewTitle}</h3>
<p class="hint" id="pps-model-status"></p><p class="hint">${C.previewHint}</p>
<div class="pps-row">${button({ label: C.previewButton, icon: 'play', action: 'sample', id: 'pps-sample-btn' })}</div>
<audio class="pps-audio" id="pps-sample-audio" controls hidden aria-label="${C.previewAudio}"></audio></section>`;
}

export function referenceCard() {
  return html`<section class="pps-card" aria-labelledby="pps-ref-h"><h3 class="pps-card-h" id="pps-ref-h">${C.refTitle}</h3>
<p class="hint">${C.refBody}</p><p class="pps-status-line" id="pps-ref-status"></p><p class="hint">${C.refReplace}</p>
<div class="field-box"><label class="field-label" for="pps-ref-file">${C.refFile}</label><input class="input" type="file" id="pps-ref-file" accept=".wav,.mp3"></div>
<div class="field-box"><label class="field-label" for="pps-ref-text">${C.refTranscript}</label><textarea class="input" id="pps-ref-text" rows="3" maxlength="500"></textarea></div>
<label class="pps-check"><input type="checkbox" id="pps-ref-consent"><span>${C.refConsent}</span></label>
<p class="err pps-err" id="pps-ref-err" hidden></p>
<div class="pps-row">${button({ label: C.refSave, action: 'ref-save', id: 'pps-ref-save' })}${button({ label: C.refClear, variant: 'quiet', action: 'ref-clear', id: 'pps-ref-clear' })}</div>
<p class="hint">${C.immediate}</p></section>`;
}

function windowsCard(list) {
  const rows = (list ?? []).map((v) => html`<li><code>${v.name}</code> <span class="hint">${v.culture ?? ''}</span></li>`);
  return html`<section class="pps-card" aria-labelledby="pps-win-h"><h3 class="pps-card-h" id="pps-win-h">${C.windowsTitle}</h3>${rows.length ? html`<ul class="pps-list">${rows}</ul>` : html`<p class="hint">${C.windowsNone}</p>`}<p class="hint">${C.windowsHelp}</p></section>`;
}

/** Update which cards are hidden based on the current engine and whether a voice clip is ready. */
function syncEngineCards(root, engine, hasClip) {
  const isClone = CLONE_ENGINES.has(engine);
  const sampleSec = root.querySelector('[aria-labelledby="pps-sample-h"]');
  // Leaving Kokoro clears its model line, so coming back asks again instead of showing an old answer.
  const modelStatus = root.querySelector('#pps-model-status');
  if (engine !== 'kokoro' && modelStatus) modelStatus.textContent = '';
  const refSec = root.querySelector('[aria-labelledby="pps-ref-h"]');
  const winSlot = root.querySelector('#pps-win-slot');
  const readiness = root.querySelector('#pps-clone-readiness');
  if (sampleSec) sampleSec.hidden = engine !== 'kokoro';
  if (refSec) refSec.hidden = !isClone;
  if (winSlot) winSlot.hidden = engine !== 'sapi';
  if (readiness) readiness.hidden = !isClone || Boolean(hasClip);
}

/** The cards of the Voice tab. Returns the function that stops listening. */
export function voiceCards(panel, ctx) {
  const paint = ctx.paint ?? mount;
  const root = appendCards(panel, html`<p class="hint" id="pps-clone-readiness" hidden>${C.needsClip}</p>${sampleCard()}${referenceCard()}<div id="pps-win-slot"></div>`, { paint: ctx.paint });
  let alive = true; // the card is filled by answers that arrive later; the page may not be on screen yet, so "connected" is not the test
  const $ = (id) => root.querySelector(`#${id}`);
  let busy = false;
  let clipReady = false;
  const err = (text, controlId = null) => { showCardError(root, 'pps-ref-err', text, controlId); if (text) ctx.say('assertive', text); };

  const getEngine = () => panel.querySelector(`[data-path="${PROVIDER_PATH}"] select`)?.value ?? ctx.edits?.baselineValue?.(PROVIDER_PATH) ?? 'kokoro';

  const paintRef = (ref) => {
    clipReady = Boolean(ref?.ready);
    if (!$('pps-ref-status')) return; // ref card may be hidden; elements still in DOM so it's safe
    $('pps-ref-status').textContent = ref?.ready ? C.refNow.replace('{name}', ref.name ?? '') : C.refNone;
    $('pps-ref-clear').hidden = !ref?.ready;
    if (ref?.transcript && !$('pps-ref-text').value) $('pps-ref-text').value = ref.transcript;
    syncEngineCards(root, getEngine(), clipReady);
  };
  const loadRef = async () => paintRef(await soft(ctx.api('GET', '/api/settings/voice-ref')));

  const initialEngine = getEngine();
  syncEngineCards(root, initialEngine, false);
  if (CLONE_ENGINES.has(initialEngine)) loadRef();
  if (initialEngine === 'kokoro') soft(ctx.api('GET', '/api/voices/kokoro')).then((k) => { if (k) $('pps-model-status').textContent = k.modelReady ? C.modelReady : C.modelMissing; });
  if (initialEngine === 'sapi') soft(ctx.api('GET', '/api/voices')).then((list) => { if (alive) paint($('pps-win-slot'), windowsCard(list)); });

  // React to engine changes: show/hide cards, lazy-load data for the new engine
  let windowsLoaded = initialEngine === 'sapi';
  const onProviderChange = (ev) => {
    const ctl = ev.target.closest?.('.pps-ctl');
    if (!ctl || ctl.dataset.path !== PROVIDER_PATH) return;
    const eng = ctl.querySelector('select')?.value ?? getEngine();
    syncEngineCards(root, eng, clipReady);
    if (CLONE_ENGINES.has(eng) && !clipReady) loadRef();
    if (eng === 'kokoro' && !$('pps-model-status').textContent) soft(ctx.api('GET', '/api/voices/kokoro')).then((k) => { if (alive && k) $('pps-model-status').textContent = k.modelReady ? C.modelReady : C.modelMissing; });
    if (eng === 'sapi' && !windowsLoaded) { windowsLoaded = true; soft(ctx.api('GET', '/api/voices')).then((list) => { if (alive) paint($('pps-win-slot'), windowsCard(list)); }); }
  };
  panel.addEventListener('change', onProviderChange);

  async function sample(btn) {
    const speed = parseControl('number', value(panel, SPEED_PATH, 'input'), { min: 0.7, max: 1.4 });
    if (speed.error) { ctx.say('assertive', STRINGS.settingsB.errors.range.replace('{min}', '0.7').replace('{max}', '1.4')); return; }
    btn.setAttribute('aria-busy', 'true');
    ctx.say('polite', C.previewBusy);
    try {
      const r = await ctx.api('POST', '/api/voices/kokoro/preview', { voice: value(panel, KOKORO_PATH, 'select'), speed: speed.value });
      const audio = $('pps-sample-audio');
      audio.hidden = false;
      audio.src = r.url;
      await audio.play().catch(() => {});
    } catch { ctx.say('assertive', C.previewFailed); } finally {
      btn.removeAttribute('aria-busy');
    }
  }

  // One upload or removal at a time: a second click while one runs does nothing (a second upload would delete the first on the server).
  const busyOn = (on) => { busy = on; setBusy(root, BUSY, on); };
  const refreshSoft = async () => { try { await ctx.refresh(); } catch { err(T.page.refreshLate); } };

  async function saveRef() {
    if (busy) return;
    const file = $('pps-ref-file').files?.[0];
    const text = $('pps-ref-text').value.trim();
    if (!file) return err(C.refNeedFile, 'pps-ref-file');
    if (file.size > MAX_CLIP_BYTES) return err(C.refTooBig, 'pps-ref-file');
    if (!$('pps-ref-consent').checked) return err(C.refNeedConsent, 'pps-ref-consent');
    if (!text) return err(C.refNeedText, 'pps-ref-text');
    err('');
    busyOn(true);
    ctx.say('polite', C.refBusy);
    try {
      try {
        const q = new URLSearchParams({ filename: file.name, voice_consent: '1', transcript: text });
        await ctx.api('POST', `/api/settings/voice-ref?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'audio/wav' } });
      } catch (e) {
        const key = uploadErrorKey(e?.message);
        err(failText(e, C.err[key]), ERR_CONTROL[key]);
        return;
      }
      ctx.say('polite', C.refSaved); // the clip is saved; a page that cannot refresh afterwards does not make that untrue
      await loadRef();
      await refreshSoft();
    } finally { busyOn(false); }
  }

  async function clearRef(btn) {
    if (busy) return;
    busy = true; // while the question is open, a second click must not open another
    const yes = await (ctx.confirm ?? confirmDialog)({ title: C.refRemoveTitle, body: C.refRemoveBody, confirmLabel: C.refRemoveConfirm, cancelLabel: C.refRemoveCancel, danger: true, opener: btn });
    if (!yes) { busy = false; return; }
    busyOn(true);
    try {
      try {
        await ctx.api('DELETE', '/api/settings/voice-ref');
      } catch (e) {
        err(failText(e, C.refRemoveFailed));
        return;
      }
      ctx.say('polite', C.refCleared);
      await loadRef();
      await refreshSoft();
    } finally { busyOn(false); }
  }

  const onClick = (ev) => {
    const btn = ev.target.closest?.('button[data-action]');
    if (!btn || !ctx.laptop) return;
    if (btn.dataset.action === 'sample') sample(btn);
    else if (btn.dataset.action === 'ref-save') saveRef();
    else if (btn.dataset.action === 'ref-clear') clearRef(btn);
  };
  root.addEventListener('click', onClick);
  return () => { alive = false; root.removeEventListener('click', onClick); panel.removeEventListener('change', onProviderChange); };
}

export async function render(host, _rest, _params, ctx) {
  const kokoro = ctx.laptop ? await soft(ctx.api('GET', '/api/voices/kokoro')) : null;
  const serverOptions = kokoro?.voices?.length ? { [KOKORO_PATH]: kokoro.voices.map((v) => ({ value: v.id, label: v.label ?? v.id })) } : {};
  const extras = { voice: voiceCards, reel: reelCards }; // the cards that go under a tab's fields
  const tabs = TAB_ORDER.voice.map((id) => ({ id, defs: FIELDS.voice[id], extra: extras[id] }));
  const form = mountForm(host, { section: 'voice', tabs, ctx: { ...ctx, serverOptions }, label: T.tabsLabel.voice });
  return form;
}
