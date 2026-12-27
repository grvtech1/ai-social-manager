// "A web page" among his files: the app takes a picture of the page he names (its own capture, which visits the site only on
// this press), in the shape of the video. Then it is one of his files, and it stands over the words he chose.
import { FX } from '../../strings/en.effects.js';
import { pageApi } from '../pagecard/page.api.js';
import { sayOf, WEB_ADDRESS } from './fx.page.form.js';

const BLANK = Object.freeze({ open: false, url: '', top: '', busy: false, said: '' });

/** words() -> what he chooses a file for now, or null; arrived(assetId): the picture is there, and these are still the words; late(): it is there, and he has gone on to something else. */
export function createOverWeb({ api, id, words, arrived, late, changed, signal }) {
  const web = pageApi(api);
  let f = BLANK;
  let forWords = null; // the words he pressed for
  const set = (patch) => { f = Object.freeze({ ...f, ...patch }); };

  async function get() {
    if (f.busy) return;
    const url = f.url.trim();
    if (!WEB_ADDRESS.test(url)) { set({ said: FX.web.needLink }); return; }
    forWords = words();
    set({ busy: true, said: '' });
    try {
      const { asset } = await web.capture(id, { url, top: f.top.trim(), tall: true });
      set(BLANK);
      if (!signal.aborted) { if (forWords && words() === forWords) await arrived(asset.id); else late(); }
    } catch (err) {
      set({ busy: false, said: sayOf(err) });
    }
    if (!signal.aborted) changed();
  }

  return Object.freeze({
    form: () => f,
    /** A page is being taken, and it goes over his words when it is there. */
    coming: () => f.busy && Boolean(forWords) && words() === forWords,
    /** The tile: the form comes, or goes again. */
    toggle: () => set({ open: !f.open, said: '' }),
    type: (name, value) => set({ [name]: value, said: '' }),
    get,
  });
}
