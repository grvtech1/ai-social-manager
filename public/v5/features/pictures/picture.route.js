// UI3 step 9: one picture post (#/pictures/<id>). Browser only: it reads the post, draws the pure views and hands presses to the wires.
// Opening reads with GET and sends nothing. While the app draws or posts it, the page asks again every few seconds and keeps the last good slides
// on screen (dimmed). Everything he sees comes through the escaping views; no inline style or script.
import { api } from '../../../v2/core/dom.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { createPictureRedraw } from './picture.redraw.js';
import { PIC } from '../../strings/en.pictures.js';
import { html } from '../../core/html.js';
import { drawAgain, isPostId, loadOptions, loadPost, picturesApi, useLine, writeAgain } from './pictures.api.js';
import { pictureModel, pollMs } from './picture.model.js';
import { pictureError, pictureLoading, picturePlain, pictureView } from './picture.view.js';
import { wireSlides } from './picture.slides.wire.js';
import { askView, barView, nextView, rewriteRow } from './picture.decide.view.js';
import { createFlow } from './picture.flow.js';
import { afterPaint, wireDecide } from './picture.decide.wire.js';
import { whileAlive } from './picture.alive.js';
import { mountEditing } from './picture.edit.mount.js';
import { patch } from './picture.edit.paint.js';
import { againMoreView } from './again.view.js';
import { docOf, fieldsOf } from './picture.doc.model.js';
import { fieldFor } from './small.model.js';
import { asLeft, keptSlides, pictureAt, shownOf } from './arrange.prints.js';
import { mountArrange } from './arrange.mount.js';
import { aroundRow } from './arrange.paint.js';
import { mountMore } from './more.mount.js';
import { moreApi } from './more.api.js';
import { askWaiting } from './pictures.waiting.js';

const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

