// The Make screen's routes (P1D D2, D8). A look is not part of the script version: only Apply adds a version (and takes an approval
// back); the reads, Mix and One look never add a version, make a job or touch an approval.
//   GET  /api/content/:id/make              the whole screen in one read (phone allowed: it only reads)
//   GET  /api/content/:id/looks/estimates   minutes for every look of every line, from his own history (phone allowed)
//   POST /api/content/:id/looks/mix         { mode: 'mix' } or { mode: 'one', look }, plus { revs, versionId } -> 201 { lines, pickId, skipped, notes }
//   POST /api/content/:id/looks/apply       { revs, versionId, confirm?, confirmThreeD? } -> 202 { versionId, job }: the ONE new version of the video (Next: Check)
// versionId = GET Make's versionId: a write from a page that showed another version (or none) is a 409 Reload with nothing written.
// Mix, One look and Apply are the laptop's job (src/web/phone.js blocks /looks/* writes; checked here too). CSRF and the
// { ok, data, error } envelope come from the router and the guard.
import { z } from 'zod';
import { AppError, invalid } from '../core/errors.js';
import { paths } from '../config.js';
import { applyLooksToVideo } from '../looks/apply-service.js';
import { LOOK_KEYS } from '../looks/catalog.js';
import { estimatesView, makeState } from '../looks/make-state.js';
import { mixOrOne } from '../looks/mix-service.js';
import { createSharedReads } from '../looks/shared-reads.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 4096;
const ID = /^[\w-]{1,80}$/;
const REVS_MAX = 50; // a script has at most 10 lines
const REVS_MESSAGE = 'Send the revision of each line as a whole number.';

// The script version the screen showed (GET Make's versionId). Optional here so that an older page is told to reload (409 from
// the service), not that its request is malformed.
const VersionId = z.string().regex(ID).optional();

const MixBody = z.object({
  mode: z.enum(['mix', 'one']),
  look: z.enum(LOOK_KEYS).optional(),
  revs: z.unknown().optional(), // read by parseRevs: a plain object of line ids, never merged into another object
  versionId: VersionId,
}).strict().superRefine((body, issue) => {
  if (body.mode === 'one' && !body.look) issue.addIssue({ code: 'custom', path: ['look'], message: 'One look needs the look to use' });
  if (body.mode === 'mix' && body.look) issue.addIssue({ code: 'custom', path: ['look'], message: 'Mix looks for me takes no look' });
});

/**
 * { line id: rev } -> a Map. The ids and numbers are checked here, and the object is read with Object.keys into a Map, so a
 * line named "__proto__" or "constructor" is only a line that is not there. null when no revs were sent.
 */
function parseRevs(raw) {
  if (raw === undefined) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid(REVS_MESSAGE);
  const keys = Object.keys(raw);
  if (keys.length > REVS_MAX) throw invalid(REVS_MESSAGE);
  const revs = new Map();
  for (const key of keys) {
    const rev = Object.getOwnPropertyDescriptor(raw, key).value;
    if (!ID.test(key) || !Number.isSafeInteger(rev) || rev < 0) throw invalid(REVS_MESSAGE);
    revs.set(key, rev);
  }
  return revs;
}

function parseMixBody(raw) {
  const parsed = MixBody.safeParse(raw);
  if (!parsed.success) throw invalid('Send mode "mix", or mode "one" with a look from the list', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  const { mode, look, revs, versionId } = parsed.data;
  // Mix and One look rewrite lines: without the revisions the screen saw they could silently undo a pick made in another window.
  if (revs === undefined) throw invalid(`${mode === 'one' ? 'One look' : 'Mix looks for me'} needs the revision of each line the screen showed. Reload the page and try again.`);
  return Object.freeze({ mode, look, revs: parseRevs(revs), versionId });
}

// confirmThreeD = the screen read the 3D sentence of needs_confirm (details.threeD) and confirmed that one; it echoes it back with confirm: true.
const ApplyBody = z.object({ revs: z.unknown(), confirm: z.boolean().optional(), confirmThreeD: z.boolean().optional(), versionId: VersionId }).strict();

function parseApplyBody(raw) {
  const parsed = ApplyBody.safeParse(raw);
  if (!parsed.success) throw invalid('Send the revision of each line, and confirm true or false', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  // The looks are put into the video exactly as the screen showed them: without the revisions a pick made in another window could be lost.
  if (parsed.data.revs === undefined) throw invalid('Next: Check needs the revision of each line the screen showed. Reload the page and try again.');
  return Object.freeze({ revs: parseRevs(parsed.data.revs), confirm: parsed.data.confirm === true, confirmThreeD: parsed.data.confirmThreeD === true, versionId: parsed.data.versionId });
}

const idOf = (id) => {
  if (!ID.test(id)) throw invalid('That is not a video of this app.');
  return id;
};

const laptopOnly = (req) => {
  if (req.viaPhone) throw new AppError('laptop_only', 'Looks are changed at the laptop: the next render needs your attention there', { status: 403 });
};

/**
 * `checks` = () => the preflight checks (the 60-second answer of GET /api/preflight), or null/throw when they cannot be read.
 * `deps` replaces what is read from this PC in tests (readers { engineMissing, hasBrowser, risoPack, kaggleOver, samples } and
 * values { signals }); `now` is the clock of the caches. The slow reads are shared between calls (src/looks/shared-reads.js): the
 * screen polls every 3 s. hasBrowser is a few file checks, so it is not cached.
 */
export function registerLooksMake(router, { db, getSettings, secrets, log }, { checks = () => null, deps = {}, now = Date.now } = {}) {
  const ctx = () => ({ db, settings: getSettings(), dataDir: paths.data, secrets, log });
  const { engineMissing, hasBrowser, risoPack, kaggleOver, samples, signals } = deps;
  const reads = Object.freeze({ ...createSharedReads({ readers: { engineMissing, risoPack, kaggleOver }, samples, now }), ...(hasBrowser ? { hasBrowser } : {}), signals });
  const checksNow = () => {
    try {
      return checks();
    } catch (err) {
      log?.warn?.(`Make screen: the PC checks could not be read (${err.message})`);
      return null;
    }
  };

  router.get('/api/content/:id/make', async (req, res, { id }) => ok(res, await makeState(ctx(), idOf(id), { canWrite: !req.viaPhone, checks: checksNow(), deps: reads })));

  router.get('/api/content/:id/looks/estimates', (_req, res, { id }) => ok(res, estimatesView(ctx(), idOf(id), reads)));

  router.post('/api/content/:id/looks/mix', async (req, res, { id }) => {
    laptopOnly(req);
    idOf(id);
    const body = parseMixBody(await readJson(req, BODY_LIMIT));
    ok(res, await mixOrOne(ctx(), id, body, { checks: checksNow(), deps: reads }), 201);
  });

  // "Next: Check": the one write that makes a version (the OK is taken back, so it asks first: 409 needs_confirm, then confirm: true).
  router.post('/api/content/:id/looks/apply', async (req, res, { id }) => {
    laptopOnly(req);
    idOf(id);
    const body = parseApplyBody(await readJson(req, BODY_LIMIT));
    ok(res, await applyLooksToVideo(ctx(), id, body, { checks: checksNow(), deps: reads }), 202);
  });

  // What the shot routes (api-shots-make.js) share with these: the same PC checks and the same minute-long reads.
  return Object.freeze({ reads, checksNow });
}
