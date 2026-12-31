// App v5 (UI3 Settings slice B2): Settings > AI, the pure side. The group draws the SAME 32 field definitions as the older AI screen
// (public/v2/features/settings/ai.model.js: spending limits, free AIs, which AI does each task, advanced) and uses the older chooser rules,
// so the two looks cannot disagree about what a field is or what a save sends. This file lays them out as cards and holds the rules that keep
// money safe:
//   - a paid AI is never the default: a missing or unknown provider is "No AI";
//   - a pick of a main AI becomes edits only from a real, non-empty list of that AI's models (a failed, empty or still loading list stages nothing);
//   - nothing here reads or keeps a key value: only the NAMES of the keys that are saved.
// Pure: no DOM, no network.
import { AI_FIELDS, ALL_AI_FIELDS, aiChoices, currentAiChoice, FREE_LEGS, legStatus, freeKeyWarning } from '../../../v2/features/settings/ai.model.js';
import { fmt } from '../../strings/en.js';
import { ai as A } from '../../strings/en.ai.js';
import { mainClosed, orderClosed } from '../../../js/closed-ai.js';

const at = (obj, path) => String(path).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

// ---------- the 32 fields, as the screen's own definitions ----------
const CLAUDE_ONLY = Object.freeze({ path: 'ai.provider', in: Object.freeze(['anthropic']) }); // the Claude settings wait on Claude being the main AI
// The address of the AI on this PC is on the app's local-only list (src/core/local-tools.js): only the laptop's own file may change it, every edit over the web is
// refused. So it is words with a note here, never a box (test/v5-settings-ai-localonly.test.js holds this list to the server's).
const FILE_ONLY = Object.freeze(['ai.local.baseUrl']);
const TAB_OF = new Map(Object.entries(AI_FIELDS).flatMap(([tab, specs]) => specs.map((s) => [s.path, tab])));

function defFor(spec) {
  return Object.freeze({
    path: spec.path,
    kind: spec.type,
    key: spec.key, // finds its name and hint in the older words
    ...(spec.options ? { options: Object.freeze(spec.options.map((o) => o.value)) } : {}),
    ...(spec.min !== undefined ? { min: spec.min } : {}),
    ...(spec.max !== undefined ? { max: spec.max } : {}),
    ...(spec.type === 'text' ? { trim: true } : {}),
    ...(FILE_ONLY.includes(spec.path) ? { fileOnly: true } : {}),
    ...(TAB_OF.get(spec.path) === 'advanced' ? { level: 'more' } : {}),
    ...(spec.path.startsWith('ai.anthropic.') ? { showIf: CLAUDE_ONLY } : {}),
  });
}

/** The 32 definitions, in the older screen's own order. */
export const AI_DEFS = Object.freeze(ALL_AI_FIELDS.map(defFor));

const cardOf = (tab) => Object.freeze({ id: `ai-${tab}`, group: 'ai', section: 'ai', tab, title: A.cards[tab].title, sub: A.cards[tab].sub, defs: Object.freeze(AI_DEFS.filter((d) => TAB_OF.get(d.path) === tab)) });

/** The cards of the AI group in the older page's order. Advanced is a fold (all its fields are "more"). */
export const AI_CARDS = Object.freeze(['free', 'tasks', 'spending', 'advanced'].map(cardOf));

// ---------- the five main AIs ----------
const CHOICES = Object.freeze(aiChoices({}, () => false).map((c) => Object.freeze({ id: c.id, provider: c.provider, section: c.section, label: c.label, keyName: c.keyName })));
/** The name of a main AI ("ChatGPT (OpenAI)"). */
export const aiChoiceName = (id) => CHOICES.find((c) => c.id === id)?.label ?? '';
export const CHOICE_IDS = Object.freeze(CHOICES.map((c) => c.id));
const MODEL_PATHS = Object.freeze(CHOICES.filter((c) => c.section).map((c) => `ai.${c.section}.model`));

/** The choice a saved ai block names; anything missing or unknown is "No AI" (never a paid one). */
export const choiceOf = (ai) => currentAiChoice(ai);

/** Does the choice cost money? ChatGPT and Claude always; Gemini unless its key is on the free plan; the AI on this PC and "No AI" never. */
export const isPaid = (id, gemini) => id === 'openai' || id === 'anthropic' || (id === 'gemini' && gemini?.freeTier !== true);

const keyState = (choice, keys) => (!choice.keyName ? 'none' : keys ? (keys.has(choice.keyName) ? 'saved' : 'missing') : 'unknown');

