// R4-V2 P7-S2: the form of a Settings section. controlHtml() draws one setting with the P3 primitives (field, switch, segmented, option card);
// readControl() reads it back; mountForm() builds the tab panels, wires ONE delegated listener and reports every change to the edit store.
// Every control sits in a `.pps-ctl` wrapper that carries data-path and data-kind, so a change finds its setting without a lookup table.
// Words come from strings/en.js block `settingsB`, by setting path. A phone (laptop = false) gets the same page with every control disabled.
import { html, mount } from '../../core/dom.js';
import { attr, fmt } from '../../ui/button.js';
import { field } from '../../ui/field.js';
import { switchControl, bindSwitches } from '../../ui/switch.js';
import { segmented } from '../../ui/segmented.js';
import { optionCard } from '../../ui/option-card.js';
import { createTabs } from '../../ui/pp-tabs.js';
import { STRINGS } from '../../strings/en.js';
import { parseControl, formatControl, isShown, valueNow } from './settings-b.logic.js';

const T = STRINGS.settingsB;
const FIELD_TYPE = Object.freeze({ text: 'text', number: 'number', time: 'time', textarea: 'textarea', lines: 'textarea' });
const INPUT = 'input:not([type="radio"]):not([type="checkbox"]), textarea, select';

export const idFor = (path) => `pps-${String(path).replace(/[^a-z0-9]+/gi, '-')}`;
const words = (path) => T.f[path] ?? { label: path };
const optionLabel = (path, value) => T.opt[path]?.[value] ?? String(value);

/** The text of an error key for one field. */
export function errorText(code, def = {}) {
  return fmt(T.errors[code] ?? T.errors.number, { min: def.min ?? def.lineMin, max: def.max ?? def.lineMax });
}

const errorSlot = (id) => html`<p class="err pps-err" id="${id}-err" hidden></p>`;
const hintLine = (id, hint) => (hint ? html`<p class="hint" id="${id}-hint">${hint}</p>` : '');

function textLike(def, value, id) {
  const w = words(def.path);
  const attrs = { rows: def.kind === 'lines' || def.kind === 'textarea' ? 4 : undefined, step: def.kind === 'number' ? def.step ?? 'any' : undefined, min: def.kind === 'number' ? def.min : undefined, inputmode: def.kind === 'number' ? 'decimal' : undefined };
  const clean = Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== undefined));
  return field({ id, label: w.label, type: FIELD_TYPE[def.kind], value: formatControl(def.kind, value), hint: w.hint, max: def.kind === 'text' ? def.max : undefined, attrs: clean });
}

function selectControl(def, value, id, serverOptions) {
  const w = words(def.path);
  const list = serverOptions?.length ? serverOptions : def.options.map((v) => ({ value: v, label: optionLabel(def.path, v) }));
  const known = list.some((o) => o.value === value);
  const opts = list.map((o) => html`<option value="${o.value}"${attr('selected', o.value === value ? true : null)}>${o.label}</option>`);
  const odd = !known && value !== undefined && value !== null && value !== '' ? html`<option value="${value}" selected>${String(value)}</option>` : '';
  return html`<div class="field-box"><label class="field-label" for="${id}">${w.label}</label><select class="input" id="${id}" ${attr('aria-describedby', w.hint ? `${id}-hint` : null)}>${odd}${opts}</select>${hintLine(id, w.hint)}</div>`;
}

function segControl(def, value, id) {
  const w = words(def.path);
  const options = def.options.map((v) => ({ value: v, label: optionLabel(def.path, v) }));
  return html`<div class="field-box"><span class="field-label" id="${id}-l">${w.label}</span>${segmented({ name: def.path, label: w.label, options, value })}${hintLine(id, w.hint)}</div>`;
}

function switchRow(def, value, id) {
  const w = words(def.path);
  return html`<div class="pps-switch"><div class="pps-switch-text"><span class="pps-switch-label" id="${id}-l">${w.label}</span>${w.hint ? html`<span class="hint" id="${id}-hint">${w.hint}</span>` : ''}</div>${switchControl({ id, labelledBy: `${id}-l`, on: value === true })}</div>`;
}

