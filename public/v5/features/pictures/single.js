// One single picture instead of slides (design tools): made from one slide as a new post, and that post's short description. Two small state machines and
// their markup, no DOM. A single is never sent to Instagram or Facebook by the app: once approved it is saved in a folder (picture.decide.model.js).
import { html } from '../../core/html.js';
import { lostReply } from '../../core/write-guard.js';
import { whyText } from '../../../v2/features/posts/posts.api.js';
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';
import { isPostId } from './pictures.api.js';

const S = MORE.single;
export const ALT_MAX = 420;
/** The slide types that can become a single picture (src/imageposts/spec.js SINGLE_TYPES; test/v5-pictures-single.test.js pins them). */
export const SINGLE_TYPES = Object.freeze(['cover', 'point', 'stat', 'compare', 'list']);

export const isSingle = (raw) => raw?.spec?.format === 'single';
/** The server names undoSteps only while the design tools are on. */
export const designOn = (raw) => typeof raw?.undoSteps === 'number';
const classic = (raw) => (raw?.template ?? 'classic') === 'classic';
/** Is "one picture from a slide" on offer for this post? */
export const canMakeOne = (raw) => !isSingle(raw) && designOn(raw) && classic(raw);

/** How the server names slide `i`: its id, or its number for a slide saved before ids. */
export const slideRef = (doc, i) => doc?.slides?.[i]?.id ?? `legacy-${i + 1}`;

/** Why slide `i` cannot be one picture ('' = it can). */
export const singleProblem = (raw, doc, i) => (!classic(raw) ? S.notClassic : SINGLE_TYPES.includes(doc?.slides?.[i]?.type) ? '' : S.notType);

/** "Make one picture from this slide". editor = { saveNow(), doc() }; reload(); go(id). */
export function createSingle({ calls, editor, reload, raw, go, onChange = () => {} }) {
  let st = Object.freeze({ busy: false, say: '' });
  const set = (patch) => { st = Object.freeze({ ...st, ...patch }); onChange(st); };

  async function make(i) {
    if (st.busy) return;
    set({ busy: true, say: '' });
    // his words first: the new picture is made from what the app holds
    if (!(await editor.saveNow())) { set({ busy: false, say: MORE.photo.notSaved }); return; }
    try { await reload(); } catch { set({ busy: false, say: MORE.photo.unread }); return; }
    if (raw()?.job) { set({ busy: false, say: MORE.photo.wait }); return; }
    if (singleProblem(raw(), editor.doc(), i)) { set({ busy: false, say: singleProblem(raw(), editor.doc(), i) }); return; }
    let id = null;
    try { id = await calls.single(slideRef(editor.doc(), i)); } catch (err) {
      set({ busy: false, say: lostReply(err) ? S.unsure : fmt(S.failed, { why: whyText(err) }) });
      return;
    }
    if (id) { go(id); return; } // still busy: the new post opens
    set({ busy: false, say: S.unsure });
  }

  return Object.freeze({ state: () => st, make, quiet() { st = Object.freeze({ ...st, say: '' }); } });
}

/** Under the row of slides, about the slide in his hand. */
export function singleRow(raw, doc, at, st) {
  if (isSingle(raw)) return '';
  if (!designOn(raw)) {
    return classic(raw) ? html`<div class="pic-single"><h2 class="pic-h">${S.title}</h2><p class="muted pic-help">${S.off} <a class="link" href="#/settings/ai">${S.offLink}</a></p></div>` : '';
  }
  const why = singleProblem(raw, doc, at);
  return html`<div class="pic-single"><h2 class="pic-h">${S.title}</h2><button type="button" class="btn" data-single="make" data-focus="single"${why || st.busy ? html` disabled` : ''}>${st.busy ? S.making : fmt(S.make, { n: at + 1 })}</button><p class="muted pic-help">${why || S.lead}</p><p class="pic-more-say" role="status">${st.say}</p></div>`;
}

/**
 * The short description of a single picture. Saved with the caption the app holds (PUT …/caption takes both), so his words are saved first and read again.
 * editor = { saveNow(), view() }; kept = { read(), keep(text) }.
 */
