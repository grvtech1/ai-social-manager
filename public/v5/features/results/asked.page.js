// Results, "What people asked": the presses. "Make a video of this" is the call Comments uses (the question becomes a video
// idea; nothing is written and nothing starts). One press is one request.
import { placeNames } from '../../core/place-names.js';
import { fmt } from '../../strings/en.js';
import { ASKED } from '../../strings/en.results-draw.js';
import { createCommentsApi } from '../comments/comments.api.js';
import { askedModel, endOf } from './asked.model.js';
import { actView } from './asked.view.js';

const sentence = err => `${placeNames(String(err?.message ?? err)).replace(/[.!?]+$/, '')}.`;

/** `list` is the answer's audienceQuestions. Returns { click(target) }. */
export function createAsked({ view, list, api, live }) {
  const questions = askedModel(list) ?? [];
  const comments = createCommentsApi(api);
  const busy = new Set();
  const done = new Set();

  function show(question, state, say) {
    const place = [...view.querySelectorAll('[data-ra-act]')].find(el => el.dataset.raAct === question.id);
    if (!place) return;
    const had = place.contains(place.ownerDocument.activeElement);
    place.innerHTML = String(actView(question, state));
    // The focus stays with the question: on its button, or on the link that replaced it.
    if (had) place.querySelector('button, a')?.focus();
    const said = view.querySelector('#ra-said');
    if (said) said.textContent = say;
  }

  async function make(id) {
    const question = questions.find(q => q.id === id);
    if (!question || busy.has(id) || done.has(id)) return;
    busy.add(id);
    show(question, 'saving', ASKED.saving);
    try {
      await comments.topic(id);
      done.add(id);
      if (live()) show(question, 'saved', ASKED.saved);
    } catch (err) {
      if (!live()) return;
      if (endOf(err) === 'unknown') show(question, 'unknown', ASKED.unknown);
      else { const why = sentence(err); show(question, { failed: why }, fmt(ASKED.failed, { why })); }
    } finally {
      busy.delete(id);
    }
  }

  function showRest(button) {
    const hidden = [...view.querySelectorAll('.ra-item[hidden]')];
    for (const item of hidden) item.hidden = false;
    button.remove();
    hidden[0]?.querySelector('button, a')?.focus();
  }

  return {
    click(target) {
      const press = target.closest('[data-ra-make]');
      const more = target.closest('[data-ra-more]');
      if (press) make(press.dataset.raMake);
      else if (more) showRest(more);
      else return false;
      return true;
    },
  };
}
