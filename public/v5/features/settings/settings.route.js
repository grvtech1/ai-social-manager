// App v5 (UI3 parity, slice A): the Settings screen at #/settings (#/settings/<group>?field=<path> opens a group and a field).
// The Reel engine and sound, Brand and look, Voice and video and Publishing rules settings, drawn from the older screens' field list.
// Saving is the older screens' own save controller: only changed fields are sent; a phone is read-only (the server is the real gate).
// Browser only: the rules are in settings.model.js, the markup in settings.view.js, what the page does in settings.page.js.
import { api } from '../../../v2/core/dom.js';
import { failText } from '../../../v2/core/request.js';
import { settings as W } from '../../strings/en.settings.js';
import { returnOf } from '../../core/return-target.js';
import { resolveTarget } from './settings.model.js';
import { loadSettings, plainRequests } from './settings.api.js';
import { loadingView, failedView } from './settings.view.js';
import { drawPage } from './settings.page.js';
import { withSheet } from './sheet-history.js';

/** mount(view, route, deps?) -> cleanup. deps (tests): win, api, leave (the leave guard's setter). */
export function mount(view, route, deps = {}) {
  const win = deps.win ?? globalThis.window;
  const doc = view.ownerDocument ?? globalThis.document;
  const request = plainRequests(deps.api ?? api);
  const target = withSheet(resolveTarget(route?.rest, route?.params), win);
  const back = returnOf(route?.params); // where a link from another screen came from (an accepted in-app address only), else null
  const stops = [];
  let alive = true;

  const listen = (type, fn) => { view.addEventListener(type, fn); stops.push(() => view.removeEventListener(type, fn)); };
  const failed = (err) => {
    // "Change this at the laptop" cannot be fixed by trying again; a timeout or a dropped connection says its own words.
    const phone = err?.code === 'laptop_only';
    view.innerHTML = String(failedView(phone ? W.phoneLine : failText(err, W.loadFailed), { retry: !phone, back }));
    view.removeAttribute('aria-busy');
    view.querySelector('[data-act="retry"]')?.addEventListener('click', open, { once: true });
  };

  async function open() {
    if (!alive) return;
    view.innerHTML = String(loadingView());
    let data;
    try {
      data = await loadSettings(request);
    } catch (err) {
      if (alive) failed(err);
      return;
    }
    if (alive) drawPage(view, data, { target, back, win, doc, request, listen, stops, isAlive: () => alive, leave: deps.leave });
  }

  open();
  return () => {
    alive = false;
    for (const stop of stops) stop();
  };
}