export function createAlt({ calls, editor, reload, raw, kept, onChange = () => {} }) {
  let st = Object.freeze({ text: kept.read() || null, busy: false, say: '', bad: false });
  const set = (patch) => { st = Object.freeze({ ...st, ...patch }); onChange(st); };
  const held = () => String(raw()?.spec?.altText ?? '');
  const dirty = () => st.text !== null && st.text.trim() !== held().trim();
  /** `sent` is in the app now. What he typed after pressing Save stays in the box and in this browser, unsaved. */
  const settle = (sent) => {
    if (st.text !== null && st.text.trim() !== sent) { kept.keep(st.text); set({ busy: false, say: S.altSavedPart, bad: false }); return; }
    kept.keep('');
    set({ text: null, busy: false, say: S.altSaved, bad: false });
  };
  const refuse = (say) => set({ busy: false, say, bad: true });

  async function save() {
    if (st.busy || !dirty()) return;
    const text = st.text.trim();
    if (!text) { refuse(S.altEmpty); return; }
    set({ busy: true, say: '', bad: false });
    if (!(await editor.saveNow())) { refuse(MORE.photo.notSaved); return; }
    try { await reload(); } catch { refuse(MORE.photo.unread); return; }
    const v = editor.view();
    if (!v.can || v.locked || raw()?.job) { refuse(S.altMoved); return; } // approved or being drawn elsewhere meanwhile
    const { caption = '', hashtags = [] } = raw().spec;
    try { await calls.saveAlt({ caption, hashtags, altText: text }); } catch (err) {
      await reload().catch(() => {});
      if (!lostReply(err)) refuse(fmt(S.altFailed, { why: whyText(err) }));
      else if (held().trim() === text) settle(text);
      else refuse(S.altUnsure);
      return;
    }
    await reload().catch(() => {});
    settle(text);
  }

  return Object.freeze({
    state: () => st,
    /** Silent: the box already shows it. */
    typed(value) { st = Object.freeze({ ...st, text: String(value ?? '').slice(0, ALT_MAX), say: '', bad: false }); kept.keep(dirty() ? st.text : ''); },
    dirty,
    /** Why Approve must wait. */
    block: () => (isSingle(raw()) && dirty() ? S.altUnsaved : ''),
    save,
  });
}

/** Beside a single picture: what it shows, and the post it came from. `view` = the editor's { can, locked }. */
export function altView(raw, st, view) {
  if (!isSingle(raw)) return '';
  const from = raw.generation?.madeFrom?.postId;
  const open = isPostId(from) ? html`<p class="muted pic-help">${S.from}. <a class="link" href="#/pictures/${from}">${S.open}</a></p>` : '';
  const held = String(raw.spec.altText ?? '');
  const live = view.can && !view.locked && designOn(raw);
  const value = live ? st.text ?? held : held; // words not saved are never shown as if the app had them
  const body = live
    ? html`<label class="pic-lab" for="pic-alt">${S.altTitle}</label><textarea class="pic-in" id="pic-alt" data-field="alt" data-focus="alt" rows="3" maxlength="${ALT_MAX}" aria-describedby="pic-alt-help">${value}</textarea><p class="muted pic-help" id="pic-alt-help">${S.altHelp}</p><button type="button" class="btn sm" data-single="alt" data-focus="alt-save"${st.busy ? html` disabled aria-busy="true"` : ''}>${st.busy ? S.altSaving : S.altSave}</button>`
    : html`<h2 class="pic-h">${S.altTitle}</h2><p>${value}</p>${view.can && view.locked ? html`<p class="muted pic-help">${S.altLocked}</p>` : ''}${designOn(raw) ? '' : html`<p class="muted pic-help">${S.off} <a class="link" href="#/settings/ai">${S.offLink}</a></p>`}`;
  return html`<section class="pic-alt">${open}${body}<p class="pic-more-say${st.bad ? ' is-no' : ''}" role="status">${st.say}</p></section>`;
}
