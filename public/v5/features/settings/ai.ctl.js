// App v5 (UI3 Settings slice B2): what the AI group's live part does, with no DOM in it (so the rules run under node --test).
//   - Main AI: picking one loads that AI's list of models (a read) and only THEN stages edits in the same edit store as the Save bar (the provider and
//     the model, nothing else). A list that fails, is empty or is overtaken stages nothing: the pick reverts, with a plain sentence. A paid AI is
//     never chosen by the app: not by default, not by a failed list, not by a missing answer. Nothing is saved here: the Save bar saves.
//   - The three instant switches save at once with a small patch and then READ the setting again; the value pressed is never trusted. A refusal, an
//     error or a read that cannot be understood leaves the switch where the app says it is and says why. One request at a time.
//   - While the Save bar is saving, the switches wait (and the page holds Save back while a switch is saving): saving() and switching() tell.
//   - A phone shows words only: it loads nothing and sends nothing (the app refuses a phone's change anyway).
//   - Nothing here spends money: every call is a list or a read, and no key value is ever read.
// Messages are codes ({ tone, kind }); the words are chosen by the view. The app's own error text is never shown.
import { valueNow } from './settings.model.js';
import { CHOICE_IDS, changesReader, choiceOf, stagePlan, readModels, readHealth, failureLines, keySetOf, chooserModel, legRows, notesOf, switchState, switchPatch, writerOf } from './ai.model.js';
import { loadModels, loadHealth, loadKeys, saveSwitch, readSettings } from './ai.api.js';
import { errorKind } from './safety.model.js';

const SWITCH_IDS = Object.freeze(['suggest', 'pacing', 'design']);
const usable = (entry) => entry?.status === 'ready' && entry.models.length > 0;
const note = (tone, kind, extra = {}) => Object.freeze({ tone, kind, ...extra });

/** Only the settings the three switches read (the rest of the app's answer is not kept). */
const switchSettingsOf = (settings) => Object.freeze({
  aiEdit: Object.freeze({ ai: settings?.aiEdit?.ai, proposals: settings?.aiEdit?.proposals, pacingHints: settings?.aiEdit?.pacingHints }),
  imagePosts: Object.freeze({ designTools: settings?.imagePosts?.designTools }),
});

/**
 * createAiController({ request, store, aiPause, phone, onPhone, onStaged, saving }): request(method, path, body) is the Settings screen's request function;
 * store is the page's edit store; phone() says whether this page is limited to a phone's rights; onPhone() is called when the app says "laptop only";
 * onStaged() is called after an edit was staged (the page then shows or hides the fields that wait on the provider); saving() says whether the Save
 * bar has a save on its way.
 * Returns { state, view, subscribe, load, pick, pickModel, refresh, flip, switching, cancelPick, destroy }.
 */
