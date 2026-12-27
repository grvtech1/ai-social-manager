// The second half of the post page (browser only): what stands with the slides and beside the post on top of the first half. Each part has its own pure
// model and view; this file only puts them on the page and says where their markup goes.
import { api } from '../../../v2/core/dom.js';
import { moreApi } from './more.api.js';
import { mountPhoto } from './photo.mount.js';

/**
 * editor = the post's editor (picture.editor.js); raw() = the last reading; reload() reads the post again; repaint() draws the page again;
 * at() = the slide in his hand on the desk.
 */
export function mountMore({ view, id, editor, raw, reload, repaint, at, signal }) {
  const calls = moreApi(api, id);
  const photo = mountPhoto({ view, id, calls, editor, reload, raw, at, repaint, signal });
  return Object.freeze({
    /** What stands right under the row of slides. */
    desk: () => photo.row(),
    /** He opens the slides: an old sentence is not news. */
    opened: () => photo.quiet(),
  });
}
