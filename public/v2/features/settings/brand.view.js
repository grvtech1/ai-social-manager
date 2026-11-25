// R4-V2 P7-S2: Settings > Brand and look. Five tabs: Brand, Colours and cards, Presenter, Brand memory, Theme. The fields go through the save bar;
// the presenter photo upload and the theme act at once (their cards say so). The animated rig is shown read-only: its paths live in data\local-tools.json.
// Section contract: render(host, rest, params, ctx) -> { destroy }. ctx: { edits, laptop, api, say, refresh }.
import { html, mount } from '../../core/dom.js';
import { button } from '../../ui/button.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { segmented } from '../../ui/segmented.js';
import { STRINGS } from '../../strings/en.js';
import { appendCards, mountForm, setBusy, showCardError } from './settings-b.form.js';
import { FIELDS, TAB_ORDER } from './settings-b.fields.js';
import { failText } from '../../core/request.js';

const T = STRINGS.settingsB;
const P = T.photoCard;
const BUSY = Object.freeze({ buttons: ['pps-photo-save', 'pps-photo-remove'], inputs: ['pps-photo-file', 'pps-photo-consent'] });
const THEMES = Object.freeze(['auto', 'light', 'dark']);
const soft = (promise) => promise.catch(() => null);

/** `hasId`: a photo is set in the settings (even when its file is missing), so there is something to remove. */
export function photoCard(current, hasId = Boolean(current)) {
  const shown = current ? html`<div class="pps-photo"><img src="${current.url}" alt="${T.photoCard.alt}" width="160"></div>` : html`<p class="hint">${T.photoCard.none}</p>`;
  return html`<section class="pps-card" aria-labelledby="pps-photo-h"><h3 class="pps-card-h" id="pps-photo-h">${T.photoCard.title}</h3><p class="hint">${T.photoCard.body}</p>${shown}
<div class="field-box"><label class="field-label" for="pps-photo-file">${T.photoCard.file}</label><input class="input" type="file" id="pps-photo-file" accept=".png,.jpg,.jpeg"></div>
<label class="pps-check"><input type="checkbox" id="pps-photo-consent"><span>${T.photoCard.consent}</span></label>
<p class="err pps-err" id="pps-photo-err" hidden></p>
<div class="pps-row">${button({ label: T.photoCard.save, action: 'photo-save', id: 'pps-photo-save' })}${hasId ? button({ label: T.photoCard.remove, variant: 'quiet', action: 'photo-remove', id: 'pps-photo-remove' }) : ''}</div><p class="hint">${T.photoCard.immediate}</p></section>`;
}

function rigCard(status) {
  const R = T.rigCard;
  return html`<details class="pps-card pps-fold"><summary>${R.title}</summary><p class="hint">${R.body}</p>
<dl class="pps-facts"><dt>${R.rig}</dt><dd>${status?.rigDir ?? R.notSet}</dd><dt>${R.tool}</dt><dd>${status?.rhubarbPath ?? R.notSet}</dd></dl>${status?.configured ? html`<p class="hint">${R.ready}</p>` : ''}</details>`;
}

function themeCard(now) {
  const options = THEMES.map((value) => ({ value, label: STRINGS.theme[value] }));
  return html`<section class="pps-card" aria-labelledby="pps-theme-h"><h3 class="pps-card-h" id="pps-theme-h">${T.themeCard.title}</h3><p class="hint">${T.themeCard.body}</p>${segmented({ name: 'pps-theme', label: T.themeCard.label, options, value: now })}</section>`;
}

