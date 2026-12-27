// Puts the photo sheet on the post page (browser only): a native dialog of its own, beside the page, so what he typed, ticked and picked stays while the
// page behind is drawn again. Its words (search, heading, line, credit) are also kept in this browser. It goes when the page goes.
import { browserStorage, createDrafts } from '../../core/drafts.js';
import { createPhoto } from './photo.flow.js';
import { isSearchKey } from './photo.model.js';
import { photoRow, photoSheet } from './photo.view.js';
import { createPictureRedraw } from './picture.redraw.js';

const kept = (id, drafts) => Object.freeze({
  read: (name) => drafts.read(id, `line-photo-${name}`, '')?.text ?? '',
  keep: (name, text) => { if (text) drafts.save(id, `line-photo-${name}`, text, ''); else drafts.clear(id, `line-photo-${name}`); },
});

/** view = the page (the two buttons stand on it); at() = the slide in his hand; repaint() draws the page again (the row under the slides). */
export function mountPhoto({ view, id, calls, editor, reload, raw, at, repaint, signal, doc = document }) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'pic-dlg pic-ph';
  dialog.setAttribute('aria-labelledby', 'pic-ph-h');
  doc.body.append(dialog);
  const draw = createPictureRedraw(dialog, doc);
  let preview = { file: null, url: '' };
  let seenRows = null; // the photos already brought into sight

  const showPreview = (file) => {
    if (preview.file !== file) {
      if (preview.url) URL.revokeObjectURL(preview.url);
      preview = { file, url: file ? URL.createObjectURL(file) : '' };
    }
    const img = dialog.querySelector('[data-photo-preview]');
    if (img && preview.url && img.src !== preview.url) img.src = preview.url;
  };

  function paint(st) {
    if (signal.aborted) return;
    if (st.open) {
      draw(String(photoSheet(st, { doc: editor.doc(), raw: raw(), at: at() })));
      if (!dialog.open) dialog.showModal();
      showPreview(st.file);
      if (st.rows !== seenRows) dialog.querySelector('.pic-ph-row')?.scrollIntoView({ block: 'nearest' }); // new photos arrive under the fold on a phone
      seenRows = st.rows;
    } else if (dialog.open) {
      dialog.close();
      view.querySelector(`[data-photo-open="${st.way}"]`)?.focus({ preventScroll: true });
    }
    repaint();
  }

  const flow = createPhoto({ calls, editor, reload, raw, at, kept: kept(id, createDrafts({ storage: browserStorage() })), onChange: paint });

  view.addEventListener('click', (ev) => {
    const opener = ev.target.closest?.('[data-photo-open]');
    if (opener && !opener.disabled) flow.open(opener.dataset.photoOpen);
  }, { signal });

  dialog.addEventListener('click', (ev) => {
    const button = ev.target.closest?.('button');
    if (!button || button.disabled) return;
    if (button.matches('[data-photo-close]')) flow.close();
    else if (button.matches('[data-photo-search]')) flow.search();
    else if (button.matches('[data-photo-use]')) flow.use(Number(button.dataset.row), button.dataset.photoUse);
    else if (button.matches('[data-photo-add]')) flow.addOwn();
  }, { signal });
  dialog.addEventListener('keydown', (ev) => { if (isSearchKey(ev)) { ev.preventDefault(); flow.search(); } }, { signal });
  dialog.addEventListener('input', (ev) => { if (ev.target.dataset?.field) flow.typed(ev.target.dataset.field, ev.target.value); }, { signal });
  dialog.addEventListener('change', (ev) => {
    const { dataset } = ev.target;
    if ('photoFile' in dataset) flow.file(ev.target.files?.[0]);
    else if (dataset.tick) flow.typed(dataset.tick, ev.target.checked);
    else if (dataset.pick) flow.choose(dataset.pick, ev.target.value);
  }, { signal });
  dialog.addEventListener('paste', (ev) => {
    const file = [...(ev.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (!file || flow.state().way !== 'own') return;
    ev.preventDefault();
    flow.file(file);
  }, { signal });
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); flow.close(); }, { signal });
  dialog.addEventListener('error', (ev) => { if (ev.target.tagName === 'IMG') ev.target.classList.add('pic-broken'); }, { capture: true, signal });

  signal.addEventListener('abort', () => { if (preview.url) URL.revokeObjectURL(preview.url); dialog.remove(); }, { once: true });

  return Object.freeze({ row: () => photoRow(flow.state(), editor.doc()), quiet: flow.quiet });
}
