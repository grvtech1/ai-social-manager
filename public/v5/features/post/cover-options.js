// App v5 (UI3 upload): the cover generation options of the older Cover tab (public/js/views/studio-covers.js) on the Post screen: the words,
// a badge, a topic picture, how many frames to try, which looks, and new words on the frames of the latest covers. The request goes to the
// same route (POST /api/renders/:id/covers). Pure: a form in, a request or one sentence out; markup out. No DOM, no network.
import { html } from '../../core/html.js';
import { coverOptions as W } from '../../strings/en.cover-options.js';

export const LOOKS = W.looksNames;
export const FRAMES = Object.freeze([2, 3, 4]);
const BADGE_MAX = 14;
export const MAKE_LABELS = Object.freeze({ make: W.make, making: W.making });

/**
 * form = { line, badge, prop, frames, looks: [..], same }; reusableRun = the newest covers' run when they keep their frames, else null.
 * { ok: true, body } | { ok: false, error }. The server checks the rest (the length of the words, the picture names).
 */
export function coverRequest(form, { reusableRun = null } = {}) {
  const line = String(form?.line ?? '').trim();
  if (!line) return { ok: false, error: W.needLine };
  const looks = (Array.isArray(form?.looks) ? form.looks : []).filter((k) => Object.hasOwn(LOOKS, k));
  if (!looks.length || looks.length !== form.looks.length) return { ok: false, error: W.needLook };
  const badge = String(form?.badge ?? '').trim();
  if ([...badge].length > BADGE_MAX) return { ok: false, error: W.badgeLong };
  const frames = Number(form?.frames);
  if (!FRAMES.includes(frames)) return { ok: false, error: W.framesBad };
  return { ok: true, body: { line, badge, prop: String(form?.prop ?? ''), frames, looks, ...(form?.same && reusableRun ? { from: reusableRun } : {}) } };
}

/** True when the newest set of covers in the answer (GET .../covers) is not the one that was newest when the press was made, and has pictures. */
export const newRunSince = (answer, baseRun) => {
  const newest = Array.isArray(answer?.runs) ? answer.runs[0] : null;
  return Boolean(newest?.run) && newest.run !== baseRun && Array.isArray(newest.candidates) && newest.candidates.length > 0;
};

/** What is in the options box now: { line, badge, prop, frames, looks, same } (strings, and the ticked looks), or null when the box has no fields. */
export function formOf(root) {
  const val = (name) => root.querySelector(`[name=${name}]`)?.value;
  if (val('line') === undefined) return null;
  return { line: val('line'), badge: val('badge') ?? '', prop: val('prop') ?? '', frames: val('frames') ?? '3', looks: [...root.querySelectorAll('[name=look]:checked')].map((b) => b.value), ...(root.querySelector('[name=same]') ? { same: Boolean(root.querySelector('[name=same]').checked) } : {}) }; // no box for it yet: it starts ticked
}

/**
 * The options form in a closed box. latest = the newest covers' run from the answer ({ run, line, badge, prop, reusable }) or null;
 * typed = formOf() of the box being replaced: what he typed is kept. line = the words to start with when there are no covers yet. The page sets the button's working state itself (MAKE_LABELS), so a redraw never loses his typing.
 */
export function coverOptionsView({ line = '', latest = null, typed = null } = {}) {
  const t = typed ?? {};
  const props = W.props.map((p) => html`<option value="${p.value}"${p.value === (t.prop ?? latest?.prop ?? '') ? html` selected` : ''}>${p.label}</option>`);
  const sameOn = Boolean(latest?.reusable) && t.same !== false; // ticked from the start: the frames are the old ones, so the number does not apply
  const frames = FRAMES.map((n) => html`<option value="${n}"${n === Number(t.frames ?? 3) ? html` selected` : ''}>${n}</option>`);
  const looks = Object.entries(LOOKS).map(([k, label]) => html`<label class="check"><input type="checkbox" name="look" value="${k}"${!t.looks || t.looks.includes(k) ? html` checked` : ''}> <span>${label}</span></label>`);
  const same = latest?.reusable ? html`<label class="check"><input type="checkbox" name="same"${sameOn ? html` checked` : ''}> <span>${W.same}</span></label>` : '';
  return html`<details class="cvopt"><summary>${W.summary}</summary><div class="cvform">
<label class="fl" for="cvo-line">${W.line}</label><input class="in" id="cvo-line" name="line" type="text" autocomplete="off" value="${t.line ?? (latest?.line || line)}"><p class="d">${W.lineHelp}</p>
<label class="fl" for="cvo-badge">${W.badge}</label><input class="in" id="cvo-badge" name="badge" type="text" autocomplete="off" value="${t.badge ?? latest?.badge ?? ''}"><p class="d">${W.badgeHelp}</p>
<label class="fl" for="cvo-prop">${W.prop}</label><select class="in" id="cvo-prop" name="prop">${props}</select>
<label class="fl" for="cvo-frames">${W.frames}</label><select class="in" id="cvo-frames" name="frames"${sameOn ? html` disabled` : ''}>${frames}</select>
<fieldset class="cvlooks"><legend>${W.looks}</legend>${looks}</fieldset>${same}
<button type="button" class="btn sm y" data-cv="make-opts">${W.make}</button><p class="d">${W.slowHelp}</p></div></details>`;
}