export function createAiController({ request, store, aiPause = null, phone = () => false, onPhone = () => {}, onStaged = () => {}, saving = () => false }) {
  let state = Object.freeze({
    keys: null, legs: Object.freeze([]), failures: Object.freeze([]), lists: Object.freeze({}), pick: null, refreshing: null, busy: null, message: null, switchMessage: null,
    switches: switchSettingsOf(store.settings()),
  });
  let alive = true;
  let picks = 0; // the newest pick wins
  let loads = 0; // the newest load wins
  const listeners = new Set();

  const set = (patch) => {
    if (!alive) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn(state);
  };
  const now = (path) => valueNow(store, path);
  const withList = (id, entry) => ({ lists: Object.freeze({ ...state.lists, [id]: entry }) });

  /** What the screen draws now: the chooser, the free AIs, the two notes and the three switches. */
  function view() {
    const chooser = chooserModel({ baseline: store.settings(), now, lists: state.lists, pick: state.pick, keys: state.keys });
    return Object.freeze({
      chooser,
      refreshing: state.refreshing,
      legs: legRows({ now, legs: state.legs, keys: state.keys }),
      failures: state.failures,
      notes: notesOf({ aiPause, freeFallbacks: now('ai.freeFallbacks'), keys: state.keys, ai: store.settings()?.ai }),
      writer: writerOf({ settings: store.settings(), keys: state.keys, legs: state.legs, lists: state.lists, pause: aiPause }),
      reader: changesReader({ ai: store.settings()?.aiEdit?.ai, freeTier: store.settings()?.ai?.gemini?.freeTier, keys: state.keys }),
      switches: Object.freeze(Object.fromEntries(SWITCH_IDS.map((id) => [id, switchState(id, state.switches)]))),
      busy: state.busy,
      saving: saving(),
      message: state.message,
      switchMessage: state.switchMessage,
    });
  }

  /** The models of one AI, or { status: 'failed' } for any failure or a damaged answer. */
  async function fetchList(id, { refresh = false } = {}) {
    try {
      return readModels(await loadModels(request, id, { refresh })) ?? { status: 'failed' };
    } catch {
      return { status: 'failed' };
    }
  }

  /** Stages the pick: the provider and its model are edits of the Save bar; the models of the other AIs hold no edit. False when there is nothing to stage. */
  function stage(id) {
    const plan = stagePlan({ choiceId: id, list: state.lists[id], baseline: store.settings() });
    if (!plan) return false;
    store.apply('ai.provider', plan.provider);
    if (plan.modelPath) store.apply(plan.modelPath, plan.model);
    for (const path of plan.clear) store.apply(path, store.baselineValue(path));
    return true;
  }

  const shown = () => view().chooser.choices.find((c) => c.shown);

  async function load() {
    if (!alive || phone()) return;
    loads += 1;
    const mine = loads;
    const current = () => alive && mine === loads;
    const id = choiceOf(store.settings().ai).id; // the SAVED main AI: its list is what the chooser shows when the group opens
    const wantList = id !== 'template' && !usable(state.lists[id]);
    await Promise.all([
      loadKeys(request).then((answer) => { if (current()) set({ keys: answer === null ? null : keySetOf(answer) }); }),
      loadHealth(request).then((answer) => { if (current()) set({ legs: readHealth(answer), failures: failureLines(answer) }); }),
      wantList ? fetchList(id).then((entry) => { if (current()) set(withList(id, entry)); }) : null,
    ]);
  }

  async function pick(id) {
    if (!alive || phone() || !CHOICE_IDS.includes(id)) return;
    picks += 1;
    const mine = picks;
    if (id !== 'template' && !usable(state.lists[id])) {
      set({ pick: Object.freeze({ id, status: 'loading' }), message: null });
      const entry = await fetchList(id);
      if (!alive || mine !== picks) return; // overtaken by a newer pick, or the page was left
      set(withList(id, entry));
      if (!usable(entry)) { set({ pick: null, message: note('error', entry.status === 'ready' ? 'noModels' : 'listFailed') }); return; }
    }
    if (phone()) { set({ pick: null }); return; }
    stage(id);
    set({ pick: null, message: null });
    onStaged();
  }

  function pickModel(modelId) {
    if (!alive || phone() || state.pick) return;
    const choice = shown();
    const entry = choice ? state.lists[choice.id] : null;
    if (!choice?.section || !usable(entry) || !entry.models.some((m) => m.id === modelId)) return; // only a model of the list can be staged
    store.apply(`ai.${choice.section}.model`, modelId);
    set({ message: null });
    onStaged();
  }

  async function refresh() {
    const choice = shown();
    if (!alive || phone() || state.pick || state.refreshing || !choice?.section) return;
    const id = choice.id;
    set({ refreshing: id, message: null });
    const entry = await fetchList(id, { refresh: true });
    if (!alive) return;
    if (usable(entry)) { set({ ...withList(id, entry), refreshing: null, message: note('ok', 'refreshed') }); return; }
    // the list that was there stays (a failed refresh must not empty the chooser)
    set({ ...withList(id, state.lists[id] ?? entry), refreshing: null, message: note('error', entry.status === 'ready' ? 'noModels' : 'listFailed') });
  }

  /** The app's own state of the three switches, read again after the change. */
  async function readBack() {
    try {
      const answer = await readSettings(request);
      return answer && typeof answer === 'object' && answer.settings && typeof answer.settings === 'object' ? switchSettingsOf(answer.settings) : null;
    } catch {
      return null;
    }
  }

  async function flip(id) {
    const before = switchState(id, state.switches);
    if (!alive || state.busy || phone() || saving() || !before || before.disabled) return;
    const want = !before.on;
    const patch = switchPatch(id, want);
    if (!patch) return;
    set({ busy: id, switchMessage: null });
    let failure = null;
    try {
      await saveSwitch(request, patch);
    } catch (err) {
      failure = errorKind(err);
      if (failure === 'laptop' && alive) onPhone(); // a late answer never reaches a page that was left
    }
    const read = await readBack(); // never trust the pressed value: ask the app what is true now
    if (!alive) return;
    if (!read) { set({ busy: null, switchMessage: note('error', failure === 'laptop' ? 'laptop' : 'unread', { id }) }); return; }
    const after = switchState(id, read);
    const message = failure ? note('error', failure, { id }) : after.on === want ? note('ok', 'saved', { id, on: want }) : note('error', 'differs', { id });
    set({ busy: null, switches: read, switchMessage: message });
  }

  return Object.freeze({
    state: () => state,
    view,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    load,
    pick,
    pickModel,
    refresh,
    flip,
    /** Is a switch being saved right now? (The page does not start a Save meanwhile.) */
    switching: () => state.busy !== null && SWITCH_IDS.includes(state.busy),
    /** The edits were thrown away: a pick that was waiting for its list is dropped with them. */
    cancelPick() { picks += 1; if (state.pick || state.message) set({ pick: null, message: null }); },
    destroy() { alive = false; listeners.clear(); },
  });
}
