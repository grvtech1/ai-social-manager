// UI3 step 4: who holds whom on the Review screen. Each argument is a () => handle | null (the handle of a mounted panel: blocked(), onBusy(on)).
// first = what the Approve slot gets; change = what the "Change something" panel gets. While a request is on its way the other boxes
// are inert, and a press on one of them says why in a sentence; that sentence leaves the Approve box when the request has ended.
import { decide as D } from '../../strings/en.decide.js';
import { REMAKE } from '../../strings/en.remake.js';

export function createHolds({ host, remake, sources, change, facts = () => null, waits = () => null }) {
  const others = () => sources()?.blocked() || remake()?.blocked() || waits()?.blocked() || '';
  return Object.freeze({
    first: Object.freeze({
      blocked: () => change()?.blocked() || others(),
      onBusy: (on) => { remake()?.onBusy(on); sources()?.onBusy(on); change()?.onBusy(on); facts()?.onBusy(on); waits()?.onBusy(on); },
    }),
    change: Object.freeze({
      blocked: others,
      onBusy: (on) => {
        remake()?.onBusy(on);
        sources()?.onBusy(on);
        facts()?.onBusy(on);
        waits()?.onBusy(on);
        if (!on) host.unsay(D.busyElsewhere);
      },
    }),
    // "Make it again" with his change from Edit: the same rules, the other way round.
    waits: Object.freeze({
      blocked: () => change()?.blocked() || sources()?.blocked() || remake()?.blocked() || '',
      onBusy: (on) => { remake()?.onBusy(on); sources()?.onBusy(on); change()?.onBusy(on); facts()?.onBusy(on); if (!on) host.unsay(REMAKE.blocked); },
    }),
  });
}
