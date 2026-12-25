// UI3 step 11: what a press on the plan page does. One thing at a time: while a request is on its way every other press is
// ignored, and after any answer, a refusal or a lost one too, the plan is read again. Nothing is ever sent again by itself.
// No DOM here: the route gives the calls, the reading, the screen state and the focus.
import { PLAN } from '../../strings/en.plan.js';
import { lostReply } from '../../core/write-guard.js';

const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

export function createPlanActions({ id, calls, load, setUi, focus, get, gone }) {
  const busy = () => get().ui.busy;

  /** One write: send it, read the plan again, then say how it went. `said(error, answer, read)` makes the line. */
  async function write(send, said) {
    if (busy()) return null;
    setUi({ busy: true, said: null });
    let answer = null;
    let error = null;
    try {
      answer = await send();
    } catch (err) {
      error = err;
    }
    if (gone()) return null;
    const read = await load({ quiet: true });
    if (gone()) return null;
    setUi({ busy: false, ask: null, said: said(error, answer, read) });
    return { answer, error, read };
  }

  const told = (error, read) => {
    if (error) return { tone: 'attention', text: lostReply(error) ? PLAN.lost : why(error) };
    return read ? null : { tone: 'attention', text: PLAN.noRefresh };
  };

  function click(ev) {
    const act = ev.target.closest('[data-plan]')?.dataset.plan;
    if (act === 'make') {
      if (get().model?.button.on) write(() => calls.make(id), (error, _a, read) => told(error, read));
    } else if (act === 'looked') {
      const assetId = ev.target.closest('[data-asset]')?.dataset.asset;
      if (assetId) write(() => calls.looked(assetId), (error, _a, read) => told(error, read)).then((r) => { if (r) focus('main'); });
    }
  }

  return Object.freeze({ click, cancel: () => {}, views: () => ({}) });
}
