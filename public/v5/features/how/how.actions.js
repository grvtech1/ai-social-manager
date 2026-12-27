// The two calls behind the press: what it would start (asked a moment after every choice, saves nothing) and the press
// itself. An answer to an older choice is dropped. `page` = the route's handle.
import { fmt } from '../../strings/en.js';
import { HOW as W } from '../../strings/en.how.js';
import { placeNames } from '../../core/place-names.js';
import { changesOf } from './how.model.js';

const WAIT_MS = 250;

export function createPress(page) {
  let timer = null;
  let asked = 0;
  let key = '';

  const bodyNow = () => {
    const { screen, draft } = page.get();
    return { versionId: screen.versionId, ...changesOf(screen, draft) };
  };

  /** Ask the server what these choices would start; the same choices are not asked twice. */
  function recheck() {
    const { screen } = page.get();
    if (!screen || screen.block) return;
    const next = JSON.stringify(bodyNow());
    if (next === key) return;
    key = next;
    asked += 1;
    const mine = asked;
    clearTimeout(timer);
    page.setUi({ check: null, checkError: '' });
    if (!screen.laptop || !page.somethingChanged()) return;
    timer = setTimeout(async () => {
      try {
        const check = await page.calls.check(page.id, bodyNow());
        if (mine === asked && !page.gone()) page.setUi({ check });
      } catch (err) {
        if (mine === asked && !page.gone()) page.setUi({ checkError: err?.message || W.generic });
      }
    }, WAIT_MS);
  }

  /** The one press that changes the video. */
  async function save() {
    if (page.get().ui.saving) return;
    page.setUi({ saving: true, asking: false, saveError: '' });
    try {
      const saved = await page.calls.save(page.id, bodyNow());
      if (page.gone()) return;
      const done = saved.unchanged ? W.press.same
        : saved.waitingFor ? fmt(W.press.doneWaits, { n: saved.versionNo, what: placeNames(saved.waitingFor) })
          : fmt(W.press.done, { n: saved.versionNo });
      key = '';
      await page.reload({ done });
    } catch (err) {
      if (!page.gone()) page.setUi({ saving: false, saveError: [err?.message || W.generic, err?.hint].filter(Boolean).join('. ') });
    }
  }

  /** "Use this for this video": only for checked choices, and first a question when Edit holds unsaved changes. */
  async function use() {
    const { screen, ui } = page.get();
    if (!screen.laptop || !page.somethingChanged() || !ui.check || ui.check.unchanged || ui.saving) return;
    if (screen.dirty) { page.setUi({ asking: true }); return; }
    await save();
  }

  return Object.freeze({ recheck, use, save, stop: () => clearTimeout(timer) });
}
