// App v5 (UI3 Settings slice B2): the AI group's live part in the page. It draws ai.view.js from the controller's state and carries the changes and
// the clicks to the controller. The focus rule: whatever control had focus inside the AI part keeps it after the part is drawn again (a pick, a
// list that arrives, a switch that finishes); focus that is somewhere else (another group, a field) is left alone. Browser only: the rules are in
// ai.ctl.js and ai.model.js, the markup in ai.view.js.
import { createAiController } from './ai.ctl.js';
import { aiView } from './ai.view.js';
import { CHOICE_IDS, SWITCHES } from './ai.model.js';

/** The selector of a control of the AI part, from the element that has focus; null for anything this part does not know. */
function selectorOf(el) {
  const kind = el?.dataset?.ai;
  if (kind === 'choice' && CHOICE_IDS.includes(el.value)) return `[data-ai="choice"][value="${el.value}"]`;
  if (kind === 'flip' && Object.hasOwn(SWITCHES, el.dataset.id)) return `[data-ai="flip"][data-id="${el.dataset.id}"]`;
  return kind === 'model' || kind === 'refresh' || kind === 'reload' || kind === 'newer' ? `[data-ai="${kind}"]` : null;
}

/**
 * deps: view (the Settings page), doc, request(method, path, body), store (the page's edit store), aiPause, listen(type, fn) on the view, isAlive(),
 * phone() (this page may not change anything), onPhone() (the app said "laptop only"), onStaged() (an edit was staged: the page shows the fields that
 * wait on it and the Save bar), saving() (the Save bar has a save on its way: the switches wait), reload() (Reload page, for a page that is out of date).
 * Returns { show, redraw, switching, cancelPick, destroy }: show() reads the keys, the free AIs and the saved AI's models (when the AI group is on screen),
 * redraw() draws the part again after the page, or a field of the page, changed.
 */
export function mountAi({ view, doc, request, store, aiPause, listen, isAlive, phone, onPhone, onStaged, saving, reload = () => doc.defaultView?.location?.reload?.() }) {
  const ctl = createAiController({ request, store, aiPause, phone, onPhone, onStaged, saving });
  const slot = () => view.querySelector('[data-slot="ai"]');

  function paint() {
    const box = slot();
    if (!box || !isAlive()) return;
    const active = doc.activeElement;
    const keep = active && box.contains(active) ? selectorOf(active) : null; // a control of this part has focus: it gets it back
    box.innerHTML = String(aiView(ctl.view(), { phone: phone() }));
    if (keep) (box.querySelector(keep) ?? box.querySelector('[data-ai="model"]'))?.focus?.();
  }
  const stopListening = ctl.subscribe(paint);

  listen('change', (ev) => {
    const el = ev.target?.closest?.('[data-ai]');
    const box = slot();
    if (!el || !box || !box.contains(el) || !isAlive()) return;
    if (el.dataset.ai === 'choice') ctl.pick(el.value);
    else if (el.dataset.ai === 'model') ctl.pickModel(el.value);
  });
  listen('click', (ev) => {
    const el = ev.target?.closest?.('[data-ai]');
    const box = slot();
    if (!el || !box || !box.contains(el) || !isAlive()) return;
    if (el.dataset.ai === 'refresh') ctl.refresh();
    else if (el.dataset.ai === 'newer') ctl.pickModel(ctl.view().chooser.model?.newer);
    else if (el.dataset.ai === 'flip') ctl.flip(el.dataset.id);
    else if (el.dataset.ai === 'reload') reload();
  });

  return {
    show() { if (slot()) ctl.load(); },
    redraw: paint,
    switching: () => ctl.switching(),
    cancelPick: () => ctl.cancelPick(),
    destroy() { stopListening(); ctl.destroy(); },
  };
}
