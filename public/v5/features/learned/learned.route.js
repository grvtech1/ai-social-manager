// What the app learned (#/learned): wiring. Opening it only reads; each write is one press on a button that says what it does.
import { api } from '../../../v2/core/dom.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { loadCovers, loadTries, loadWhy, setTry } from './learned.api.js';
import { pageView } from './learned.view.js';
import { createPart, press } from './parts.js';
import { triesView } from './tries.view.js';
import { speakModel, whyModel } from './why.model.js';
import { leadView, speakView, whyView } from './why.view.js';

export async function mount(view) {
  let gone = false;
  const stop = new AbortController(); // the listeners go with the page: the router reuses this element for the next one
  view.innerHTML = String(pageView());
  view.removeAttribute('aria-busy');
  const said = view.querySelector('[data-said]');
  const page = {
    slot: (name) => view.querySelector(`[data-part="${name}"]`),
    live: () => !gone,
    say: (text) => { said.textContent = text; },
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
  const parts = { lead, why: where, speak, tries };
  const readNumbers = () => { numbers = undefined; return Promise.all([lead.read(), where.read(), speak.read()]); };

  const actions = {
    retry: (button) => (['lead', 'why', 'speak'].includes(button.dataset.id) ? readNumbers() : parts[button.dataset.id]?.read()),
    'go-bring': () => { const slot = page.slot('bring'); slot?.scrollIntoView({ block: 'start' }); slot?.focus({ preventScroll: true }); },
    'try-stop': (button) => press(page, button, () => setTry(api, button.dataset.id, 'stopped'), { done: L.tries.stopDone, after: tries.read }),
    'try-start': (button) => press(page, button, () => setTry(api, button.dataset.id, 'running'), { done: L.tries.startDone, after: tries.read }),
  };
  view.addEventListener('click', (ev) => {
    const button = ev.target.closest('[data-act]');
    if (button && view.contains(button)) actions[button.dataset.act]?.(button);
  }, { signal: stop.signal });
  // A picture whose file is gone leaves the plain paper of the print.
  view.addEventListener('error', (ev) => { if (ev.target.tagName === 'IMG') ev.target.remove(); }, { capture: true, signal: stop.signal });

  const first = Promise.all([readNumbers(), tries.read()]);
  // Pictures come last and never hold the numbers back.
  loadCovers(api).then(async (map) => {
    await first;
    if (gone || !map.size || !numbers) return;
    covers = map;
    await Promise.all([lead.read(), where.read()]);
  });
  return () => { gone = true; stop.abort(); };
}
