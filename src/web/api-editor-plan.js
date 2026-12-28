// What the video will be, for the Edit screen (src/content/editor-plan.js). Read only: no file is made and no job is asked for.
//   GET /api/content/:id/editor/plan
//     -> { rev, seconds, pace, takes, pieces, lines }  the join's plan of the draft at that revision
//     -> { rev, why }                                 it cannot be joined as it is: the join's own words
import { ok } from './http.js';
import { editorPlan } from '../content/editor-plan.js';

export function registerEditorPlan(router, { db, getSettings, levelsOf }) {
  router.get('/api/content/:id/editor/plan', async (req, res, { id }) => ok(res, await editorPlan({ db, settings: getSettings(), contentId: id, ...(levelsOf ? { levelsOf } : {}) })));
}
