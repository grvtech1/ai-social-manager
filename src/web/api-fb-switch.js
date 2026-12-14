// W0.5 "Post to Facebook" switch.
//   GET  /api/settings/facebook-switch              { on, offSince, unreadable, skipped: { count, posts }, willNotGoOut: { count, posts } }
//   GET  /api/settings/facebook-switch/preflight    what will not go out if it is turned off (counts + one sentence)
//   POST /api/settings/facebook-switch              { on: boolean, confirmed?: true } - turning off needs confirmed: true
//   GET  /api/settings/facebook-switch/eligibility  median views of the last 10 Facebook posts, from stored numbers (never flips it)
// The flip is laptop only (a write under /api/settings: src/web/phone.js). It changes the one settings row, nothing else.
import { conflict, invalid } from '../core/errors.js';
import { isFacebookOn, setFacebookSwitch, switchStatus } from '../publishing/facebook-switch.js';
import { facebookEligibility, facebookPreflight, listSkipped, listWillNotGoOut } from '../publishing/facebook-switch-report.js';
import { ok, readJson } from './http.js';

const BASE = '/api/settings/facebook-switch';

const zoneOf = (ctx) => ctx.getSettings?.()?.publishing?.timezone;

export const facebookSwitchView = (db, timezone) => ({ ...switchStatus(db), skipped: listSkipped(db, { timezone }), willNotGoOut: listWillNotGoOut(db, { timezone }) });

export function registerFacebookSwitch(router, ctx) {
  const { db } = ctx;
  router.get(BASE, (_req, res) => ok(res, facebookSwitchView(db, zoneOf(ctx))));
  router.get(`${BASE}/preflight`, (_req, res) => ok(res, facebookPreflight(db, { timezone: zoneOf(ctx) })));
  router.get(`${BASE}/eligibility`, (_req, res) => ok(res, facebookEligibility(db)));
  router.post(BASE, async (req, res) => {
    const body = await readJson(req);
    if (typeof body?.on !== 'boolean') throw invalid('Post to Facebook must be On or Off');
    if (!body.on && isFacebookOn(db) && body.confirmed !== true) {
      throw conflict('Confirm before turning Post to Facebook off', 'Check what will not go out, then confirm.');
    }
    setFacebookSwitch(db, body.on);
    ok(res, facebookSwitchView(db, zoneOf(ctx)));
  });
}
