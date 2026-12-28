// "Suggest places" in the panel: asks the server once per opening, works the places out from the draft (again after every
// change), and does what a slip's buttons say. Nothing is added by itself. Browser only.
//   createSuggest({ api, state(), input(), stored(), send(command, after), redraw(say) })
//     -> { open(), view(engine, noLive), tried(engine), press(dataset, engine), stopSeeing() }
import { FX } from '../../strings/en.effects.js';
import { addCommand } from './fx.model.js';
import { candidateOf } from './fx.library.model.js';
import { suggestPlaces } from './fx.suggest.model.js';
import { suggestView } from './fx.suggest.view.js';

const enc = encodeURIComponent;

export function createSuggest({ api, state, input, stored, send, redraw }) {
  let info = null; // { popups, dismissed } from the server
  let failed = false;
  let asked = 0;
  let seeing = null; // the key of the slip that is playing
  let adding = false;
  let memo = { from: [], list: [] };
  const base = () => `/api/content/${enc(state().s.id)}/editor/effects`;

  function open() {
    info = null;
    failed = false;
    seeing = null;
    const turn = (asked += 1);
    api('GET', `${base()}/suggest`)
      .then((answer) => { if (turn === asked) { info = answer; redraw(); } })
      .catch(() => { if (turn === asked) { failed = true; redraw(); } });
  }

  /** The places for the draft as it is now, or null until the server has answered. */
  function places(engine) {
    if (!info || !engine) return null;
    const read = input();
    const effects = stored();
    const from = [engine, info, read.doc, read.clock, read.pkg, Object.keys(read.pageData).length, JSON.stringify(effects)];
    if (from.some((x, i) => x !== memo.from[i])) memo = { from, list: suggestPlaces(engine, { ...read, popups: info.popups }, effects, { dismissed: new Set(info.dismissed) }) };
    return memo.list;
  }

  const slipOf = (engine, effect) => places(engine)?.find((s) => s.effect === effect) ?? null;

  function leaveOut({ key }) {
    api('POST', `${base()}/dismiss`, { key })
      .then(() => { info = { ...info, dismissed: [...info.dismissed, key] }; redraw(FX.leftOutKept); })
      .catch(() => redraw(FX.noThanksFailed));
  }

  function add({ effect, target, params }) {
    if (adding) return;
    adding = true;
    seeing = null;
    Promise.resolve(send(addCommand(state().doc, effect, target, params), () => redraw(FX.added))).finally(() => { adding = false; });
  }

  return Object.freeze({
    open,
    view: (engine, noLive) => suggestView({ list: places(engine), have: state().doc.effects.length, seeing, noLive, failed }),
    /** The effect of the slip he is looking at, to be played on top of the draft (nothing saved), or null. */
    tried(engine) {
      const s = seeing && places(engine)?.find((x) => x.key === seeing);
      return s ? candidateOf(engine, state().doc, s.effect, s.target, s.params) : null;
    },
    /** A press on a slip: true when what plays has to change. */
    press({ fxSlip, of }, engine) {
      const s = slipOf(engine, of);
      if (!s) return false;
      if (fxSlip === 'add') add(s);
      else if (fxSlip === 'no') { if (seeing === s.key) seeing = null; leaveOut(s); }
      else seeing = seeing === s.key ? null : s.key;
      return true;
    },
    stopSeeing: () => { seeing = null; },
  });
}
