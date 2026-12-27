// The controls of one effect, built from its recipe alone (kinds choice, point, seconds, amount, toggle, text, page). No effect
// is named here. Pure: `values` is what the draft holds, with what he is moving right now on top.
import { html } from '../../core/html.js';
import { FX, fill } from '../../strings/en.effects.js';

const words = (name, effect) => FX.controlsFor[effect]?.[name] ?? FX.controls[name] ?? { label: name, options: {} };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The names of the controls that are not at their start. */
// the web page is not a setting of the look: "Reset all" keeps it, and it has its own button (fx.page.form.view.js)
export const changedOf = (recipe, values) => Object.keys(recipe.controls)
  .filter((name) => recipe.controls[name].kind !== 'page' && values[name] !== undefined && !same(values[name], recipe.controls[name].start));

export const amountText = (v) => fill(FX.percent, { n: Math.round(v * 100) });
export const secondsText = (v) => (v === undefined ? FX.asWords : fill(FX.seconds, { n: Number(v).toFixed(1) }));
export const lettersText = (control, v) => fill(FX.lettersLeft, { n: control.max - String(v ?? '').length });

const reset = (name, changed, effect) => (changed ? html`<button type="button" class="link fxp-reset" data-fx-reset="${name}" aria-label="${fill(FX.resetOne, { name: words(name, effect).label })}">${FX.reset}</button>` : '');
const head = (name, changed, id, effect) => html`<div class="fxp-lb"><label class="lb" for="${id}" id="${id}-l">${words(name, effect).label}</label>${reset(name, changed, effect)}</div>`;

const press = (name, value, on, text, extra = '') => html`<button type="button" class="fxp-op${extra}" data-fx-set="${name}" data-v="${value}" aria-pressed="${on ? 'true' : 'false'}">${text}</button>`;

const SWATCH = html`<svg class="fxp-sw" viewBox="0 0 14 14" aria-hidden="true" focusable="false"><rect width="14" height="14"></rect></svg>`;

const KINDS = {
  choice(name, control, value, changed) {
    const chosen = value ?? control.start;
    const ink = name === 'colour';
    return html`${head(name, changed, `fxc-${name}`)}<div class="fxp-ops" role="group" aria-labelledby="fxc-${name}-l">${Object.keys(control.options)
      .map((option) => {
        const text = words(name).options[option] ?? option;
        return press(name, option, option === chosen, ink ? html`${text}${SWATCH}` : text, ink ? ` fxp-ink ${option}` : '');
      })}</div>`;
  },
  amount(name, control, value, changed) {
    const v = value ?? control.start;
    return html`${head(name, changed, `fxc-${name}`)}<div class="fxp-slide"><input type="range" id="fxc-${name}" data-fx-range="${name}" min="${control.min}" max="${control.max}" step="0.05" value="${v}" aria-valuetext="${amountText(v)}"><output data-fx-out="${name}">${amountText(v)}</output></div>`;
  },
  seconds(name, control, value, changed, { wordsSeconds = 1 }) {
    const own = value ?? (typeof control.start === 'number' ? control.start : undefined); // else it follows the words
    const shown = own ?? Math.min(control.max, Math.max(control.min, Math.round(wordsSeconds * 10) / 10));
    return html`${head(name, changed, `fxc-${name}`)}<div class="fxp-slide"><input type="range" id="fxc-${name}" data-fx-range="${name}" min="${control.min}" max="${control.max}" step="0.1" value="${shown}" aria-valuetext="${secondsText(own)}"><output data-fx-out="${name}">${secondsText(own)}</output></div>`;
  },
  toggle(name, control, value, changed) {
    const on = value ?? control.start;
    return html`<div class="fxp-lb"><label class="fxp-tg"><input type="checkbox" data-fx-check="${name}"${on ? html` checked` : ''}> ${words(name).label}</label>${reset(name, changed)}</div>`;
  },
  text(name, control, value, changed, { effect }) {
    const v = value ?? control.start;
    return html`${head(name, changed, `fxc-${name}`, effect)}<div class="fxp-slide"><input type="text" id="fxc-${name}" data-fx-text="${name}" maxlength="${control.max}" value="${v}" autocomplete="off"><output data-fx-out="${name}">${lettersText(control, v)}</output></div>`;
  },
  // the web page of the effect: fx.route.js makes this part (fx.page.form.view.js), as it needs the captured pages
  page(_name, _control, _value, _changed, { page = '' }) {
    return page;
  },
  point(name, control, value, changed) {
    const spot = value !== undefined && value !== 'face';
    return html`${head(name, changed, `fxc-${name}`)}<div class="fxp-ops" role="group" aria-labelledby="fxc-${name}-l">${press(name, 'face', !spot, words(name).options.face)}${press(name, 'spot', spot, words(name).options.spot)}</div>
${spot ? html`<p class="fxp-help">${FX.spotHow}</p><div class="fxp-ops fxp-arrows">${['left', 'right', 'up', 'down'].map((way) => html`<button type="button" class="fxp-op" data-fx-nudge="${way}" data-name="${name}">${FX[way]}</button>`)}</div>` : ''}`;
  },
};

const one = (name, control, values, changed, facts) => html`<div class="fxp-c" data-fx-c="${name}">${KINDS[control.kind](name, control, values[name], changed.includes(name), facts)}</div>`;

/** The simple controls always open, the rest under "Fine tune", and Reset all when something was changed. */
export function controlsView(recipe, values, { fine = false, wordsSeconds = 1, page = '' } = {}) {
  const changed = changedOf(recipe, values);
  const list = Object.entries(recipe.controls).filter(([, c]) => KINDS[c.kind]);
  // a stamp's word and a web page are what he came to give, so they are always open; the page stands first
  const open = ([, c]) => c.simple || c.kind === 'text' || c.kind === 'page';
  const draw = (entries) => entries.map(([name, control]) => one(name, control, values, changed, { wordsSeconds, effect: recipe.id, page }));
  const rest = list.filter((e) => !open(e));
  const first = list.filter(open).sort(([, a], [, b]) => Number(b.kind === 'page') - Number(a.kind === 'page'));
  return html`${draw(first)}${rest.length ? html`<details class="fxp-fine"${fine ? html` open` : ''}><summary>${FX.fine}</summary>${draw(rest)}</details>` : ''}${changed.length ? html`<button type="button" class="btn sm" data-fx-reset="*">${FX.resetAll}</button>` : ''}`;
}