/** Presenter tab: the photo (upload acts at once) and the read-only rig. Returns the function that stops listening. */
export function presenterCards(panel, ctx) {
  const paint = ctx.paint ?? mount;
  const root = appendCards(panel, html`<div id="pps-photo-slot"></div><div id="pps-rig-slot"></div>`, { paint: ctx.paint });
  let alive = true; // answers arrive later and the page may not be attached yet, so "connected" is not the test
  const $ = (id) => root.querySelector(`#${id}`);
  let busy = false;
  let sent = null; // { key, id } of a photo that uploaded but could not be set yet
  const err = (text, controlId = null) => { showCardError(root, 'pps-photo-err', text, controlId); if (text) ctx.say('assertive', text); };
  const busyOn = (on) => { busy = on; setBusy(root, BUSY, on); };

  async function drawPhoto() {
    const assets = (await soft(ctx.api('GET', '/api/assets'))) ?? [];
    const id = ctx.edits.baselineValue('presenter.photoAssetId');
    const current = assets.filter((a) => a.kind === 'presenter_photo').find((a) => a.id === id) ?? null;
    if (!alive) return;
    paint($('pps-photo-slot'), photoCard(current, Boolean(id)));
    $('pps-photo-slot').querySelector('.pps-photo img')?.addEventListener('error', () => paint($('pps-photo-slot').querySelector('.pps-photo'), html`<p class="hint">${T.photoCard.missing}</p>`));
    if (!ctx.laptop) root.querySelectorAll('input, button').forEach((el) => { el.disabled = true; });
  }
  drawPhoto();
  soft(ctx.api('GET', '/api/presenter/animated/status')).then((status) => { if (alive) paint($('pps-rig-slot'), rigCard(status)); });

  async function savePhoto() {
    if (busy) return;
    const file = $('pps-photo-file').files?.[0];
    if (!file) return err(P.needFile, 'pps-photo-file');
    if (!$('pps-photo-consent').checked) return err(P.needConsent, 'pps-photo-consent');
    err('');
    busyOn(true);
    let uploaded = false;
    const key = `${file.name}|${file.size}|${file.lastModified}`;
    try {
      try {
        // A retry after "saved but not in use yet" uses the photo that is already uploaded, so no second asset is made.
        let assetId = sent?.key === key ? sent.id : null;
        if (!assetId) {
          const q = new URLSearchParams({ kind: 'presenter_photo', usage_rights: 'owned', voice_consent: '1', filename: file.name });
          const asset = await ctx.api('POST', `/api/assets?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'image/jpeg' } });
          assetId = asset.id;
          sent = { key, id: assetId };
        }
        uploaded = true;
        await ctx.api('PUT', '/api/settings', { presenter: { photoAssetId: assetId } });
      } catch (e) {
        err(failText(e, uploaded ? P.notInUse : P.failed));
        return;
      }
      sent = null;
      ctx.say('polite', P.saved); // the photo is set; a page that cannot refresh afterwards does not make that untrue
      await finish();
    } finally { busyOn(false); }
  }

  /** After a change that went through: re-read the settings, draw the card again, and (only then, the redraw would erase it) say if the re-read failed. */
  async function finish() {
    const fresh = await ctx.refresh().then(() => true, () => false);
    busyOn(false);
    await drawPhoto();
    if (!fresh) err(T.page.refreshLate);
  }

  async function removePhoto(btn) {
    if (busy) return;
    busy = true; // while the question is open, a second click must not open another
    const yes = await (ctx.confirm ?? confirmDialog)({ title: P.removeTitle, body: P.removeBody, confirmLabel: P.removeConfirm, cancelLabel: P.removeCancel, danger: true, opener: btn });
    if (!yes) { busy = false; return; }
    busyOn(true);
    try {
      try {
        await ctx.api('PUT', '/api/settings', { presenter: { photoAssetId: '' } });
      } catch (e) {
        err(failText(e, P.removeFailed));
        return;
      }
      ctx.say('polite', P.removed);
      await finish();
    } finally { busyOn(false); }
  }
  const onClick = (ev) => {
    const btn = ctx.laptop ? ev.target.closest?.('button[data-action]') : null;
    if (btn?.dataset.action === 'photo-save') savePhoto();
    else if (btn?.dataset.action === 'photo-remove') removePhoto(btn);
  };
  root.addEventListener('click', onClick);
  return () => { alive = false; root.removeEventListener('click', onClick); };
}

/** Theme tab: the choice is the shell's own (kept in this browser); it applies at once. */
function themeCards(panel, ctx) {
  const doc = panel.ownerDocument;
  const attr = doc.documentElement.getAttribute('data-theme');
  const root = appendCards(panel, themeCard(THEMES.includes(attr) ? attr : 'auto'), { local: true, paint: ctx.paint });
  const onChange = (ev) => {
    const value = ev.target?.value;
    if (!THEMES.includes(value)) return;
    globalThis.dispatchEvent(new CustomEvent('app:theme', { detail: value }));
    ctx.say('polite', T.themeCard.said.replace('{name}', STRINGS.theme[value]));
  };
  root.addEventListener('change', onChange);
  return () => root.removeEventListener('change', onChange);
}

const EXTRA = Object.freeze({ presenter: presenterCards, theme: themeCards });

export async function render(host, _rest, _params, ctx) {
  const tabs = TAB_ORDER.brand.map((id) => ({ id, defs: FIELDS.brand[id], extra: EXTRA[id] }));
  return mountForm(host, { section: 'brand', tabs, ctx, label: T.tabsLabel.brand });
}
