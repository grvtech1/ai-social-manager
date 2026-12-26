// What the app learned (#/learned): wiring. Opening it only reads; each write is one press on a button that says what it does.
import { api } from '../../../v2/core/dom.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { createBring } from './bring.page.js';
import { createOutside } from './outside.page.js';
import { loadCovers, loadDiary, loadJudges, loadRules, loadSteer, loadTries, loadWhy, seedRules, setTry, turnRuleOff, turnRuleOn, workOutAgain } from './learned.api.js';
import { partError, pageView } from './learned.view.js';
import { createPart, press, why as whyText } from './parts.js';
import { diaryView, judgesBody, judgesView, rulesView, steerView } from './rules.view.js';
import { triesView } from './tries.view.js';
import { speakModel, whyModel } from './why.model.js';
import { leadView, speakView, whyView } from './why.view.js';

const SAID_MS = 12_000;

export async function mount(view) {
  let gone = false;
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  view.innerHTML = String(pageView());
  view.removeAttribute('aria-busy');
  const said = view.querySelector('[data-said]');
  let quiet;
  const page = {
    slot: (name) => view.querySelector(`[data-part="${name}"]`),
    live: () => !gone,
    say: (text) => {
      clearTimeout(quiet);
      said.textContent = text;
      if (text) quiet = setTimeout(() => { said.textContent = ''; }, SAID_MS);
    },
  };

  let covers = null;
  // One read of the numbers feeds three parts: the answer, where people leave, who speaks.
  const whyData = () => loadWhy(api);
  const models = (why) => ({ ...whyModel(why, { now: Date.now(), covers }), speak: speakModel(why, { now: Date.now() }) });
  let numbers;
  const numbersView = (name, render) => createPart(page, name, { load: async () => models(await (numbers ??= whyData())), view: render });
  const lead = numbersView('lead', leadView);
  const where = numbersView('why', whyView);
  const speak = numbersView('speak', (m) => speakView(m.speak));
  const tries = createPart(page, 'tries', { load: () => loadTries(api), view: triesView });
  const rules = createPart(page, 'rules', { load: () => loadRules(api), view: rulesView });
  const diary = createPart(page, 'diary', { load: () => loadDiary(api), view: diaryView });
  const steer = createPart(page, 'steer', { load: () => loadSteer(api), view: steerView });
  const parts = { lead, why: where, speak, tries, rules, diary, steer };
  page.slot('judges').innerHTML = String(judgesView());
  const readNumbers = () => { numbers = undefined; return Promise.all([lead.read(), where.read(), speak.read()]); };
  const outside = createOutside(page, api, { signal: stop.signal });
  parts.outside = outside;
  // Numbers brought in change the answer, where people leave, who speaks, the experiments and the rules they suggest.
  const bring = createBring(page, api, { signal: stop.signal, after: async () => { await Promise.all([readNumbers(), tries.read()]); await rules.read(); } });

  // A rule turned on or off may change a setting, the diary stays: only the rules are read again.
  const rule = (button, send, done) => press(page, button, () => send(api, button.dataset.id), { done, after: rules.read });
  const actions = {
    ...outside.actions,
    ...bring.actions,
    'rule-on': (button) => rule(button, turnRuleOn, L.rules.turnedOn),
    'rule-off': (button) => rule(button, turnRuleOff, L.rules.turnedOff),
    'rule-drop': (button) => rule(button, turnRuleOff, L.rules.dropped),
    'rule-seed': (button) => rule(button, seedRules, ''),
    'steer-again': (button) => press(page, button, () => workOutAgain(api), { done: L.steer.done, after: () => Promise.all([steer.read(), diary.read()]) }),
    retry: async (button) => {
      const slot = button.closest('[data-part]');
      const { id } = button.dataset;
      await (['lead', 'why', 'speak'].includes(id) ? readNumbers() : id === 'judges' ? readJudges() : parts[id]?.read());
      if (!gone && (!document.activeElement || document.activeElement === document.body)) slot.focus({ preventScroll: true });
    },
    'go-bring': () => { const slot = page.slot('bring'); slot?.scrollIntoView({ block: 'start' }); slot?.focus({ preventScroll: true }); },
    'try-stop': (button) => press(page, button, () => setTry(api, button.dataset.id, 'stopped'), { done: L.tries.stopDone, after: tries.read }),
    'try-start': (button) => press(page, button, () => setTry(api, button.dataset.id, 'running'), { done: L.tries.startDone, after: tries.read }),
  };
  view.addEventListener('click', (ev) => {
    const button = ev.target.closest('[data-act]');
    if (button && view.contains(button)) actions[button.dataset.act]?.(button);
  }, { signal: stop.signal });
  // "How you judge" reads when it is first opened.
  let judged = false;
  async function readJudges() {
    const body = view.querySelector('[data-judges-body]');
    judged = true;
    try {
      const model = await loadJudges(api);
      if (!gone) body.innerHTML = String(judgesBody(model));
    } catch (err) {
      judged = false; // the next opening tries again
      if (!gone) body.innerHTML = String(partError(whyText(err), 'judges'));
    }
  }
  view.addEventListener('toggle', (ev) => { if (ev.target.matches?.('[data-judges]') && ev.target.open && !judged) readJudges(); }, { capture: true, signal: stop.signal });
  // A picture whose file is gone leaves the plain paper of the print.
  view.addEventListener('error', (ev) => { if (ev.target.tagName === 'IMG') ev.target.remove(); }, { capture: true, signal: stop.signal });

  const first = Promise.all([readNumbers(), tries.read()]);
  // The rules are read after the experiments: reading those is what suggests a rule from them.
  first.then(() => { if (!gone) { rules.read(); diary.read(); steer.read(); } });
  outside.read();
  // Pictures come last and never hold the numbers back.
  loadCovers(api).then(async (map) => {
    await first;
    if (gone || !map.size || !numbers) return;
    covers = map;
    await Promise.all([lead.read(), where.read()]);
  });
  return () => { gone = true; stop.abort(); clearTimeout(quiet); };
}
