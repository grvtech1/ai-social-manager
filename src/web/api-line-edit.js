// The words of ONE script line, changed by hand (UI3 step 4).
//   PUT /api/content/:id/lines/:lineId   { words, versionId, confirm, confirmPosts } -> { versionId, versionNo, queued | waitingFor,
//                                          approvalTakenBack, postsStopped, dropped }  (or { unchanged: true, ... } for the same words)
// The server is the guard: the phone is refused here (403) and every other refusal, in order, is in src/content/line-edit-save.js. A hand edit
// makes ONE new version and its render (or waits when a render would fail); it never approves, schedules or publishes anything.
// `/package` is not touched.
import { AppError } from '../core/errors.js';
import { saveLineEdit } from '../content/line-edit-save.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 8192;

export function registerLineEdit(router, { db, getSettings }) {
  router.put('/api/content/:id/lines/:lineId', async (req, res, { id, lineId }) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Words are changed at the laptop: the next render needs your attention there', { status: 403 });
    const body = await readJson(req, BODY_LIMIT);
    ok(res, saveLineEdit({ db, settings: getSettings() }, id, lineId, body));
  });
}
