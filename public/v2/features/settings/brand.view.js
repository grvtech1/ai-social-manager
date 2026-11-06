// R4-V2 P7-S2: Settings > Brand and look. Five tabs: Brand, Colours and cards, Presenter, Brand memory, Theme. The fields go through the save bar;
// the presenter photo upload and the theme act at once (their cards say so). The animated rig is shown read-only: its paths live in data\local-tools.json.
// Section contract: render(host, rest, params, ctx) -> { destroy }. ctx: { edits, laptop, api, say, refresh }.
import { html, mount } from '../../core/dom.js';
import { button } from '../../ui/button.js';
import { segmented } from '../../ui/segmented.js';
import { STRINGS } from '../../strings/en.js';
import { appendCards, mountForm } from './settings-b.form.js';
import { FIELDS, TAB_ORDER } from './settings-b.fields.js';

const T = STRINGS.settingsB;
const THEMES = Object.freeze(['auto', 'light', 'dark']);
const soft = (promise) => promise.catch(() => null);

function photoCard(current) {
  const shown = current ? html`<div class="pps-photo"><img src="${current.url}" alt="${T.photoCard.alt}" width="160"></div>` : html`<p class="hint">${T.photoCard.none}</p>`;
  return html`<section class="pps-card" aria-labelledby="pps-photo-h"><h3 class="pps-card-h" id="pps-photo-h">${T.photoCard.title}</h3><p class="hint">${T.photoCard.body}</p>${shown}
<div class="field-box"><label class="field-label" for="pps-photo-file">${T.photoCard.file}</label><input class="input" type="file" id="pps-photo-file" accept=".png,.jpg,.jpeg"></div>
<label class="pps-check"><input type="checkbox" id="pps-photo-consent"><span>${T.photoCard.consent}</span></label>
<p class="err pps-err" id="pps-photo-err" hidden></p>
<div class="pps-row">${button({ label: T.photoCard.save, action: 'photo-save', id: 'pps-photo-save' })}</div><p class="hint">${T.photoCard.immediate}</p></section>`;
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
  const err = (text) => { const e = $('pps-photo-err'); if (!e) return; e.textContent = text; e.hidden = !text; if (text) ctx.say('assertive', text); };

  async function drawPhoto() {
    const assets = (await soft(ctx.api('GET', '/api/assets'))) ?? [];
    const id = ctx.edits.baselineValue('presenter.photoAssetId');
    const current = assets.filter((a) => a.kind === 'presenter_photo').find((a) => a.id === id) ?? null;
    if (!alive) return;
    paint($('pps-photo-slot'), photoCard(current));
    $('pps-photo-slot').querySelector('.pps-photo img')?.addEventListener('error', () => paint($('pps-photo-slot').querySelector('.pps-photo'), html`<p class="hint">${T.photoCard.missing}</p>`));
    if (!ctx.laptop) root.querySelectorAll('input, button').forEach((el) => { el.disabled = true; });
  }
  drawPhoto();
  soft(ctx.api('GET', '/api/presenter/animated/status')).then((status) => { if (alive) paint($('pps-rig-slot'), rigCard(status)); });

  async function savePhoto() {
    const file = $('pps-photo-file').files?.[0];
    if (!file) return err(T.photoCard.needFile);
    if (!$('pps-photo-consent').checked) return err(T.photoCard.needConsent);
    err('');
    try {
      const q = new URLSearchParams({ kind: 'presenter_photo', usage_rights: 'owned', voice_consent: '1', filename: file.name });
      const asset = await ctx.api('POST', `/api/assets?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'image/jpeg' } });
      await ctx.api('PUT', '/api/settings', { presenter: { photoAssetId: asset.id } });
      ctx.say('polite', T.photoCard.saved);
      await ctx.refresh();
      await drawPhoto();
    } catch (e) { err(e?.message ?? T.photoCard.needFile); }
  }
  const onClick = (ev) => { if (ctx.laptop && ev.target.closest?.('button[data-action="photo-save"]')) savePhoto(); };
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
