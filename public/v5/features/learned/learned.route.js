// What the app learned (#/learned): wiring. Opening it only reads; each write is one press on a button that says what it does.
import { api } from '../../../v2/core/dom.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { spoken } from './ask.model.js';
import { askView } from './ask.view.js';
import { createBring } from './bring.page.js';
import { ANSWERS } from './folds.model.js';
import { createOutside } from './outside.page.js';
import { keepQuestion, loadCovers, loadDiary, loadJudges, loadQuestions, loadRules, loadSteer, loadTries, loadWhy, seedRules, setTry, turnRuleOff, turnRuleOn, workOutAgain } from './learned.api.js';
import { FOLDS, OPEN, partError, pageView } from './learned.view.js';
import { createPart, press, why as whyText } from './parts.js';
import { diaryView, judgesBody, judgesView, rulesView, steerView } from './rules.view.js';
import { triesView } from './tries.view.js';
import { speakModel, whyModel } from './why.model.js';
import { leadView, speakView, whyView } from './why.view.js';

const SAID_MS = 12_000;

export async function mount(view, route) {
  let gone = false;
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  view.innerHTML = String(pageView());
  view.removeAttribute('aria-busy');
  const said = view.querySelector('[data-said]');
  const heard = view.querySelector('[data-announce]');
  let quiet;
  const page = {
    slot: (name) => view.querySelector(`[data-part="${name}"]`),
    live: () => !gone,
    answer: (name, text) => { view.querySelector(`[data-answer="${name}"]`).textContent = text; },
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
  const numbersView = (name, render, answer) => createPart(page, name, { load: async () => models(await (numbers ??= whyData())), view: render, answer });
  // One row of prints: as many as the window holds; the lead is drawn again when the window changes.
  const narrow = window.matchMedia('(max-width: 640px)');
  const wide = window.matchMedia('(min-width: 900px)');
  const inARow = () => { if (narrow.matches) return 2; return wide.matches ? 5 : 3; };
  const lead = numbersView('lead', (m) => leadView(m, inARow()));
  for (const width of [narrow, wide]) width.addEventListener('change', () => lead.draw(), { signal: stop.signal });
  const where = numbersView('why', whyView, ANSWERS.why);
  const speak = numbersView('speak', (m) => speakView(m.speak), ANSWERS.speak);
  const tries = createPart(page, 'tries', { load: () => loadTries(api), view: triesView, answer: ANSWERS.tries });
  const rules = createPart(page, 'rules', { load: () => loadRules(api), view: rulesView });
  const diary = createPart(page, 'diary', { load: () => loadDiary(api), view: diaryView, answer: ANSWERS.diary });
  const steer = createPart(page, 'steer', { load: () => loadSteer(api), view: steerView, answer: ANSWERS.steer });
  let asked = route?.rest?.[0] === 'ask' ? route.rest[1] ?? null : null; // the question he pressed, or the one the address names
  const ask = createPart(page, 'ask', { load: () => loadQuestions(api), view: (questions) => askView(questions, asked) });
  const parts = { lead, why: where, speak, tries, rules, diary, steer, ask };
  page.slot('judges').innerHTML = String(judgesView());
  // The kept questions are counted by their read, so the list of what is being tried is read after it.
  const readAsked = async () => { await ask.read(); await tries.read(); };
  const readNumbers = () => { numbers = undefined; return Promise.all([lead.read(), where.read(), speak.read()]); };
  const outside = createOutside(page, api, { signal: stop.signal });
  parts.outside = outside;
  // Numbers brought in change the answer, where people leave, who speaks, the experiments and the rules they suggest.
  const bring = createBring(page, api, { signal: stop.signal, after: async () => { await Promise.all([readNumbers(), readAsked()]); await rules.read(); } });

  // A rule turned on or off may change a setting, the diary stays: only the rules are read again.
  const rule = (button, send, done) => press(page, button, () => send(api, button.dataset.id, button.dataset.rev).catch(async (err) => {
    if (err.status === 409) await rules.read(); // the suggestion changed since this screen read it: show it as it is now
    throw err;
  }), { done, after: rules.read });
  const actions = {
    ...outside.actions,
    ...bring.actions,
    'rule-on': (button) => rule(button, turnRuleOn, L.rules.turnedOn),
    'rule-off': (button) => rule(button, turnRuleOff, L.rules.turnedOff),
    'rule-drop': (button) => rule(button, turnRuleOff, L.rules.dropped),
    'rule-seed': (button) => rule(button, seedRules, ''),
    'steer-again': (button) => press(page, button, () => workOutAgain(api), { done: L.steer.done, after: () => Promise.all([steer.read(), diary.read()]) }),
    ask: (button) => {
      asked = button.dataset.id;
      ask.draw();
      const question = ask.data().find((q) => q.key === asked);
      if (question) heard.textContent = spoken(question);
    },
    'ask-keep': (button) => press(page, button, () => keepQuestion(api, button.dataset.id), { done: L.ask.kept, after: readAsked }),
    'ask-stop': (button) => press(page, button, () => setTry(api, button.dataset.id, 'stopped'), { done: L.ask.stopped, after: readAsked }),
    retry: async (button) => {
      const slot = button.closest('[data-part]');
      const { id } = button.dataset;
      await (['lead', 'why', 'speak'].includes(id) ? readNumbers() : id === 'judges' ? readJudges() : parts[id]?.read());
      if (!gone && (!document.activeElement || document.activeElement === document.body)) slot.focus({ preventScroll: true });
    },
    'go-bring': () => show('bring'),
    'try-stop': (button) => press(page, button, () => setTry(api, button.dataset.id, 'stopped'), { done: L.tries.stopDone, after: readAsked }),
    'try-start': (button) => press(page, button, () => setTry(api, button.dataset.id, 'running'), { done: L.tries.startDone, after: readAsked }),
  };
  /** Opens the line of a part (the three open parts have none), brings it into sight and puts the focus there. */
  function show(name) {
    const fold = view.querySelector(`[data-line="${name}"]`);
    if (fold) fold.open = true;
    (fold ?? page.slot(name)).scrollIntoView({ block: 'start' });
    page.slot(name).focus({ preventScroll: true });
  }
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
  view.addEventListener('toggle', (ev) => { if (ev.target.dataset?.line === 'judges' && ev.target.open && !judged) readJudges(); }, { capture: true, signal: stop.signal });
  // A picture whose file is gone leaves the plain paper of the print.
  view.addEventListener('error', (ev) => { if (ev.target.tagName === 'IMG') ev.target.remove(); }, { capture: true, signal: stop.signal });

  // An address with a part's name (#/learned/outside) opens that part.
  const wanted = [...OPEN, ...FOLDS].find((name) => name === route?.rest?.[0]);
  const first = Promise.all([readNumbers(), readAsked()]);
  // The rules are read after the experiments: reading those is what suggests a rule from them.
  const second = first.then(() => (gone ? null : Promise.all([rules.read(), diary.read(), steer.read()])));
  const others = outside.read();
  if (wanted) Promise.all([second, others]).then(() => { if (!gone) show(wanted); });
  // Pictures come last and never hold the numbers back.
  loadCovers(api).then(async (map) => {
    await first;
    if (gone || !map.size || !numbers) return;
    covers = map;
    await Promise.all([lead.read(), where.read()]);
  });
  return () => { gone = true; stop.abort(); clearTimeout(quiet); };
}
