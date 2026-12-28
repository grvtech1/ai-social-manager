// The one question before "Next: Check" (pure). The press makes the finished video, and with auto publishing on the app can
// approve and post that one by itself: he hears it first, as before "Make the video again" on Check.
import { STRINGS } from '../../strings/en.js';
import { REMAKE } from '../../strings/en.remake.js';
import { warnings } from '../review/remake.model.js';
import { applyStep } from './edit.data.js';

const E = STRINGS.edit;
const NOT_THERE = ['notMade', 'failed', 'busy']; // GET content/:id `making`: this version has no finished video and nobody makes one (busy: only a quick copy may follow)

/** { asks: [sentence], yes }: nothing to ask = []. detail and settings as they are now; settings null = they could not be read. */
export function nextAsk({ dirty, approved, scheduled, detail, settings }) {
  const needsOk = applyStep({ dirty, approved, scheduled, confirmed: false }) === 'warn';
  const makes = dirty || NOT_THERE.includes(detail?.making?.state);
  const { auto } = warnings(detail ?? {}, settings, 'render');
  return {
    asks: [needsOk && (scheduled ? E.warnScheduled : E.warn), makes && auto && REMAKE[auto]].filter(Boolean),
    yes: dirty ? E.confirm : E.confirmMake,
  };
}
