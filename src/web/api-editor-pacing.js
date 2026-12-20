// P10 E2: pacing hints of the editor. Two routes, both behind settings.aiEdit.pacingHints (off = 404 with its own sentence, before the
// body is even read). The hints are worked out here from the video's current script and the times of a successful render of that
// same version (rules only, no AI, nothing written; with no such render there are no hints and the answer says needsRender: true);
// the client sends only a key and a reason, and the key must be one of the hints listed now.
//   GET  /api/content/:id/editor/pacing          -> { hints, hidden, canWrite }  (canWrite: not the phone)
//   POST /api/content/:id/editor/pacing/dismiss  { key, reason } -> { dismissed: true, key, reason, written }
// The dismiss is the laptop's job: src/web/phone.js blocks it for a phone (and gives it its own sentence), the central router adds CSRF.
import { z } from 'zod';
import { AppError, invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { currentVersion, getItem } from '../content/store.js';
import { capHints, findStills, spansOf } from '../scripting/pacing.js';
import { REASONS, dismissHint, dismissedKeys } from '../scripting/pacing-dismissals.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 1024;
const DismissBody = z.object({ key: z.string().min(1).max(64), reason: z.enum(REASONS) }).strict();

/** The switch settings.aiEdit.pacingHints: anything but true means off. */
function assertOn(settings) {
  if (settings?.aiEdit?.pacingHints !== true) throw new AppError('pacing_off', 'Pacing hints are switched off.', { status: 404, hint: 'Turn them on in Settings, AI.' });
}

/** Every hint of the video now (dismissed ones too), longest first; null when this version has no successful render that times every scene. */
function hintsOf(db, contentId) {
  getItem(db, contentId); // 404 for an unknown video
  const version = currentVersion(db, contentId);
  if (!version) return null;
  const render = db.get("SELECT timings_json FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", version.id);
  const spans = render ? spansOf(version.package, parseJson(render.timings_json, null)) : null;
  return spans && findStills(spans);
}

export function registerEditorPacing(router, { db, getSettings }) {
  const base = '/api/content/:id/editor/pacing';

  router.get(base, (req, res, { id }) => {
    assertOn(getSettings());
    const hidden = dismissedKeys(db, id);
    const all = hintsOf(db, id);
    if (!all) return ok(res, { hints: [], hidden: 0, canWrite: !req.viaPhone, needsRender: true });
    const { shown, hidden: more } = capHints(all.filter((h) => !hidden.has(h.key)));
    ok(res, { hints: shown, hidden: more, canWrite: !req.viaPhone });
  });

  router.post(`${base}/dismiss`, async (req, res, { id }) => {
    assertOn(getSettings());
    const parsed = DismissBody.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Choose one hint and one way to keep it as it is', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    const hint = hintsOf(db, id)?.find((h) => h.key === parsed.data.key);
    if (!hint) throw notFound('That hint');
    ok(res, { dismissed: true, ...dismissHint(db, id, { ...hint, reason: parsed.data.reason }) });
  });
}
