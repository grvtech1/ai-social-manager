// W0.5 "Post to Facebook" switch. One settings row (key `facebook_switch`) holds the history of off periods:
//   { periods: [{ from: ISO, to: ISO | null }] }   (to = null while Facebook is still off)
// No row means ON, exactly as before the switch existed; deleting the row returns to that. Flipping the switch writes
// only this row (and an audit line): approvals, posts, schedule jobs and renders are never touched. Whether a slot was
// skipped is derived from these periods and the slot's time, so no state is written into post rows.
import { invalid } from '../core/errors.js';
import { nowIso, parseJson } from '../core/util.js';

export const FB_SWITCH_KEY = 'facebook_switch';
const MAX_PERIODS = 100;

let warnedUnreadable = false;

/** { periods, unreadable }: a missing row is on with no history; a row that cannot be read also counts as on (warned once, shown on the card). */
function readState(db) {
  const row = db.get('SELECT value_json FROM settings WHERE key = ?', FB_SWITCH_KEY);
  if (!row) return { periods: [], unreadable: false };
  const periods = parseJson(row.value_json, null)?.periods;
  if (!Array.isArray(periods)) {
    if (!warnedUnreadable) {
      warnedUnreadable = true;
      process.stderr.write('WARN  The Facebook switch setting could not be read; it counts as On\n');
    }
    return { periods: [], unreadable: true };
  }
  return { periods: periods.filter((p) => p && typeof p.from === 'string'), unreadable: false };
}
const readPeriods = (db) => readState(db).periods;

const openPeriod = (periods) => periods.find((p) => !p.to) ?? null;

function writePeriods(db, periods) {
  const kept = periods.slice(-MAX_PERIODS);
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    FB_SWITCH_KEY, JSON.stringify({ periods: kept }), nowIso());
}

/** True unless a period is still open. A missing or unreadable row is on. */
export const isFacebookOn = (db) => !openPeriod(readPeriods(db));

/** Was Facebook off at this moment (an ISO time)? A period includes its start and excludes the moment it ended. */
export function facebookWasOffAt(db, at) {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return false;
  return readPeriods(db).some((p) => Date.parse(p.from) <= t && (!p.to || t < Date.parse(p.to)));
}

/** Was Facebook off at any moment from `from` to `to` (ISO times)? Used so a catch-up offer never brings back a slot the switch held. */
export function facebookOffBetween(db, from, to) {
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return readPeriods(db).some((p) => Date.parse(p.from) <= b && (!p.to || Date.parse(p.to) > a));
}

export function switchStatus(db) {
  const { periods, unreadable } = readState(db);
  const open = openPeriod(periods);
  return { on: !open, offSince: open?.from ?? null, unreadable };
}

/** Turn it on or off (a repeat of the current value changes nothing). `now` is a time in ms, for tests. */
export function setFacebookSwitch(db, on, { now = Date.now(), actor = 'owner' } = {}) {
  if (typeof on !== 'boolean') throw invalid('Post to Facebook must be On or Off');
  const periods = readPeriods(db);
  const open = openPeriod(periods);
  if (on === !open) return switchStatus(db);
  const at = new Date(now).toISOString();
  writePeriods(db, on ? periods.map((p) => (p === open ? { ...p, to: at } : p)) : [...periods, { from: at, to: null }]);
  db.audit(actor, on ? 'facebook.switch_on' : 'facebook.switch_off', null, { at });
  return switchStatus(db);
}

export const SKIPPED_LABEL = 'Skipped while Facebook was off';
const SKIP_MESSAGE = 'Skipped while Facebook was off. Nothing was sent to Facebook.';
const SKIP_HINT = 'Nothing was deleted. Turn "Post to Facebook" on in Settings > Accounts, then schedule it again for a later time.';

/**
 * Should this post's turn be skipped? Only a Facebook post that has not started: it is skipped while the switch is off, and
 * also when its slot fell in a time the switch was off (a job that first runs after the switch is back on must not post a stale slot).
 * Returns { message, hint } or null.
 */
export function facebookSkip(db, post) {
  if (post?.platform !== 'facebook' || !['scheduled', 'pending'].includes(post.state)) return null;
  const off = !isFacebookOn(db) || (post.scheduled_at && facebookWasOffAt(db, post.scheduled_at));
  return off ? { message: SKIP_MESSAGE, hint: SKIP_HINT } : null;
}

/** The last moment before a Facebook upload (the post is already claimed): is the switch off now? Returns { message, hint } or null. */
export const facebookOffNow = (db, post) => (post?.platform === 'facebook' && !isFacebookOn(db) ? { message: SKIP_MESSAGE, hint: SKIP_HINT } : null);
