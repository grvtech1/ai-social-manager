// App v5 (UI3 Settings): what the drawn Settings screen does. It opens the model, draws the page, and wires typing, the switches, the drawer,
// Save, Discard, Ctrl+S and the leave guard. Saving is the older screens' own save controller (only changed fields are sent); this file adds the
// parts the screen needs around it: focus after a refusal, the field a refusal names, a page that turns read-only when the server says "laptop
// only", and a late answer that must not draw on another page. Browser only: the rules are in settings.model.js and the markup in settings.view.js.
import { createWriteGuard } from '../../core/write-guard.js';
import { createSaveController, guardLeaving } from '../../../v2/features/settings/settings-b.save.js';
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { settings as W } from '../../strings/en.settings.js';
import { switchOf } from './ai.model.js';
import { openModel, defOf, groupOf, parseFor, hiddenErrors, waitsForSave } from './settings.model.js';
import { mountSheetHistory } from './sheet-history.js';
import { pageView, barView } from './settings.view.js';
import { rawOf, flipSwitch, showError, syncShown, reveal, resetBox, boxOf } from './settings.dom.js';
import { mountSafety } from './safety.page.js';
import { mountAi } from './ai.page.js';
import { mountAccounts } from './accounts.page.js';
import { mountKeys } from './keys.page.js';
import { mountPersonal } from './personal.page.js';
import { personal as PW } from '../../strings/en.personal.js';
import { mountOperations } from './ops.page.js';
import { mountSeries } from './series.page.js';
import { mountReelCheck } from './reel-check.page.js';
import { mountWords } from './words.page.js';
import { mountFind } from './find.page.js';
import { mountStart } from './start.page.js';
import { mountNeeds } from './needs.page.js';
import { mountSample } from './sample.page.js';
import { SERIES_PART } from './series.model.js';
import { aiLabelsIn } from './ai.words.js';
import { systemLabelsIn } from './system.words.js';
import { ai as A } from '../../strings/en.ai.js';
import { series as SER } from '../../strings/en.series.js';

const labelsIn = (text) => systemLabelsIn(aiLabelsIn(text)); // the older save sentences name a field by its path: an AI or System field gets its words
const SAVED_EVENT = 'app:settings-changed'; // the older screens send it after a save, so the shell can read the new state

/**
 * deps: target { group, field }, win, doc, request(method, path, body), listen(type, fn) on the view, stops[] (cleanup functions),
 * isAlive() (false once the page was left), leave (the leave guard's setter; the shared one by default).
 */