/** The names of the keys that are saved, from the list the app sends. Only names: a value is never read. */
export function keySetOf(list) {
  const names = Array.isArray(list) ? list.filter((x) => x && typeof x === 'object' && typeof x.name === 'string' && x.configured === true).map((x) => x.name) : [];
  return new Set(names);
}

function pricesOf(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {};
  for (const k of ['inputPerMTok', 'outputPerMTok']) if (num(p[k]) !== undefined) out[k] = p[k];
  for (const k of ['freeTier', 'yours']) if (typeof p[k] === 'boolean') out[k] = p[k];
  return Object.freeze(out);
}

/** GET /api/ai/models -> { status: 'ready', models: [{ id, price }], source: 'live' | 'saved', keySet } or null for a damaged answer. */
export function readModels(answer) {
  if (!answer || typeof answer !== 'object' || !Array.isArray(answer.models)) return null;
  const models = answer.models.filter((m) => m && typeof m.id === 'string' && m.id.trim() !== '').map((m) => Object.freeze({ id: m.id, price: pricesOf(m.price), ...(m.newest === true ? { newest: true } : {}) }));
  return Object.freeze({ status: 'ready', models: Object.freeze(models), source: answer.source === 'live' ? 'live' : 'saved', keySet: answer.keySet === true });
}

/** GET /api/ai/health -> the numbers of each free AI's day (nothing else is kept). */
export const readHealth = (answer) => Object.freeze((Array.isArray(answer?.legs) ? answer.legs : []).filter((l) => l && typeof l.id === 'string').map((l) => Object.freeze({
  id: l.id, calls: num(l.calls) ?? 0, callCap: num(l.callCap) ?? 0, neurons: num(l.neurons) ?? 0, neuronCap: num(l.neuronCap) ?? 0, limitReached: l.limitReached === true,
})));

/** GET /api/ai/health -> the failed calls of the last days as one plain line per service: "Gemini: 12 busy, 5 over the daily limit in 7 days". */
export function failureLines(answer) {
  const F = A.failures;
  const word = (cls, n) => fmt(n === 1 && Object.hasOwn(F.one, cls) ? F.one[cls] : F.many[Object.hasOwn(F.many, cls) ? cls : 'other'], { n });
  return Object.freeze((Array.isArray(answer?.failures) ? answer.failures : []).flatMap((row) => {
    const counts = Object.entries(row?.counts ?? {}).filter(([, n]) => num(n) > 0).sort((a, b) => b[1] - a[1]);
    if (typeof row?.provider !== 'string' || counts.length === 0) return [];
    const name = Object.hasOwn(F.names, row.provider) ? F.names[row.provider] : row.provider;
    return [fmt(F.line, { name, parts: counts.map(([cls, n]) => word(cls, n)).join(', '), days: num(answer.failureDays) ?? 7 })];
  }));
}

/**
 * What picking a main AI changes, from a list that really loaded: { provider, modelPath, model, clear }. `clear` = the model settings of the OTHER
 * AIs, which must hold no edit of their own. The saved model stays when it is listed, else the first listed model is staged (it shows, and it
 * counts as a change). No list, a failed, empty or still loading list, or an unknown choice: null, nothing is staged. "No AI" needs no list.
 */
export function stagePlan({ choiceId, list, baseline }) {
  const choice = typeof choiceId === 'string' ? CHOICES.find((c) => c.id === choiceId) : null;
  if (!choice) return null;
  if (!choice.section) return Object.freeze({ provider: choice.provider, modelPath: null, model: null, clear: MODEL_PATHS });
  if (list?.status !== 'ready' || !Array.isArray(list.models) || list.models.length === 0) return null;
  const modelPath = `ai.${choice.section}.model`;
  const ids = list.models.map((m) => m.id);
  const saved = at(baseline, modelPath);
  return Object.freeze({ provider: choice.provider, modelPath, model: ids.includes(saved) ? saved : ids[0], clear: Object.freeze(MODEL_PATHS.filter((p) => p !== modelPath)) });
}

/**
 * What the chooser shows. baseline = the saved settings, now(path) = the value on this page (a staged edit, else the saved value), lists = the model
 * lists read so far (by choice id), pick = { id, status: 'loading' } while a pick waits for its list, keys = Set of saved key names or null (unknown).
 */