function colourControl(def, value, id) {
  const w = words(def.path);
  const hex = /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : null; // no valid saved colour: the picker starts at the browser's own default
  return html`<div class="field-box"><label class="field-label" for="${id}">${w.label}</label><div class="pps-colour"><input class="pps-colour-input" type="color" id="${id}"${attr('value', hex)}><code class="pps-colour-code">${hex ?? ''}</code></div>${hintLine(id, w.hint)}</div>`;
}

function multiControl(def, value, id) {
  const w = words(def.path);
  const picked = new Set(Array.isArray(value) ? value : []);
  const cards = def.options.map((v) => optionCard({ type: 'checkbox', name: def.path, value: v, title: optionLabel(def.path, v), checked: picked.has(v) }));
  return html`<fieldset class="pps-multi"><legend class="field-label">${w.label}</legend><div class="pps-multi-row">${cards}</div>${hintLine(id, w.hint)}</fieldset>`;
}

/** One setting as markup. `serverOptions` ([{ value, label }]) replaces the options of a select whose list the server knows. */
export function controlHtml(def, value, { serverOptions = null, hidden = false } = {}) {
  const id = idFor(def.path);
  let inner;
  if (def.kind === 'select') inner = selectControl(def, value, id, def.optionsFromServer ? serverOptions : null);
  else if (def.kind === 'seg') inner = segControl(def, value, id);
  else if (def.kind === 'switch') inner = switchRow(def, value, id);
  else if (def.kind === 'color') inner = colourControl(def, value, id);
  else if (def.kind === 'multi') inner = multiControl(def, value, id);
  else inner = textLike(def, value, id);
  return html`<div class="pps-ctl" data-path="${def.path}" data-kind="${def.kind}"${hidden ? ' hidden' : ''}>${inner}${errorSlot(id)}</div>`;
}

/**
 * The markup of one tab: its fields in order; the ones marked `level: 'more'` go into a collapsed area at the end.
 * A field with `showIf` that does not apply (showValue: the pending value, else the saved one) is drawn hidden, so a
 * change can bring it back at once (syncShown); it keeps its saved value. A tab whose fields all wait on another choice
 * says so instead of standing empty.
 */
export function panelHtml(section, tabId, defs, { value, showValue = value, serverOptions = {}, hasEdit = () => false }) {
  const shownNow = (d) => isShown(d, showValue);
  const draw = (d) => controlHtml(d, value(d.path), { serverOptions: serverOptions[d.path], hidden: !shownNow(d) });
  const mainDefs = defs.filter((d) => d.level !== 'more');
  const moreDefs = defs.filter((d) => d.level === 'more');
  const moreShown = moreDefs.filter(shownNow);
  const moreOpen = moreShown.some((d) => hasEdit(d.path));
  const note = defs.length && defs.every((d) => d.showIf) ? html`<p class="pps-note" data-when-empty${defs.some(shownNow) ? ' hidden' : ''}>${T.autoOnly}</p>` : '';
  return html`${note}<div class="pps-fields">${mainDefs.map(draw)}</div>${moreDefs.length ? html`<details class="pps-more"${moreOpen ? ' open' : ''}${moreShown.length ? '' : ' hidden'}><summary>More options (${moreShown.length})</summary><div class="pps-fields">${moreDefs.map(draw)}</div></details>` : ''}`;
}

/** After a change: a conditional field shows or hides at once, and a tab's "empty" note follows its fields. */
export function syncShown(host, conditional, valueOf) {
  for (const d of conditional) for (const el of host.querySelectorAll(`.pps-ctl[data-path="${d.path}"]`)) el.hidden = !isShown(d, valueOf);
  for (const note of host.querySelectorAll('.pps-note[data-when-empty]')) {
    note.hidden = [...(note.parentElement?.querySelectorAll('.pps-ctl') ?? [])].some((el) => !el.hidden);
  }
}

