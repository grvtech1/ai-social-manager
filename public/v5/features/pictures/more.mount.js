// The second half of the post page (browser only): what stands with the slides and beside the post on top of the first half. Each part has its own pure
// model and view; this file only puts them on the page and says where their markup goes.
import { api } from '../../../v2/core/dom.js';
import { moreApi } from './more.api.js';
import { mountPhoto } from './photo.mount.js';
import { createImported, importedView } from './imported.js';
import { mountShare } from './share.js';
import { aiLabelView, createAiLabel } from './ailabel.js';
import { html } from '../../core/html.js';
import { browserStorage, createDrafts } from '../../core/drafts.js';
import { altView, createAlt, createSingle, singleRow } from './single.js';

/**
 * editor = the post's editor (picture.editor.js); raw() = the last reading; model() = the page's model of it; reload() reads the post again; repaint() draws the page again;
 * at() = the slide in his hand on the desk; go(id) opens another post (only while he is still on this one); patchBar() draws the bar again.
 */
export function mountMore({ view, id, editor, raw, model, reload, repaint, patchBar, at, go, signal }) {
  const calls = moreApi(api, id);
  const photo = mountPhoto({ view, id, calls, editor, reload, raw, at, repaint, signal });
  mountShare({ view, model, editor, signal });
  const label = createAiLabel({ calls, reload, onChange: repaint });
  view.addEventListener('change', (ev) => { if (ev.target.matches?.('[data-ai]')) label.tick(ev.target.checked); }, { signal });
  const imported = createImported({ calls, reload, go, onChange: repaint });
  view.addEventListener('click', (ev) => {
    const press = ev.target.closest?.('[data-imp]');
    if (!press || press.disabled) return;
    if (press.dataset.imp === 'copy') imported.copy(); else imported.check();
  }, { signal });

  const single = createSingle({ calls, editor, reload, raw, go, onChange: repaint });
  const drafts = createDrafts({ storage: browserStorage() });
  const kept = { read: () => drafts.read(id, 'line-alt', '')?.text ?? '', keep: (text) => { if (text) drafts.save(id, 'line-alt', text, ''); else drafts.clear(id, 'line-alt'); } };
  const alt = createAlt({ calls, editor, reload, raw, kept, onChange: repaint });
  view.addEventListener('click', (ev) => {
    const press = ev.target.closest?.('[data-single]');
    if (!press || press.disabled) return;
    if (press.dataset.single === 'make') single.make(at()); else alt.save();
  }, { signal });
  view.addEventListener('input', (ev) => { if (ev.target.id === 'pic-alt') { alt.typed(ev.target.value); patchBar(); } }, { signal });

  return Object.freeze({
    /** Why Approve must wait for something typed here. */
    block: () => alt.block(),
    /** The editing parts of the post, with what takes their place for a post that cannot be changed as it is. */
    parts: (parts) => ({ ...parts, section: html`${raw()?.importStatus ? importedView(raw(), imported.state()) : parts.section}${altView(raw(), alt.state(), editor.view())}` }),
    /** What stands right under the row of slides. */
    desk: () => html`${photo.row()}${singleRow(raw(), editor.doc(), at(), single.state())}${aiLabelView(raw(), label.state())}`,
    /** Under "Where it goes", for a post that is approved or posted. */
    where: () => aiLabelView(raw(), label.state()),
    /** He opens the slides: an old sentence is not news. */
    opened: () => { photo.quiet(); label.quiet(); single.quiet(); },
  });
}
