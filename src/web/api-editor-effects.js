// "Suggest places" on the Edit screen. The places are worked out in the page; the server tells it the words the video pops
// up by itself (so none is offered a second time) and keeps his "No thanks".
//   GET  /api/content/:id/editor/effects/suggest  -> { popups: [{ sceneId, word }], dismissed: [key] }
//   POST /api/content/:id/editor/effects/dismiss  { key } -> { dismissed: true, written }
// A No thanks is one audit row, like a pacing hint kept as it is: no version is made, so an approval is not touched.
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { currentVersion, getItem } from '../content/store.js';
import { captionLinesOf } from '../content/caption-words.js';
import { pointAsShown, sceneBeats } from '../media/beats.js';
import { PACING } from '../scripting/pacing.js';
import { ok, readJson } from './http.js';

const ACTION = 'editor.effects.dismiss';
const BODY_LIMIT = 1024;
const Dismiss = z.object({ key: z.string().min(1).max(200) }).strict();
// audit_log has no index beyond its primary key, so the read stays inside the newest rows (as pacing-dismissals.js does)
const KEPT = `SELECT json_extract(details_json, '$.key') AS key FROM audit_log WHERE id > (SELECT MAX(id) FROM audit_log) - ? AND action = ? AND target = ?`;

const dismissedOf = (db, contentId) => db.all(KEPT, PACING.auditWindowRows, ACTION, contentId).map((r) => r.key);

/** The words this video pops up over him, with their point (src/media/beats.js picks them for the video too, of the words its captions show). */
function popupsOf(db, pkg) {
  const sceneOf = new Map((pkg?.takePlan?.lines ?? []).map((l) => [l.id, l.sceneId]));
  const rows = pkg ? captionLinesOf(db, pkg)?.lines ?? [] : [];
  return (pkg?.scenes ?? []).flatMap((scene) => {
    const mine = rows.filter((r) => sceneOf.get(r.id) === scene.id);
    const words = mine.filter((r) => !r.hide && !r.rest).flatMap((r) => r.text.split(' ')).map((text) => ({ text }));
    return (scene.visual ? sceneBeats(pointAsShown(scene, mine.length ? words : null).scene, pkg) : scene.beats ?? []).map((b) => ({ sceneId: scene.id, word: b.word }));
  });
}

export function registerEditorEffects(router, { db }) {
  const base = '/api/content/:id/editor/effects';

  router.get(`${base}/suggest`, (_req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    ok(res, { popups: popupsOf(db, currentVersion(db, id)?.package), dismissed: dismissedOf(db, id) });
  });

  router.post(`${base}/dismiss`, async (req, res, { id }) => {
    getItem(db, id);
    const parsed = Dismiss.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say which place to leave out.');
    const { key } = parsed.data;
    const written = db.tx((tx) => {
      if (dismissedOf(tx, id).includes(key)) return false;
      tx.audit('owner', ACTION, id, { key });
      return true;
    });
    ok(res, { dismissed: true, written });
  });
}