export async function mountPicture(view, id) {
  if (!isPostId(id)) {
    view.innerHTML = String(picturePlain(PIC.noId));
    view.removeAttribute('aria-busy');
    return () => {};
  }
  const stop = new AbortController();
  const draw = createPictureRedraw(view, document);
  let raw = null; // the last detail the server gave
  let model = null;
  let keep = []; // the last good slides: shown, dimmed, while the post is drawn again
  let shown = null; // the same pictures, each with the slide it was drawn from: another order takes them along
  let active = 0;
  let timer = null;
  let desk = false; // the slides lie open on the page now
  let edit = null; // the editing parts (picture.edit.mount.js), made when the post is first read
  let more = null; // the photo sheet and what else stands with the post (more.mount.js)
  let slidesDesk = null; // "Change the slides" (arrange.mount.js), on the same editor
  const ui = { markOpen: false, markPlatform: '', markUrl: '' }; // what he did in the "I posted it myself" box: it survives a redraw
  const still = () => !stop.signal.aborted && parseHash(window.location.hash)?.name === 'pictures' && parseHash(window.location.hash).rest[0] === id;

  const slides = wireSlides({ view, at: () => active, slides: () => model?.slides ?? [], set: (i) => { active = i; edit?.show(i); }, signal: stop.signal });

  const calls = Object.freeze({ ...picturesApi(api, id, () => raw?.specHash), options: () => loadOptions(api), writeAgain: (words) => writeAgain(api, id, words), drawAgain: () => drawAgain(api, id), exportSingle: () => moreApi(api, id).exportSingle() });
  const go = (next) => { if (still()) window.location.hash = `#/pictures/${next}`; }; // he left meanwhile: the list shows the new post being made
  const flow = createFlow({
    calls, detail: () => raw, reload: async () => { await read(); schedule(); }, block: () => more?.block() || edit?.block() || '',
    onChange: (st, part) => (part === 'again' ? paintAgain(st) : paint()),
    go,
  });
  const decideWire = wireDecide({ view, flow, ui, signal: stop.signal });

  const paint = whileAlive(stop.signal, () => {
    if (!model || slidesDesk?.held()) return; // a slide is in his hand: the page is drawn when he lets it go
    const was = desk;
    desk = slidesDesk?.open() ?? false;
    if (desk && !was) { slidesDesk.start(active); more.opened(); }
    if (was && !desk) leaveDesk();
    active = Math.min(active, Math.max(0, model.total - 1));
    edit?.showing(model.total); // the text panel walks by itself when there are fewer pictures than slides
    const c = flow.choices();
    const st = flow.state();
    const markup = String(pictureView(model, { active, next: html`${nextView(c, st, ui)}${c.rows ? more.where() : ''}`, bar: barView(c, st), ask: askView(c, st), edit: edit ? more.parts(edit.parts()) : null, desk: desk ? slidesDesk.markup(rewriteRow(c), more.desk()) : null }));
    if (edit) edit.around(() => (desk ? aroundRow(view, () => draw(markup, true)) : draw(markup))); else draw(markup);
    view.removeAttribute('aria-busy');
    afterPaint(view, st, decideWire.opener());
    edit?.after(patchBar);
    if (desk !== was) slidesDesk.settle(desk);
  });

  /** He is done with the slides: the post and the text panel are on the slide that was in his hand, in the order he left, also before the app has answered the save. */
  function leaveDesk() {
    const mine = edit.editor.doc();
    const at = slidesDesk.at();
    edit.editor.stand(at);
    model = asLeft(model, docOf(raw), mine, shown);
    active = pictureAt(at, mine.slides.length, model.total);
  }

  /** The looks inside the open question, drawn alone: the box he types in beside them is not touched. */
  function paintAgain(st) {
    if (!still()) return;
    patch(view, '#pic-again-more', againMoreView(st.ask, st.again));
    if (st.again.looksOpen) view.querySelector('#pic-again-more input:checked')?.focus();
  }

  /** The bar is drawn again on its own when only what Approve waits for changed (a key, a save): the page is not redrawn. */
  const patchBar = () => { if (!edit?.barOpen()) patch(view, '#pic-bar', barView(flow.choices(), flow.state())); };

  /** Reads the post again. Resolves true when it was read; the page then shows it. */
  async function read() {
    const next = await loadPost(api, id);
    if (!still()) return false;
    if (raw && raw.state !== next.state) askWaiting(api); // drawn, posted or rejected: the number on the tab follows
    raw = next;
    model = pictureModel(raw, { keep: keptSlides(docOf(raw), shown, keep) });
    if (!model.dimmed && model.total) keep = model.slides;
    if (!model.making) shown = shownOf(raw) ?? shown;
    if (edit?.editor.unsaved()) model = asLeft(model, docOf(raw), edit.editor.doc(), shown);
    if (edit) edit.sync(raw);
    else {
      const reload = async () => { await read(); schedule(); };
      edit = mountEditing({ view, id, raw, read, getRaw: () => raw, repaint: paint, patchBar, onSaved: () => { read().then(() => schedule()).catch(() => {}); }, signal: stop.signal });
      slidesDesk = mountArrange({ view, editor: edit.editor, getRaw: () => raw, getShown: () => shown, useLine: (body) => useLine(api, id, body), reload, repaint: paint, signal: stop.signal });
      more = mountMore({ view, id, editor: edit.editor, raw: () => raw, model: () => model, reload, repaint: paint, patchBar, at: () => slidesDesk.at(), go, signal: stop.signal });
      active = Math.min(edit.slideOn(), Math.max(0, model.total - 1)); // text brought back from a later slide opens on that slide
    }
    edit.showing(model.total);
    flow.refresh(); // a question the post no longer offers closes
    paint();
    return true;
  }

  function schedule() {
    clearTimeout(timer);
    const wait = pollMs(raw);
    if (!still() || wait === null) return;
    timer = setTimeout(async () => {
      try { await read(); } catch { /* the last page stays; it asks again */ }
      schedule();
    }, wait);
  }

  async function open() {
    view.setAttribute('aria-busy', 'true');
    draw(String(pictureLoading()));
    try {
      if (await read()) schedule();
    } catch (err) {
      if (!still()) return;
      draw(String(pictureError(why(err))));
      view.removeAttribute('aria-busy');
    }
  }

  /** A note about small letters was pressed: that slide's words open (an approved post asks first), with the caret in the box it names. */
  function openWords(note) {
    const editor = edit?.editor;
    if (!editor || !note || note.slide === null || !editor.view().can) return;
    active = Math.max(0, Math.min(note.picture, model.total - 1));
    const key = fieldFor(fieldsOf(editor.doc(), note.slide), note.part);
    editor.stand(note.slide);
    const v = editor.view();
    if (v.locked) { editor.askUnlock(); return; }
    if (v.open) editor.show(note.slide); else editor.open();
    paint();
    view.querySelector(`#pic-f-slide-${note.slide}-${key}`)?.focus();
  }
  view.addEventListener('click', (ev) => {
    const small = ev.target.closest('[data-small]');
    if (small) openWords(model?.small[Number(small.dataset.small)]);
  }, { signal: stop.signal });

  view.addEventListener('click', (ev) => { if (ev.target.closest('[data-act="retry"]')) open(); }, { signal: stop.signal });
  // A picture whose file is gone says so instead of showing a broken image.
  view.addEventListener('error', (ev) => {
    if (ev.target.tagName !== 'IMG') return;
    if (ev.target.classList.contains('pic-img')) {
      const frame = ev.target.parentElement;
      frame.classList.add('is-empty');
      frame.innerHTML = `<p class="pic-none"></p>`;
      frame.firstChild.textContent = PIC.slide.missing;
    } else ev.target.classList.add('pic-broken');
  }, { capture: true, signal: stop.signal });

  // Back on this tab after a while (another tab or tool may have changed the post): read it again, so what he presses on is what is there.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !still()) return;
    read().then(() => schedule()).catch(() => {});
  }, { signal: stop.signal });

  await open();
  return () => { stop.abort(); clearTimeout(timer); };
}
