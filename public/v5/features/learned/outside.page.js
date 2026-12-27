// What the app learned: the wiring of the posts made outside the app. Each write is one press on a button that says what it does;
// stopping a post asks once, because its numbers go with it.
import { focusInPlace } from '../../core/focus-in-place.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';
import { ANSWERS } from './folds.model.js';
import { addProblem, outsideModel, typedValues } from './outside.model.js';
import { outsideView } from './outside.view.js';
import { createPart, press } from './parts.js';

const T = L.outside;
const enc = encodeURIComponent;
const today = () => new Date().toLocaleDateString('en-CA'); // yyyy-mm-dd, local

const formKey = (form) => `${form.dataset.form}:${form.dataset.id ?? ''}`;
const foldKey = (fold) => ('add' in fold.dataset ? 'add' : fold.closest('[data-link]')?.dataset.link);
const changed = (box) => (box.tagName === 'SELECT' ? [...box.options].some((o) => o.selected !== o.defaultSelected) : box.value !== box.defaultValue);

/** What he has typed and opened, to put back after the section is drawn again. `saved` is the form that was just sent. */
function held(slot, saved) {
  const typed = [...slot.querySelectorAll('form[data-form]')].filter((form) => formKey(form) !== saved)
    .flatMap((form) => [...form.elements].filter((box) => box.name && changed(box)).map((box) => [formKey(form), box.name, box.value]));
  const open = [...slot.querySelectorAll('details[open]')].map(foldKey);
  return () => {
    for (const fold of slot.querySelectorAll('details')) if (open.includes(foldKey(fold))) fold.open = true;
    for (const form of slot.querySelectorAll('form[data-form]')) {
      for (const [key, name, value] of typed) if (key === formKey(form)) form.elements[name].value = value;
    }
  };
}

async function load(api) {
  const links = await api('GET', '/api/tracked-links');
  // The file list and what is connected are extras: without them the posts still show.
  const [mine, sources] = await Promise.all([
    api('GET', '/api/my-videos').catch(() => null),
    api('GET', '/api/tracked-links/sources').catch(() => null),
  ]);
  return outsideModel({ links, myVideos: mine?.videos, sources });
}

export function createOutside(page, api, { signal }) {
  const slot = page.slot('outside');
  const part = createPart(page, 'outside', { load: () => load(api), view: (m) => outsideView(m, today()), answer: ANSWERS.outside });
  const entryOf = (button) => button.closest('[data-link]');
  const submitter = (form) => form.querySelector('button[type="submit"]');
  const again = (saved) => async () => { const restore = held(slot, saved); await part.read(); restore(); };

  const forms = {
    follow(form) {
      const values = Object.fromEntries(new FormData(form));
      const problem = addProblem(values);
      form.querySelector('[data-problem]').textContent = problem;
      if (problem) { form.querySelector(values.url.trim() ? '[name="day"]' : '[name="url"]').focus(); return; }
      // Midday of his day: the same day wherever the clock is.
      const body = { platform: values.platform, url: values.url.trim(), title: values.title.trim(), publishedAt: new Date(`${values.day}T12:00:00`).toISOString() };
      press(page, submitter(form), () => api('POST', '/api/tracked-links', body), { done: T.added, after: again(formKey(form)) });
    },
    numbers(form) {
      // A box that holds something the browser cannot read ('12,000') reads as empty: it must not be left out in silence.
      const bad = [...form.elements].find((box) => box.validity?.badInput);
      if (bad) { page.say(fill(T.badNumber, { label: bad.closest('label').textContent.trim() })); bad.focus(); return; }
      const values = typedValues([...new FormData(form)]);
      if (!Object.keys(values).length) { page.say(T.nothingTyped); return; }
      press(page, submitter(form), () => api('POST', `/api/tracked-links/${enc(form.dataset.id)}/numbers`, { values }), { done: (r) => (r.saved === 1 ? T.savedOne : fill(T.saved, { n: r.saved })), after: again(formKey(form)) });
    },
    video(form) {
      const file = form.querySelector('select').value;
      press(page, submitter(form), () => api('PUT', `/api/tracked-links/${enc(form.dataset.id)}/video`, { file }), { done: T.videoSaved, after: again(formKey(form)) });
    },
  };
  slot.addEventListener('submit', (ev) => {
    ev.preventDefault();
    forms[ev.target.dataset.form]?.(ev.target);
  }, { signal });

  return {
    read: part.read,
    actions: {
      fetch: (button) => press(page, button, () => api('POST', '/api/tracked-links/refresh'), { done: T.fetched }),
      'stop-ask': (button) => {
        const box = entryOf(button).querySelector('.learn-confirm');
        box.hidden = false;
        focusInPlace(box.querySelector('[data-act="stop-no"]'));
      },
      'stop-no': (button) => {
        const entry = entryOf(button);
        entry.querySelector('.learn-confirm').hidden = true;
        entry.querySelector('[data-act="stop-ask"]').focus({ preventScroll: true });
      },
      'stop-yes': (button) => press(page, button, () => api('DELETE', `/api/tracked-links/${enc(button.dataset.id)}`), { done: T.stopped, after: again() }),
    },
  };
}