/** Reads a control back: { value, error }. `ctl` is the .pps-ctl wrapper. */
export function readControl(ctl, def) {
  if (def.kind === 'seg') return parseControl('text', ctl.querySelector('input[type="radio"]:checked')?.value ?? '', def);
  if (def.kind === 'switch') return parseControl('switch', ctl.querySelector('button.switch')?.getAttribute('aria-checked') === 'true', def);
  if (def.kind === 'multi') return parseControl('multi', [...ctl.querySelectorAll('input[type="checkbox"]:checked')].map((i) => i.value), def);
  const input = ctl.querySelector(INPUT);
  return parseControl(def.kind === 'select' || def.kind === 'textarea' ? 'text' : def.kind, input?.value ?? '', def);
}

function showError(ctl, def, code) {
  const slot = ctl.querySelector('.pps-err');
  const input = ctl.querySelector(INPUT);
  if (slot) { slot.textContent = code ? errorText(code, def) : ''; slot.hidden = !code; }
  if (!input) return;
  const ids = new Set((input.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean));
  if (code) { if (slot?.id) ids.add(slot.id); input.setAttribute('aria-invalid', 'true'); } else { if (slot?.id) ids.delete(slot.id); input.removeAttribute('aria-invalid'); }
  if (ids.size) input.setAttribute('aria-describedby', [...ids].join(' ')); else input.removeAttribute('aria-describedby');
}

function lockForPhone(root) {
  const lock = (el) => { if (el.closest('.pps-local')) return; el.disabled = true; if (el.matches('button.switch')) el.setAttribute('aria-disabled', 'true'); };
  root.querySelectorAll('input, textarea, select, button.switch, .pps-cards button').forEach(lock);
}

/** Display value for a phone read-only row: plain words, no form control. */
function readOnlyValue(def, value) {
  if (def.kind === 'switch') return value === true ? 'On' : 'Off';
  if (def.kind === 'select' || def.kind === 'seg') return optionLabel(def.path, value);
  if (def.kind === 'multi') return Array.isArray(value) && value.length ? value.map((v) => optionLabel(def.path, v)).join(', ') : '—';
  if (def.kind === 'color') return typeof value === 'string' && value ? value : '—';
  return formatControl(def.kind, value) || '—';
}

/**
 * Phase 5: phone read-only panel. Returns the same markup interface as panelHtml but renders each visible field as a
 * label + value text row (no form controls, no inputs, no buttons). Used by mountForm when ctx.laptop is false.
 */
export function phoneReadPanel(section, tabId, defs, { value, showValue = value }) {
  const shownNow = (d) => isShown(d, showValue);
  const rows = defs.filter(shownNow).map((d) => {
    const w = words(d.path);
    const v = readOnlyValue(d, value(d.path));
    return html`<div class="pps-ro-row"><span class="pps-ro-label">${w.label}</span><span class="pps-ro-value">${v}</span></div>`;
  });
  return html`<div class="pps-ro-fields">${rows}</div>`;
}

/**
 * Adds a card area to the end of a tab panel and draws `markup` in it (the immediate actions: a sample, an upload, the theme).
 * `local: true` marks cards that only change this browser (the theme): a phone keeps those working. `paint` is mount unless a test passes its own.
 */
export function appendCards(panel, markup, { local = false, paint = mount } = {}) {
  const area = panel.ownerDocument.createElement('div');
  area.className = local ? 'pps-cards pps-local' : 'pps-cards';
  paint(area, markup);
  panel.append(area);
  return area;
}

/**
 * An error line of a card (voice clip, photo): fills the line, and ties it to the control it is about with aria-describedby and aria-invalid,
 * moving focus there. Any earlier tie to this line is removed first. An empty `text` clears the line and every tie.
 */
export function showCardError(root, errId, text, controlId = null) {
  const slot = root.querySelector(`#${errId}`);
  if (slot) { slot.textContent = text; slot.hidden = !text; }
  root.querySelectorAll(`[aria-describedby~="${errId}"]`).forEach((el) => {
    const rest = (el.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && id !== errId);
    if (rest.length) el.setAttribute('aria-describedby', rest.join(' ')); else el.removeAttribute('aria-describedby');
    el.removeAttribute('aria-invalid');
  });
  const control = text && controlId ? root.querySelector(`#${controlId}`) : null;
  if (!control) return;
  control.setAttribute('aria-describedby', [...(control.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean), errId].join(' '));
  control.setAttribute('aria-invalid', 'true');
  control.focus?.({ preventScroll: false });
}

