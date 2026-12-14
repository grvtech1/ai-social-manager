// W0.5: what the Post to Facebook card says, from the status the server returned. No DOM, no network.
import { FB_SWITCH as T } from '../../strings/en.fb-switch.js';

const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const SHOWN_ROWS = 5;

/** "2026-12-03T10:00:00.000Z" -> "3 Dec 2026, 10:00 UTC" (a time that cannot be read is shown as it is). */
export function whenText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `${day}, ${d.toISOString().slice(11, 16)} UTC`;
}

/** null when the status could not be read (the card then says so instead of guessing). */
export function switchModel(status) {
  if (!status || typeof status.on !== 'boolean') return null;
  const skipped = status.skipped ?? { count: 0, posts: [] };
  return Object.freeze({
    on: status.on,
    heading: fill(T.state, { state: status.on ? T.on : T.off }),
    tone: status.on ? 'ok' : 'off',
    toggleLabel: status.on ? T.turnOff : T.turnOn,
    note: status.on ? T.noteOn : T.noteOff,
    skippedLine: skipped.count === 1 ? T.skippedOne : skipped.count > 1 ? fill(T.skippedMany, { n: skipped.count }) : '',
    skippedRows: Object.freeze((skipped.posts ?? []).slice(0, SHOWN_ROWS).map((p) => fill(T.skippedRow, { when: whenText(p.scheduledAt) }))),
  });
}
