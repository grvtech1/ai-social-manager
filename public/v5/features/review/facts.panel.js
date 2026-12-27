// Fills "Facts you said" (facts.view.js): shows what is known and reads one page for one press. Nothing in the video
// changes. When the report's warning became a pass, the screen is read again (reload) so that its list of checks agrees.
import { FACTS as T } from '../../strings/en.facts.js';
import { checkPage, loadFacts } from './facts.api.js';
import { factsModel } from './facts.model.js';
import { factsFrame, factsHead, factsOffer, factsPageLine, factsRows } from './facts.view.js';

/** box = the hidden place (factsPanel) or null. done: he just checked a page and the screen was drawn again. */
export function mountFacts(box, { id, api, reload, lang = '', done = false, onDone = () => {} }) {
  if (!box) return null;
  const stop = new AbortController();
  let reading = false;
  let held = false; // his approval is being sent: no press, and no redraw under it
  const at = (name) => box.querySelector(`[data-facts-${name}]`);

  function paint(answer, say) {
    const m = factsModel(answer);
    if (!m.rows.length) return;
    if (box.hidden) {
      box.innerHTML = String(factsFrame());
      box.hidden = false;
    }
    at('sum').textContent = m.short;
    if (m.needs || done) box.open = true;
    at('rows').innerHTML = String(factsRows(m, lang));
    at('offer').innerHTML = String(factsOffer(m));
    at('page').innerHTML = String(factsPageLine(m));
    at('say').textContent = say ?? m.summary;
  }

  // The button stays where the focus is (never disabled): a second press while the page is read does nothing.
  function busy(on) {
    reading = on;
    const button = at('go');
    button.textContent = on ? T.reading : T.button;
    button.setAttribute('aria-disabled', String(on));
    box.querySelector('input').readOnly = on;
  }

  async function check(url) {
    if (reading || held) return;
    busy(true);
    at('say').textContent = '';
    try {
      const answer = await checkPage(api, id, url);
      if (stop.signal.aborted) return;
      paint(answer, answer.problem ? T.problem[answer.problem] ?? T.problem.failed : undefined);
      if (!answer.problem) box.querySelector('input').value = '';
      if (answer.changed && !held) {
        onDone();
        await reload();
      }
    } catch {
      if (!stop.signal.aborted) at('say').textContent = T.problem.failed;
    } finally {
      if (!stop.signal.aborted) busy(false);
    }
  }

  box.addEventListener('submit', (ev) => {
    ev.preventDefault();
    check(box.querySelector('input').value.trim());
  }, { signal: stop.signal });
  box.addEventListener('click', (ev) => {
    const offered = ev.target.closest('[data-facts-offered]');
    if (offered) check(offered.dataset.factsOffered);
  }, { signal: stop.signal });

  loadFacts(api, id).then((answer) => {
    if (stop.signal.aborted) return;
    paint(answer);
    if (done && !box.hidden) at('say').focus();
  }, () => {
    if (stop.signal.aborted) return;
    box.innerHTML = String(factsHead());
    at('sum').textContent = T.loadFailed;
    box.hidden = false;
  });

  return {
    onBusy(value) { held = value; box.inert = value; },
    cleanup() { stop.abort(); },
  };
}