/** While an upload or removal runs: the buttons are busy and unavailable, and the inputs cannot be changed. `ids` = { buttons: [...], inputs: [...] }. */
export function setBusy(root, ids, on) {
  for (const id of ids.buttons) {
    const el = root.querySelector(`#${id}`);
    if (!el) continue;
    if (on) { el.setAttribute('aria-busy', 'true'); el.setAttribute('aria-disabled', 'true'); } else { el.removeAttribute('aria-busy'); el.removeAttribute('aria-disabled'); }
  }
  for (const id of ids.inputs) { const el = root.querySelector(`#${id}`); if (el) el.disabled = on; }
}

/**
 * mountForm(host, { section, tabs, ctx, label, selected? })
 *   tabs: [{ id, label, defs, extra?(panelEl, ctx) -> cleanup|void }]; ctx: { edits (the edit store), laptop, serverOptions? }
 *   selected: fallback tab id when the ?tab= param is absent or not in the tab list (e.g. LEGACY_TAB alias).
 * Draws a pp-tabs set into `host` (the tab named in ?tab= opens first), reports every change to ctx.edits, and returns { tabs, destroy }.
 */
export function mountForm(host, { section, tabs, ctx, label, selected }) {
  const defs = new Map(tabs.flatMap((t) => t.defs.map((d) => [d.path, d])));
  const conditional = [...defs.values()].filter((d) => d.showIf);
  const cleanups = [];
  const doc = host.ownerDocument;

  // Phase 5: build the Part select before createTabs (tab labels come from T.tabs[section]).
  const partSel = doc.createElement('select');
  partSel.className = 'pps-part-select';
  partSel.setAttribute('aria-label', 'Part');
  for (const t of tabs) {
    const opt = doc.createElement('option');
    opt.value = t.id;
    opt.textContent = T.tabs[section][t.id];
    partSel.append(opt);
  }

  const set = createTabs({
    label,
    doc,
    selected,
    onSelect: (id) => { partSel.value = id; },
    tabs: tabs.map((t) => ({
      id: t.id,
      label: T.tabs[section][t.id],
      panel: (panel) => {
        // Phase 5: phone shows read-only text rows; laptop shows the editable form.
        const panelMarkup = ctx.laptop
          ? panelHtml(section, t.id, t.defs, { value: ctx.edits.baselineValue, showValue: (p) => valueNow(ctx.edits, p), serverOptions: ctx.serverOptions })
          : phoneReadPanel(section, t.id, t.defs, { value: ctx.edits.baselineValue });
        (ctx.paint ?? mount)(panel, panelMarkup);
        const done = t.extra?.(panel, ctx);
        if (typeof done === 'function') cleanups.push(done);
      },
    })),
  });
  // Set initial value and wire the change → tab selection.
  partSel.value = set.selectedId();
  partSel.addEventListener('change', () => set.select(partSel.value));
  host.replaceChildren(partSel, set.el);

  const changed = (ctl) => {
    const def = ctl && defs.get(ctl.dataset.path);
    if (!def) return;
    const { value, error } = readControl(ctl, def);
    showError(ctl, def, error);
    ctx.edits.apply(def.path, value, error);
    if (conditional.length) syncShown(host, conditional, (p) => valueNow(ctx.edits, p));
    if (def.kind === 'color') { const code = ctl.querySelector('.pps-colour-code'); if (code) code.textContent = String(value); }
  };
  const onInput = (ev) => { if (ctx.laptop) changed(ev.target.closest?.('.pps-ctl')); };
  host.addEventListener('input', onInput);
  host.addEventListener('change', onInput);
  if (ctx.laptop) bindSwitches(host, (el) => changed(el.closest('.pps-ctl')));

  return Object.freeze({
    tabs: set,
    destroy() {
      host.removeEventListener('input', onInput);
      host.removeEventListener('change', onInput);
      cleanups.forEach((fn) => fn());
    },
  });
}