export function chooserModel({ baseline, now, lists, pick, keys }) {
  const gemini = { freeTier: now('ai.gemini.freeTier') };
  const saved = choiceOf(baseline?.ai);
  const staged = choiceOf({ provider: now('ai.provider') });
  const shownId = pick?.id ?? staged.id;
  const choices = CHOICES.map((c) => Object.freeze({ id: c.id, provider: c.provider, section: c.section, label: c.label, key: keyState(c, keys), saved: c.id === saved.id, shown: c.id === shownId, paid: isPaid(c.id, gemini) }));
  const shown = CHOICES.find((c) => c.id === shownId);
  const changed = now('ai.provider') !== baseline?.ai?.provider || MODEL_PATHS.some((p) => now(p) !== at(baseline, p));
  return Object.freeze({ choices: Object.freeze(choices), shownId, template: !shown.section, model: shown.section ? modelOf(shown, { now, entry: lists?.[shown.id], pick }) : null, staged: changed });
}

function modelOf(choice, { now, entry, pick }) {
  const current = now(`ai.${choice.section}.model`);
  const empty = { loading: false, failed: false, options: Object.freeze([]), shown: null, missing: false, notChosen: false, current, price: null, source: null, keySet: null, newer: null };
  if (pick?.status === 'loading' || !entry || entry.status === 'loading') return Object.freeze({ ...empty, loading: true });
  if (entry.status !== 'ready') return Object.freeze({ ...empty, failed: true });
  if (entry.models.length === 0) return Object.freeze({ ...empty, source: entry.source, keySet: entry.keySet }); // nothing listed: no option, not even the saved model
  const ids = entry.models.map((m) => m.id);
  const named = typeof current === 'string' && current !== '';
  const missing = named && !ids.includes(current);
  const notChosen = !named; // no saved model: "Not chosen" is shown, never the first listed model as if it were the choice
  const chosen = named ? entry.models.find((m) => m.id === current) : null;
  const options = [...(notChosen ? [{ id: '', missing: false, notChosen: true }] : []), ...(missing ? [{ id: current, missing: true }] : []), ...entry.models.map((m) => ({ id: m.id, missing: false }))];
  // A free model newer than his choice, said only for his key's own list and a key on the free plan. Saying it changes nothing.
  const newest = choice.section === 'gemini' && entry.source === 'live' && now('ai.gemini.freeTier') !== false ? entry.models.find((m) => m.newest) : null;
  const newer = newest && named && newest.id !== current ? newest.id : null;
  return Object.freeze({ ...empty, newer, options: Object.freeze(options.map((o) => Object.freeze(o))), shown: notChosen ? '' : missing ? current : chosen.id, missing, notChosen, price: notChosen || missing ? null : chosen.price, source: entry.source, keySet: entry.keySet });
}

// ---------- the three instant switches ----------
const SWITCH = (path, make) => Object.freeze({ path, make });
/** Each switch saves at once with its own small patch (the older screens' own calls): Suggest edits, Pacing hints, Design tools for image posts. */
export const SWITCHES = Object.freeze({
  suggest: SWITCH('aiEdit.proposals', (on) => ({ aiEdit: { proposals: on } })),
  pacing: SWITCH('aiEdit.pacingHints', (on) => ({ aiEdit: { pacingHints: on } })),
  design: SWITCH('imagePosts.designTools', (on) => ({ imagePosts: { designTools: on } })),
});

/** { on, disabled, needsFree }: on only when exactly true; Suggest edits cannot be turned ON while AI Edit uses the main AI (it can always be turned off). */
export function switchState(id, settings) {
  if (typeof id !== 'string' || !Object.hasOwn(SWITCHES, id)) return null;
  const on = at(settings, SWITCHES[id].path) === true;
  const needsFree = id === 'suggest' && settings?.aiEdit?.ai === 'main';
  return Object.freeze({ on, disabled: needsFree && !on, needsFree });
}

/** The switch behind a saved setting ('aiEdit.proposals' -> 'suggest'), for a link to it; null for anything else. */
export const switchOf = (path) => Object.keys(SWITCHES).find((id) => SWITCHES[id].path === path) ?? null;

/** The patch a switch sends, or null for an unknown switch or a value that is not exactly true or false. */
export const switchPatch = (id, on) => (typeof id === 'string' && Object.hasOwn(SWITCHES, id) && typeof on === 'boolean' ? SWITCHES[id].make(on) : null);

