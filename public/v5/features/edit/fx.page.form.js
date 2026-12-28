// "Get the page": the app's own capture of the link he gave, then a look whether his words are on it. The calls are the
// ones of "Show a web page" (pagecard/page.api.js); only the capture visits another site, and only on his press.
import { pageApi } from '../pagecard/page.api.js';
import { FX, fill } from '../../strings/en.effects.js';
import { findWords } from './fx.page.model.js';
import { pageFormView } from './fx.page.form.view.js';

const W = FX.web;
const BLANK = Object.freeze({ key: null, url: '', words: '', pick: '', busy: false, said: '' });
const NONE = Object.freeze({ sources: Object.freeze([]), taken: Object.freeze([]) });
const SAID = Object.freeze({ busy: W.busy, capture_blocked: W.blocked, capture_login: W.login, capture_timeout: W.slow, fetch_failed: W.away });
const NOT_OPENED = /net::ERR_/; // the browser's own word for a page it could not open
export const sayOf = (err) => SAID[err?.code] ?? (NOT_OPENED.test(err?.message) ? W.away : fill(W.failed, { why: [err?.message, err?.hint].filter(Boolean).join(' ') }));
export const WEB_ADDRESS = /^https?:\/\/\S+$/i;

/**
 * { view(key, more), type(name, value), submit(still, done), busy(), said(), reset() }. `key` names what the form is for: another
 * key starts it empty. `pages` is createPages (fx.data.js); redraw() draws the panel again.
 */
export function createPageForm({ api, contentId, pages, redraw }) {
  const web = pageApi(api);
  let f = BLANK;
  let offers = NONE;
  let asked = false;
  let round = 0; // a press belongs to the form as it stood: closed or opened anew, its answer is dropped
  let taken = null; // { url, assetId }: a page already taken for this link, on which the words were not found
  const set = (patch) => { f = Object.freeze({ ...f, ...patch }); };

  /** The pages this video has already, asked once until one more is taken. Without them the link field still works. */
  function askOffers() {
    if (asked) return;
    asked = true;
    web.presenter(contentId).then((answer) => {
      offers = { sources: (answer.sources ?? []).filter((s) => s.url), taken: answer.files?.pages ?? [] };
      redraw();
    }).catch(() => { asked = false; });
  }

  function type(name, value) {
    if (name === 'words') set({ words: value, said: '' });
    else if (name === 'url') set({ url: value, pick: '', said: '' });
    else if (value.startsWith('src:')) set({ url: offers.sources.find((s) => `src:${s.id}` === value)?.url ?? '', pick: value, said: '' });
    else set({ pick: value, url: '', said: '' });
  }

  const load = (assetId) => { pages.retry(); return pages.load(assetId); };

  /** The captured page for what he gave: the one he chose, the one just taken for this link, or a new one. */
  async function pageFor(url, words) {
    if (f.pick.startsWith('pic:')) return f.pick.slice(4);
    if (taken?.url === url && findWords((await load(taken.assetId)).words, words)) return taken.assetId;
    const { asset } = await web.capture(contentId, { url, top: words }); // the words bring that part into the picture
    taken = { url, assetId: asset.id };
    asked = false;
    return asset.id;
  }

  /** `still()`: he is still where he pressed; done({ assetId, text }) puts the page on the effect. */
  async function submit(still, done) {
    if (f.busy) return;
    const words = f.words.trim();
    const url = f.url.trim();
    if (!f.pick.startsWith('pic:') && !WEB_ADDRESS.test(url)) { set({ said: W.needLink }); redraw(); return; }
    if (!words) { set({ said: W.needWords }); redraw(); return; }
    const mine = round;
    const here = () => round === mine && still();
    set({ busy: true, said: '' });
    redraw();
    try {
      const assetId = await pageFor(url, words);
      const page = await load(assetId);
      if (!here()) return;
      const found = Boolean(findWords(page.words, words));
      set({ busy: false, said: found ? '' : FX.wordsNotThere });
      if (found) done({ assetId, text: words });
      redraw();
    } catch (err) {
      if (!here()) return;
      set({ busy: false, said: sayOf(err) });
      redraw();
    }
  }

  return Object.freeze({
    view(key, { marks = false, pick = '' } = {}) {
      if (f.key !== key) { round += 1; f = Object.freeze({ ...BLANK, key, pick }); }
      askOffers();
      return pageFormView({ ...f, offers, marks });
    },
    type,
    submit,
    busy: () => f.busy, // a page is being taken for this form
    said: () => f.said,
    reset() { round += 1; f = BLANK; },
  });
}
