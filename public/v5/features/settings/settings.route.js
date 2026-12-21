// App v5 (UI3 parity, slice A): the Settings screen at #/settings (#/settings/<group>?field=<path> opens a group and a field).
// The Reel engine and sound, Brand and look, Voice and video and Publishing rules settings, drawn from the older screens' field list.
// Saving is the older screens' own save controller: only changed fields are sent; a phone is read-only (the server is the real gate).
// Browser only: the rules are in settings.model.js, the markup in settings.view.js, the DOM helpers in settings.dom.js.
import { api } from '../../../v2/core/dom.js';
import { createSaveController, guardLeaving } from '../../../v2/features/settings/settings-b.save.js';
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { settings as W } from '../../strings/en.settings.js';
import { openModel, resolveTarget, defOf, parseFor } from './settings.model.js';
import { loadSettings, plainRequests } from './settings.api.js';
import { pageView, barView, loadingView, failedView } from './settings.view.js';
import { rawOf, flipSwitch, showError, syncShown, reveal } from './settings.dom.js';

export function mount(view, route, deps = {}) {
  const win = deps.win ?? globalThis.window;
  const doc = view.ownerDocument ?? globalThis.document;
  const request = plainRequests(deps.api ?? api);
  const target = resolveTarget(route?.rest, route?.params);
  const stops = [];
  let alive = true;

  const listen = (type, fn) => { view.addEventListener(type, fn); stops.push(() => view.removeEventListener(type, fn)); };
  const $ = (selector) => view.querySelector(selector);
  const failed = (text, retry) => {
    view.innerHTML = String(failedView(text));
    view.removeAttribute('aria-busy');
    $('[data-act="retry"]').addEventListener('click', retry, { once: true });
  };

  async function open() {
    view.innerHTML = String(loadingView());
    let data;
    try {
      data = await loadSettings(request);
    } catch (err) {
      if (alive) failed(W.loadFailed, open);
      return;
    }
    if (alive) draw(data);
  }

  function draw(data) {
    const model = openModel({ data, hostname: win?.location?.hostname });
    const { store, readOnly } = model;
    let current = target.group;
    let status = null; // { text, tone }: what happened to the last save, shown until the next change
    const paintPage = () => { view.innerHTML = String(pageView(model, { current })); paintBar(store.count()); };
    const paintBar = (count) => {
      if (status && count > 0 && status.tone === 'ok') status = null; // a new change ends "Saved"
      const slot = $('#set-bar');
      if (slot) slot.innerHTML = String(barView({ count, status }));
    };
    const say = (kind, text) => { const line = $(kind === 'assertive' ? '#set-alert' : '#set-say'); if (line) line.textContent = text; };
    const showGroup = (id) => {
      current = id;
      for (const panel of view.querySelectorAll('.set-panel')) panel.hidden = panel.id !== `set-p-${id}`;
      for (const go of view.querySelectorAll('.set-go')) { if (go.dataset.go === id) go.setAttribute('aria-current', 'true'); else go.removeAttribute('aria-current'); }
      say('polite', W.groups[id]);
    };
    const focusStatus = () => { if (!view.contains(doc.activeElement)) $('#set-status')?.focus({ preventScroll: true }); };

    const controller = createSaveController({
      store, api: request, say, laptop: !readOnly, paint: paintBar,
      showStatus: (text, tone) => { status = { text, tone }; paintBar(store.count()); },
      focusPath: (path) => reveal(view, path, showGroup),
      onSaved: focusStatus,
      onDiscarded: () => { status = { text: V2.settingsB.bar.discarded, tone: 'ok' }; paintPage(); focusStatus(); },
    });

    paintPage();
    view.removeAttribute('aria-busy');
    if (target.field) reveal(view, target.field, showGroup);

    const changed = (box) => {
      const def = box && defOf(box.dataset.path);
      if (!def || readOnly) return;
      const { value, error } = parseFor(def, rawOf(box, def));
      showError(box, def, error);
      store.apply(def.path, value, error);
      syncShown(view, store);
      if (def.kind === 'color') { const code = box.querySelector('.set-hex'); if (code) code.textContent = String(value); }
    };
    listen('input', (ev) => changed(ev.target.closest('.set-ctl')));
    listen('change', (ev) => changed(ev.target.closest('.set-ctl')));
    listen('keydown', controller.onKeydown);
    listen('click', (ev) => {
      const go = ev.target.closest('[data-go]');
      if (go) { showGroup(go.dataset.go); return; }
      const toggle = ev.target.closest('.set-ctl [role="switch"]');
      if (toggle) { flipSwitch(toggle); changed(toggle.closest('.set-ctl')); return; }
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (act === 'save') controller.save();
      else if (act === 'discard') controller.discard();
    });
    // A click on another page, a closing tab: ask first while there are unsaved changes (the router has no leave guard of its own).
    stops.push(guardLeaving({
      store, doc, win, currentHash: () => win.location?.hash ?? '',
      ask: async () => win.confirm(W.leave),
      go: (hash) => { win.location.hash = hash; },
      leave: () => () => {},
    }));
  }

  open();
  return () => {
    alive = false;
    for (const stop of stops) stop();
  };
}
