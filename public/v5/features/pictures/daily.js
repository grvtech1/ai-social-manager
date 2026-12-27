// Drafts every morning: how many, which AI, which look, the "made with AI" line and his photo on covers. One small folded slip under the list. A small state
// machine and its markup, no DOM: the settings are read when he opens it, and written only when he presses Save. His choices stay while the list is drawn again.
import { html } from '../../core/html.js';
import { lostReply } from '../../core/write-guard.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { fmt } from '../../strings/en.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { MORE } from '../../strings/en.pictures-more.js';

const D = MORE.daily;
const COUNTS = Object.freeze([0, 1, 2, 3]);

/** The answer of GET /api/image-posts/options as the form. */
export function dailyForm(options) {
  const daily = options?.daily ?? {};
  return Object.freeze({
    perDay: COUNTS.includes(daily.perDay) ? daily.perDay : 0,
    ai: daily.ai === 'main' ? 'main' : 'free',
    template: String(options?.template ?? 'auto'),
    aiNote: daily.aiNote !== false,
    onCover: options?.creator?.onCover !== false,
  });
}

/** The patch of PUT /api/settings: only what this slip shows. His photo's place is sent only when he has a photo. */
export const dailyPatch = (form, options) => ({
  autoDraftPerDay: form.perDay, ai: form.ai, template: form.template, aiNote: form.aiNote,
  ...(options?.creator?.set ? { creator: { onCover: form.onCover } } : {}),
});

/** The options with what the app has just taken, for a slip that cannot be read again. */
const withSaved = (options, f) => ({
  ...options, template: f.template,
  daily: { ...options.daily, perDay: f.perDay, ai: f.ai, aiNote: f.aiNote },
  creator: { ...options.creator, onCover: f.onCover },
});

/** load() -> the options; save(imagePosts) writes them. */
export function createDaily({ load, save, onChange = () => {} }) {
  let st = Object.freeze({ open: false, phase: 'idle', options: null, form: null, busy: false, say: '', bad: false });
  const set = (patch) => { st = Object.freeze({ ...st, ...patch }); onChange(st); };

  async function read(more = {}) {
    try {
      const options = await load();
      set({ phase: 'ready', options, form: dailyForm(options), ...more });
      return true;
    } catch (err) {
      set({ phase: st.options ? 'ready' : 'failed', say: fmt(D.loadFailed, { why: whyText(err) }), bad: true, busy: false });
      return false;
    }
  }

  async function open(on) {
    if (on === st.open) return; // a redraw of the open slip says "open" again
    set({ open: on, say: '' });
    if (on && st.phase !== 'loading' && !st.busy) { set({ phase: st.options ? 'ready' : 'loading' }); await read(); }
  }

  /** A choice. Silent: the box already shows it. */
  function pick(name, value) {
    if (!st.form || st.busy || !(name in st.form)) return;
    st = Object.freeze({ ...st, form: Object.freeze({ ...st.form, [name]: name === 'perDay' ? Number(value) : value }), say: '' });
  }

  async function press() {
    if (st.busy || !st.form) return;
    set({ busy: true, say: '', bad: false });
    const sent = st.form;
    try {
      await save(dailyPatch(sent, st.options));
    } catch (err) {
      if (!lostReply(err)) set({ busy: false, say: fmt(D.failed, { why: whyText(err) }), bad: true });
      else if (!(await read({ busy: false, say: D.unsure, bad: true }))) set({ say: D.unsure }); // read: the slip shows what the app holds
      return;
    }
    if (!(await read({ busy: false, say: D.saved, bad: false }))) set({ options: withSaved(st.options, sent), say: D.savedUnread, bad: false });
  }

  return Object.freeze({ state: () => st, open, pick, save: press, retry: () => { set({ phase: 'loading', say: '' }); return read(); } });
}

const titleOf = (st) => {
  if (!st.options) return D.title;
  const n = dailyForm(st.options).perDay; // what the app holds, not what he is picking
  return n === 0 ? D.titleOff : n === 1 ? D.titleOne : fmt(D.titleMany, { n });
};

const radio = (name, value, label, on) => html`<label class="pic-radio"><input type="radio" name="pic-daily-${name}" value="${value}" data-daily-pick="${name}" data-focus="daily-${name}-${value}"${on ? html` checked` : ''}><span>${label}</span></label>`;
const tick = (name, label, on) => html`<label class="pic-tick"><input type="checkbox" data-daily-tick="${name}" data-focus="daily-${name}"${on ? html` checked` : ''}><span>${label}</span></label>`;

function formView({ form, options, busy }) {
  const looks = [{ id: 'auto', name: D.auto }, ...(options.templates ?? []).map((t) => ({ id: t.id, name: MAKE.look.name[t.id] ?? t.name }))];
  return html`<p>${D.lead}</p>${Number.isInteger(options.daily?.maxWaiting) ? html`<p class="muted pic-help">${fmt(D.max, { n: options.daily.maxWaiting })}</p>` : ''}
<fieldset class="pic-radios pic-daily-row"><legend class="pic-lab">${D.howMany}</legend>${COUNTS.map((n) => radio('perDay', n, n === 0 ? D.off : String(n), form.perDay === n))}</fieldset>
<fieldset class="pic-radios"><legend class="pic-lab">${D.ai}</legend>${radio('ai', 'free', D.free, form.ai === 'free')}${radio('ai', 'main', D.main, form.ai === 'main')}<p class="muted pic-help">${D.mainNote}</p></fieldset>
<label class="pic-lab" for="pic-daily-look">${D.look}</label><select class="pic-in" id="pic-daily-look" data-daily-pick="template" data-focus="daily-look">${looks.map((l) => html`<option value="${l.id}"${l.id === form.template ? html` selected` : ''}>${l.name}</option>`)}</select>
${tick('aiNote', D.note, form.aiNote)}${options.creator?.set ? tick('onCover', D.photo, form.onCover) : html`<p class="muted pic-help">${D.noPhoto}</p>`}
<button type="button" class="btn pic-daily-save" data-daily="save" data-focus="daily-save"${busy ? html` disabled aria-busy="true"` : ''}>${busy ? D.saving : D.save}</button>`;
}

export function dailyView(st) {
  const body = st.phase === 'ready' ? formView(st)
    : st.phase === 'failed' ? html`<button type="button" class="btn sm" data-daily="retry" data-focus="daily-retry">${D.again}</button>`
      : st.phase === 'loading' ? html`<p class="muted">${D.loading}</p>` : '';
  return html`<details class="pic-daily"${st.open ? html` open` : ''}><summary data-focus="daily">${titleOf(st)}</summary>
<div class="pic-daily-body">${body}<p class="pic-more-say${st.bad ? ' is-no' : ''}" role="status">${st.say}</p></div></details>`;
}