export function drawPage(view, data, { target, back = null, win, doc, request, listen, stops, isAlive, leave }) {
  const model = openModel({ data, hostname: win?.location?.hostname });
  const { store } = model;
  // readOnly can turn on later (the server said "laptop only" to a page that thought it was a laptop); running counts the requests in flight.
  const state = { readOnly: model.readOnly, current: target.group, status: null, running: 0, refusal: null };
  const $ = (selector) => view.querySelector(selector);
  const live = (fn) => (...args) => (isAlive() ? fn(...args) : undefined); // an answer that comes after the page was left draws nothing

  const paintBar = (count) => {
    if (state.status?.tone === 'ok' && count > 0) state.status = null; // a new change ends "Saved"
    const slot = $('#set-bar');
    const elsewhere = count > 0 && !waitsForSave(state.current) ? groupOf([...store.entries().keys()][0]) : null;
    if (slot) slot.innerHTML = String(barView({ count, elsewhere, status: state.status, readOnly: state.readOnly, back, busy: state.running > 0 }));
  };
  const paintPage = () => {
    const open = [...view.querySelectorAll('details[id]')].filter((d) => d.open).map((d) => d.id); // a fold he opened stays open
    view.innerHTML = String(pageView({ ...model, readOnly: state.readOnly }, { current: state.current, back }));
    paintBar(store.count());
    safety.redraw(); // the page's markup was written again: the Safety panel is drawn from what it already knows
    ai.redraw(); // and so is the live part of the AI group (from the edit store and what it already read)
    accounts.redraw(); // and the Accounts group (its frame is written again; a token that was being typed is gone, which is the safe way)
    keys.redraw(); // and its keys (the same: a key that was being typed is gone)
    personal.redraw(); // and the Personalization group (the same: a file or words that were being typed are gone, the consent box is unticked)
    operations.redraw(); // and the Operations cards (drawn again from what they already read)
    find.redraw(); // and the search box (with what was typed in it) and the six notes
    start.redraw(); // and the line beside the page's name
    needs.redraw(); // and what a choice still needs
    sample.redraw(); // and the line of caption
    series?.redraw(); // and the Series list card of System (its frame is written again; the list that was typed is kept by its controller)
    reelCheck?.redraw(); // and the 3D check card
    spelt?.redraw(); // and the words he corrected
    for (const id of open) { const fold = $(`#${id}`); if (fold) fold.open = true; }
  };
  const say = (kind, text) => { const line = $(kind === 'assertive' ? '#set-alert' : '#set-say'); if (line) line.textContent = text; };
  const focusStatus = () => { if (!view.contains(doc.activeElement)) $('#set-status')?.focus({ preventScroll: true }); };
  const topOf = (id) => $(id === null ? '#set-start' : `#set-g-${id}`);
  let steps = null; // the phone's Back button (sheet-history.js)
  const showGroup = (id) => {
    steps?.opened(state.current, id);
    state.current = id;
    $('.set-page')?.setAttribute('data-open', id ?? ''); // a phone shows either the drawer or the open sheet
    const first = $('#set-start');
    if (first) first.hidden = id !== null;
    for (const panel of view.querySelectorAll('.set-panel')) panel.hidden = panel.id !== `set-p-${id}`;
    for (const go of view.querySelectorAll('.set-go')) { if (go.dataset.go === (id ?? '')) go.setAttribute('aria-current', 'true'); else go.removeAttribute('aria-current'); }
    if (state.status?.tone === 'ok') state.status = null; // he moved on: "Saved" is old news
    paintBar(store.count()); // a section that works at once has no Save bar
    say('polite', id === null ? W.start : W.groups[id]);
    if (id === null) { start.show(); find.show(); }
    needs.show(id); // is a key or token missing for a choice of this section (reads only)
    if (id === 'safety') safety.show(); // the stop and the pauses are read fresh each time the group is opened
    if (id === 'ai') ai.show(); // the keys, the free AIs' numbers and the saved AI's models are read each time too (reads only)
    if (id === 'accounts') { accounts.show(); keys.show(); } // the accounts, the Facebook switch, phone access, Telegram and the keys are read each time too (reads only)
    else { accounts.wipe(); keys.wipe(); } // moving to another group empties a typed token or key, hides a pairing code and closes a confirm
    if (id === 'personal') personal.show(); // the clip, the photo and the facts are read each time the group is opened (reads only)
    else personal.wipe(); // moving away empties a chosen file and typed words, unticks the consent box and closes a question
    if (id === 'operations') operations.show(); // the jobs, health, costs, accounts, data, logs and backups are read each time too (reads only)
    else operations.wipe(); // moving away closes a question that is open and forgets a choice that was being made
    if (id === 'brand') spelt.show(); // the words he corrected (reads only)
    if (id === 'reel-engine') reelCheck.show(); // the 3D check is read each time the group is opened (reads only)
    if (id !== 'system') series?.close(); // a question about removing a series closes too (the list that was typed stays)
  };

  /** A card of the drawer was pressed. A phone hides the drawer behind the sheet, so focus goes to the sheet's name (and, on the way back, to the card). */
  const openCard = (id) => {
    const from = state.current;
    showGroup(id);
    const top = topOf(id);
    if ((top?.getBoundingClientRect?.().top ?? 0) < 0) top.scrollIntoView?.({ block: 'start' }); // the new sheet starts at its top, however far he had read in the last one
    if (view.contains(doc.activeElement) && doc.activeElement?.getClientRects?.().length !== 0) return;
    const next = id === null ? [...view.querySelectorAll('.set-go')].find((b) => b.dataset.go === from) : top;
    next?.focus?.({ preventScroll: id !== null });
    if (id !== null) win.scrollTo?.(0, 0);
  };

  // Every request of the save goes through here, so a refusal is known (its code, and the setting it names) when the controller reports it.
  // The AI group's instant switches wait while a save is on its way (and Save waits while a switch is), so the two never write the same part at once.
  let ai = null;
  let series = null; // the Series list card of System (a live part with its own save)
  let spelt = null; // the words he corrected, in Look and captions
  let reelCheck = null; // the 3D check card of Reel engine (reads only)
  const call = async (method, path, body) => {
    state.running += 1;
    if (state.running === 1) { paintBar(store.count()); ai?.redraw(); }
    state.refusal = null;
    try {
      return await request(method, path, body);
    } catch (err) {
      state.refusal = err;
      throw err;
    } finally {
      state.running -= 1;
      if (state.running === 0 && isAlive()) { paintBar(store.count()); ai?.redraw(); }
    }
  };
  const switchBusy = () => {
    if (personal?.busy()) { say('polite', PW.errors.savingFirst); return true; } // a clip or a photo is being saved: the Save bar waits for it
    if (series?.busy()) { say('polite', SER.waiting); return true; } // the Series list is saving: Save waits, so the two never write at the same time
    if (!ai?.switching()) return false;
    say('polite', A.instant.switching);
    return true;
  };
  const showStatus = (text, tone) => {
    state.status = { text, tone };
    const refusal = state.refusal;
    state.refusal = null;
    if (tone === 'error' && refusal?.code === 'laptop_only') { state.readOnly = true; paintPage(); focusStatus(); return; } // stale: no save control, typed values stay visible
    paintBar(store.count());
    // A save button that was pressed is gone with the bar's markup: focus goes to the field the server named, else to the message.
    if (tone === 'error' && !(refusal?.path && reveal(view, refusal.path, showGroup))) focusStatus();
  };

  // Safety (the stop and the pauses) acts at once, with its own calls: it is not part of the Save bar. A phone may stop and pause, never release or
  // resume; when the app answers "laptop only" to a page that thought it was on the laptop, the whole page limits itself to what a phone may do.
  const reload = () => win.location?.reload?.(); // Reload page, for a page that is out of date (the leave guard still asks first while changes are unsaved)
  // These controls write immediately and can return to the same spot after a fast reply.
  // Draft fields, local controls and existing question buttons keep their own behaviour.
  const allow = createWriteGuard();
  listen('click', (ev) => {
    const el = ev.target?.closest?.('button');
    const d = el?.dataset;
    if (!d || el.disabled) return;
    const direct = d.saf === 'pause' || d.ai === 'flip'
      || ['connect', 'reset-trial', 'fb-toggle', 'fb-check', 'serve-on', 'serve-off', 'pair', 'tg-pair', 'tg-test'].includes(d.acc);
    if (direct && !allow(JSON.stringify(d))) ev.stopImmediatePropagation?.();
  });
  const safety = mountSafety({
    view, doc, request, listen, isAlive, reload,
    phone: () => state.readOnly,
    onPhone: () => { if (!state.readOnly) { state.readOnly = true; paintPage(); } },
  });
  stops.push(() => safety.destroy());

  // The AI group's live part: the main AI chooser stages edits in the same store (the Save bar saves them); the three switches save at once with their
  // own small request. Both are laptop only: a phone shows words, and the app's own "laptop only" answer limits the page the same way.
  ai = mountAi({
    view, doc, request, store, aiPause: model.aiPause, listen, isAlive, reload,
    saving: () => state.running > 0 || Boolean(series?.busy()),
    phone: () => state.readOnly,
    onPhone: () => { if (!state.readOnly) { state.readOnly = true; paintPage(); } },
    onStaged: () => { syncShown(view, store); dropHiddenErrors(); },
  });
  stops.push(() => ai.destroy());

  // The Accounts group: every change acts at once with its own small request (there is no Save for it). A phone sees words only; the app's own
  // "laptop only" answer limits the page the same way.
  // The keys of the same group are a second live part. The two never write at the same time: each waits while the other has a request running (and
  // while the Series list is saving).
  let keys = null;
  const accounts = mountAccounts({
    view, doc, win, request, listen, isAlive, reload,
    phone: () => state.readOnly,
    onPhone: () => { if (!state.readOnly) { state.readOnly = true; paintPage(); } },
    blocked: () => Boolean(keys?.busy() || series?.busy()),
  });
  stops.push(() => accounts.destroy());
  keys = mountKeys({
    view, doc, request, listen, isAlive, reload,
    phone: () => state.readOnly,
    onPhone: () => { if (!state.readOnly) { state.readOnly = true; paintPage(); } },
    blocked: () => accounts.busy() || Boolean(series?.busy()),
  });
  stops.push(() => keys.destroy());

  // The Personalization group: the voice sample, your own voice clip, your photo (each with its consent), the brand memory summary and the facts about
  // this computer. Every change acts at once with its own small request after its own question (there is no Save for it). A phone sees words only; the
  // app's own "laptop only" answer limits the page the same way. It never writes while the Save bar does (and the Save bar waits for it).
  const personal = mountPersonal({
    view, doc, request, upload: request, listen, isAlive, reload, store,
    phone: () => state.readOnly,
    onPhone: () => { if (!state.readOnly) { state.readOnly = true; paintPage(); } },
    blocked: () => state.running > 0 || Boolean(series?.busy()),
  });
  stops.push(() => personal.destroy());
  // The Operations group (jobs, health, costs, cloud accounts, data and logs, backups, clean-up): reads when opened, every change asks first and acts at once with its
  // own small request (there is no Save for it). A phone sees words only; the app's own "laptop only" answer limits the page the same way.
  const operations = mountOperations({
    view, doc, request, listen, isAlive, reload,
    phone: () => state.readOnly,
    onPhone: () => { if (!state.readOnly) { state.readOnly = true; paintPage(); } },
  });
  stops.push(() => operations.destroy());
  // The Series list card of System saves on its own, with its own small request (a whole list under one key, never mixed with the Save bar's changes). It
  // waits while any other part of the page has a request running (and says so), and each of them waits while it has one: the Save bar, the AI switches,
  // the accounts and the keys. A phone sees words only.
  series = mountSeries({
    view, doc, request, listen, isAlive, reload, initial: data?.settings?.series,
    phone: () => state.readOnly,
    onPhone: () => { if (!state.readOnly) { state.readOnly = true; paintPage(); } },
    blocked: () => state.running > 0 || Boolean(accounts.busy() || keys.busy() || ai?.switching() || personal.busy()),
  });
  stops.push(() => series.destroy());
  spelt = mountWords({ view, request, listen, isAlive, readOnly: () => state.readOnly });
  reelCheck = mountReelCheck({ view, request, listen, isAlive, phone: () => state.readOnly });

  // Find a setting: a result opens the group of the setting and puts focus on it, the way a deep link does. It moves nothing and saves nothing.
  const parts = { ai, accounts, keys, personal, operations, series };
  // Leaving the Accounts or Personalization group empties what is typed there, so the menu and a search result ask first (false = he stays).
  const typedHere = () => accounts.typed() || keys.typed() || personal.typed();
  const mayOpen = (group) => group === state.current || !typedHere() || win.confirm(W.dropTyped);
  const openFound = ({ path, group, live: name, part }) => {
    if (!mayOpen(group)) return false;
    if (path) return reveal(view, path, showGroup) ? boxOf(view, path) : null;
    if (state.current !== group) showGroup(group);
    if (parts[name]) { parts[name].reveal(part); return null; }
    const head = topOf(group); // the stop, the pauses, the main AI and a whole section open their group
    head?.scrollIntoView?.({ block: 'start' });
    head?.focus?.({ preventScroll: true });
    return null;
  };
  steps = mountSheetHistory({ win, onBack: (id) => { if (!mayOpen(id)) return false; if (id !== state.current) openCard(id); return true; } });
  stops.push(() => steps.destroy());
  const find = mountFind({ view, store, listen, say: (text) => say('polite', text), open: openFound });
  const start = mountStart({ view, request, isAlive });
  const needs = mountNeeds({ view, request, isAlive, store, phone: () => state.readOnly });
  const sample = mountSample({ view, store, doc });

  const controller = createSaveController({
    store, api: call, laptop: !model.readOnly,
    say: live((kind, text) => say(kind, labelsIn(text))), paint: live(paintBar), showStatus: live((text, tone) => showStatus(labelsIn(text), tone)),
    focusPath: live((path) => reveal(view, path, showGroup)),
    onSaved: () => { win.dispatchEvent?.(new (win.CustomEvent ?? globalThis.CustomEvent)(SAVED_EVENT)); if (isAlive()) { ai.redraw(); if (state.current === 'reel-engine') reelCheck.show(); focusStatus(); } },
    onDiscarded: live(() => { ai.cancelPick(); state.status = { text: V2.settingsB.bar.discarded, tone: 'ok' }; paintPage(); focusStatus(); }),
  });

  // Save and go back (only with a return target): the page goes back ONLY when the whole save was a success. The controller's answer decides, never
  // its onSaved callback (that also runs after a half save). A partial save, a refusal, a network failure, a second save already running, edits typed
  // while it ran, or a page that was left all keep him here with the status text the save already showed.
  async function saveAndGoBack() {
    if (!back) return;
    const result = await controller.save();
    if (result !== 'saved' || !isAlive() || store.count() !== 0) return;
    win.location.hash = back.hash;
  }

  // A field that waits on another choice and holds a wrong value is dropped when it hides: it could not be fixed, and it would block the save.
  const dropHiddenErrors = () => {
    for (const path of hiddenErrors(store)) {
      store.apply(path, store.baselineValue(path), null);
      const box = boxOf(view, path);
      if (box) resetBox(box, defOf(path), store.baselineValue(path));
    }
  };
  const changed = (box) => {
    const def = box && defOf(box.dataset.path);
    if (!def || def.fileOnly || state.readOnly) return; // a setting only the laptop's file may change is words, never an edit (a stale box is ignored too)
    const { value, error } = parseFor(def, rawOf(box, def), store.baselineValue(def.path));
    showError(box, def, error);
    store.apply(def.path, value, error);
    syncShown(view, store);
    dropHiddenErrors();
    find.values();
    needs.redraw();
    sample.redraw();
    if (def.path.startsWith('ai.')) ai.redraw(); // the free AIs and the chooser's notes follow the fields they depend on
    if (def.kind === 'color') { const code = box.querySelector('.set-hex'); if (code) code.textContent = String(value); }
  };

  paintPage();
  view.removeAttribute('aria-busy');
  if (target.group === null) start.show();
  needs.show(target.group);
  if (target.group === 'safety') safety.show();
  if (target.group === 'brand') spelt.show();
  if (target.group === 'reel-engine') reelCheck.show();
  if (target.group === 'ai') ai.show();
  if (target.group === 'accounts') { accounts.show(target.field); keys.show(target.field); } // a deep link names a part or a key: it only scrolls to it
  else if (target.group === 'personal') personal.show(target.field); // a deep link names a card: it only scrolls to it
  else if (target.group === 'operations') operations.show(target.field); // a deep link names a card: it only scrolls to it
  else if (switchOf(target.field)) ai.reveal(switchOf(target.field)); // a deep link to a switch of the AI group only scrolls to it
  else if (target.field === SERIES_PART) series.show(target.field); // a deep link to the Series list card only scrolls to it
  else if (target.field) reveal(view, target.field, showGroup);

  listen('input', (ev) => changed(ev.target.closest('.set-ctl')));
  listen('change', (ev) => changed(ev.target.closest('.set-ctl')));
  const isSaveKey = (ev) => (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && String(ev.key).toLowerCase() === 's';
  listen('keydown', (ev) => {
    if (state.readOnly) return;
    if (isSaveKey(ev) && (ev.repeat || switchBusy())) { ev.preventDefault?.(); return; }
    controller.onKeydown(ev);
  });
  /** A part of a long sheet: its heading comes to the top of the window and has the focus. */
  function jumpTo(heading) {
    if (!heading) return;
    heading.tabIndex = -1; // a live part draws its own heading
    heading.scrollIntoView?.({ block: 'start' });
    heading.focus?.({ preventScroll: true });
  }
  listen('click', (ev) => {
    const go = ev.target.closest('[data-go]');
    if (go) { const id = go.dataset.go || null; if (id === null && steps.back()) return; if (mayOpen(id)) openCard(id); return; }
    const jump = ev.target.closest('[data-jump]');
    if (jump) { jumpTo(view.querySelector(`#${jump.dataset.jump}`)); return; }
    const toggle = ev.target.closest('.set-ctl [role="switch"]');
    if (toggle) { flipSwitch(toggle); changed(toggle.closest('.set-ctl')); return; }
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (state.readOnly || !act) return;
    if ((act === 'save' || act === 'save-back') && switchBusy()) return;
    if (act === 'save') controller.save();
    else if (act === 'save-back') saveAndGoBack();
    else if (act === 'discard' && state.running > 0) say('polite', V2.settingsB.bar.saving); // a running save would redraw the old values
    else if (act === 'discard') controller.discard();
  });
  // A click on another page and a closing tab ask first while there are unsaved changes; Back, Forward and a typed address are asked by the
  // router through the same shared guard (core/router.js), so one question covers all of them.
  // A pasted key or token is not an edit of the Save bar, but leaving would lose it: it counts as one unsaved change for this guard (the same question,
  // the same words). The text is read nowhere and kept nowhere; leaving (a yes) empties every field. Staying leaves the fields as they are.
  const guarded = {
    count: () => store.count() + (accounts.typed() || keys.typed() || personal.typed() ? 1 : 0) + (series.dirty() ? 1 : 0),
    discard: () => { store.discard(); accounts.wipe(); keys.wipe(); personal.wipe(); series.discard(); },
  };
  stops.push(guardLeaving({
    store: guarded, doc, win, currentHash: () => win.location?.hash ?? '',
    ask: async () => win.confirm(W.leave),
    go: (hash) => { win.location.hash = hash; },
    leave,
  }));
}