// ---------- the free AIs and the notes ----------
/** The four free AIs: name, key state (null while the keys are unknown), place in the order, the model, the numbers of today. */
export function legRows({ now, legs, keys }) {
  const chain = Array.isArray(now('ai.fallbackChain')) ? now('ai.fallbackChain') : [];
  return Object.freeze(FREE_LEGS.map((leg) => {
    const place = chain.indexOf(leg.id);
    const b = (legs ?? []).find((x) => x.id === leg.id);
    return Object.freeze({
      id: leg.id, name: leg.name, note: leg.note, publicOnly: leg.publicOnly,
      place: place >= 0 ? place + 1 : null,
      model: now(leg.modelPath) ?? '',
      status: keys ? legStatus(leg, (name) => keys.has(name)) : null,
      budget: b ? Object.freeze({ calls: b.calls, callCap: b.callCap, neurons: b.neurons, neuronCap: b.neuronCap, limitReached: b.limitReached }) : null,
    });
  }));
}

/** Which AI writes a script, by the app's own rule (src/ai/llm.js taskPick, availableFallbacks): the AI on this PC when it is the main one; else, while the free AIs
 * are on, the one picked for scripts and then the others in order; else the main AI. From what is SAVED. { kind: 'main' | 'free' | 'local' | 'stuck' | 'none' |
 * 'noKey', id, model, leg, paid, works, instead, spent }. */
export function writerOf({ settings, keys, legs, lists, pause }) {
  const ai = settings?.ai ?? {};
  const main = CHOICES.find((c) => c.id === choiceOf(ai).id);
  const base = { id: main.id, model: main.section ? ai[main.section]?.model ?? '' : '', leg: null, paid: isPaid(main.id, ai.gemini), works: null, instead: null, spent: false };
  const is = (kind, more = {}) => Object.freeze({ ...base, ...more, kind });
  if (main.id === 'local') return is('local');
  const isFree = ai.freeFallbacks !== false;
  const task = ai.taskProviders?.script ?? 'gemini';
  const pick = isFree ? (FREE_LEGS.some((l) => l.id === task) ? task : 'gemini') : null; // a stored "auto" reads as Gemini, as in the app
  const first = pick && !(pick === 'gemini' && main.id === 'gemini') ? pick : null;
  const order = [...new Set([...(pick ? [pick] : []), ...(Array.isArray(ai.fallbackChain) ? ai.fallbackChain : [])])];
  const ready = isFree && keys ? order.map((id) => FREE_LEGS.find((l) => l.id === id)).filter((l) => l && legStatus(l, (n) => keys.has(n)).code === 'saved' && (l.id !== 'gemini' || ai.gemini?.freeTier !== false)) : [];
  const free = (leg) => is('free', { leg: leg.id, paid: false, works: keys ? 'saved' : null, instead: main.id === 'template' ? null : main.id, spent: (legs ?? []).some((l) => l.id === leg.id && l.limitReached) });
  if (first) {
    if (!keys) return free(FREE_LEGS.find((l) => l.id === first));
    return ready.length ? free(ready[0]) : is(main.id === 'template' ? 'none' : 'stuck');
  }
  if (main.id === 'template') return is('none');
  if (mainClosed(ai)) return is('closed'); // the app sends it nothing, and no free AI takes its place
  const key = keyState(main, keys);
  if (key === 'missing') return ready.length ? Object.freeze({ ...free(ready[0]), instead: null }) : is(isFree ? 'stuck' : 'noKey');
  if (pause && pause.model === base.model && ready.length) return Object.freeze({ ...free(ready[0]), instead: null });
  const list = lists?.[main.id];
  return is('main', { works: key !== 'saved' ? null : list?.status === 'ready' && list.source === 'live' ? 'live' : 'saved' });
}

/** Who reads his words when he asks for changes in Edit (src/ai/edit-ai.js, src/content/edit-propose/policy.js): only the free Gemini or the AI on this PC. */
export function changesReader({ ai, freeTier, keys }) {
  if (ai === 'main') return 'main';
  if (ai === 'local') return 'here';
  if (freeTier === false) return 'billed';
  return !keys ? 'unknown' : keys.has('gemini_api_key') ? 'google' : 'noKey';
}

/** The notes at the top: the paused main AI (its name only; the app's own reason text is never shown), the free AIs with no usable key,
 * and `closed` when a saved choice is an AI that no longer exists (GitHub Models), from the SAVED settings `ai`. */
export function notesOf({ aiPause, freeFallbacks, keys, ai }) {
  const pause = aiPause && typeof aiPause.model === 'string' && aiPause.model.trim() !== '' ? Object.freeze({ model: aiPause.model }) : null;
  const warn = keys ? freeKeyWarning({ freeFallbacks, has: (name) => keys.has(name) }) : null;
  const order = orderClosed(ai) ? A.closed.order : null;
  const main = mainClosed(ai) ? A.closed.main : null;
  return Object.freeze({ pause, warn, ...(order || main ? { closed: Object.freeze({ order, main }) } : {}) });
}
