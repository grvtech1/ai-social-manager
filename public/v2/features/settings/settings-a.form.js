// R4-V2 P7-S1: the fields of a Settings section and their link to the page's save bar. The route (settings.route.js, P7-S2) owns the bar: this file
// draws a control for each field spec (settings-a.values.js) and reports every change to ctx.edits.apply(path, value, error). The bar then says
// "Save N changes", sends ONE PUT /api/settings with only the changed fields, and counts a field as changed only while it differs from the saved value.
// A wrong value is explained next to its field, in words, and counts as a change that blocks Save until it is fixed.
// Every control sits in a `.pp-set-ctl` wrapper with data-path, so the route can move focus to the first wrong field.
import { html } from '../../core/dom.js';
import { field } from '../../ui/field.js';
import { switchControl, bindSwitches } from '../../ui/switch.js';
import { attr } from '../../ui/button.js';
import { getPath, formatField, parseField, foldState } from './settings-a.values.js';
import { setFoldState } from './settings-a.parts.js';

const idOf = (path) => `set-${path.replace(/\./g, '-')}`;
const INPUT = 'input, select, textarea';

function select(spec, value, meta) {
  const id = idOf(spec.path);
  const hint = meta.hint ? html`<p class="hint" id="${id}-hint">${meta.hint}</p>` : '';
  const options = spec.options.map((o) => html`<option value="${o.value}"${attr('selected', o.value === value ? true : null)}>${meta.options?.[o.value] ?? o.label}</option>`);
  return html`<div class="field-box"><label class="field-label" for="${id}">${meta.label}</label><select class="input" id="${id}"${attr('aria-describedby', meta.hint ? `${id}-hint` : null)}>${options}</select>${hint}</div>`;
}

function toggle(spec, value, meta) {
  const id = idOf(spec.path);
  return html`<div class="pp-set-switch"><span class="pp-set-switch__text"><span class="field-label" id="${id}-l">${meta.label}</span>${meta.hint ? html`<span class="hint" id="${id}-hint">${meta.hint}</span>` : ''}</span>${switchControl({ id, labelledBy: `${id}-l`, on: Boolean(value) })}</div>`;
}

/** One control for one spec, inside its wrapper. meta = { label, hint?, options?: { value: label } }. `settings` is the saved settings. */
export function control(spec, settings, meta) {
  const value = getPath(settings, spec.path);
  let inner;
  if (spec.type === 'select') inner = select(spec, value, meta);
  else if (spec.type === 'switch') inner = toggle(spec, value, meta);
  else {
    const type = spec.type === 'lines' ? 'textarea' : spec.type === 'number' ? 'number' : spec.type === 'time' ? 'time' : 'text';
    inner = field({ id: idOf(spec.path), label: meta.label, type, value: formatField(spec, value), hint: meta.hint, attrs: { ...(type === 'number' ? { step: 'any' } : {}), ...(type === 'textarea' ? { rows: 3 } : {}) } });
  }
  return html`<div class="pp-set-ctl" data-path="${spec.path}">${inner}</div>`;
}

const rawOf = (ctl) => {
  const sw = ctl.querySelector('button.switch');
  return sw ? sw.getAttribute('aria-checked') === 'true' : ctl.querySelector(INPUT)?.value ?? '';
};

export function showError(ctl, message) {
  const node = ctl.querySelector(INPUT) ?? ctl.querySelector('button.switch');
  if (!node) return;
  const id = `${node.id}-err`;
  ctl.querySelector(`#${id}`)?.remove();
  const described = (node.getAttribute('aria-describedby') ?? '').split(' ').filter((x) => x && x !== id);
  if (!message) {
    node.removeAttribute('aria-invalid');
  } else {
    const p = node.ownerDocument.createElement('p');
    p.className = 'err';
    p.id = id;
    p.textContent = message;
    ctl.append(p);
    node.setAttribute('aria-invalid', 'true');
    described.push(id);
    ctl.closest('details')?.setAttribute('open', ''); // a folded group opens, so the sentence and the field can be seen
  }
  if (described.length) node.setAttribute('aria-describedby', described.join(' ')); else node.removeAttribute('aria-describedby');
}

/**
 * Wires the controls inside `root` to the edit store. specs: the specs drawn in root. Returns { destroy }.
 * `readOnly` (a phone): nothing is wired, the page only shows. ONE delegated listener for typing and one for the switches.
 */
export function bindSettingsForm(root, { specs, edits, readOnly = false }) {
  if (readOnly) return { destroy() {} };
  const byPath = new Map(specs.map((s) => [s.path, s]));
  const changed = (ctl) => {
    const spec = ctl && byPath.get(ctl.getAttribute('data-path'));
    if (!spec) return;
    const raw = rawOf(ctl);
    const result = parseField(spec, raw);
    showError(ctl, result.ok ? null : result.error);
    edits.apply(spec.path, result.ok ? result.value : raw, result.ok ? null : 'invalid');
    const state = result.ok ? foldState(spec.path, result.value) : null;
    if (state) setFoldState(root, state.fold, state.text);
  };
  const onInput = (ev) => changed(ev.target.closest?.('.pp-set-ctl'));
  root.addEventListener('input', onInput);
  root.addEventListener('change', onInput);
  bindSwitches(root, (el) => changed(el.closest('.pp-set-ctl')));
  return { destroy() { root.removeEventListener('input', onInput); root.removeEventListener('change', onInput); } };
}
