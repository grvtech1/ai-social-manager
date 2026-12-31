// What the video will be, for the Edit screen (src/content/editor-plan.js). Read only: no file is made and no job is asked for.
//   GET /api/content/:id/editor/plan
//     -> { rev, seconds, pace, takes, pieces, lines }  the join's plan of the draft at that revision
//     -> { rev, why }                                 it cannot be joined as it is: the join's own words
//   GET /api/content/:id/editor/openings?rev=N[&plan=asis|straight|result[&skip=1]][&line=<line id>]   (src/content/editor-openings.js)
//     -> { rev, openings: [{ key, lineId, words, why, advice, left, plan, command }], refused }  the openings he can choose from; only the one
//        named by `plan`, and the one with the sentence `line` first, carries its plan and `left`. The one with the result first also has `greeting`
//        when the video starts with one; &skip=1 (with plan=result) puts the plan without the greeting there.
import { invalid } from '../core/errors.js';
import { ok } from './http.js';
import { editorOpenings } from '../content/editor-openings.js';
import { editorPlan } from '../content/editor-plan.js';

const PLANS = [null, 'asis', 'straight', 'result'];
const REV = /^\d{1,9}$/;

export function registerEditorPlan(router, { db, getSettings, levelsOf }) {
  const stubs = levelsOf ? { levelsOf } : {};
  router.get('/api/content/:id/editor/plan', async (req, res, { id }) => ok(res, await editorPlan({ db, settings: getSettings(), contentId: id, ...stubs })));
  router.get('/api/content/:id/editor/openings', async (req, res, { id }, url) => {
    const [rev, line, plan, skip] = ['rev', 'line', 'plan', 'skip'].map((name) => url.searchParams.get(name));
    if (!REV.test(rev ?? '')) throw invalid('Send the revision of the draft you opened');
    if (!PLANS.includes(plan)) throw invalid('Name one of the openings: asis, straight or result');
    if (skip !== null && (skip !== '1' || plan !== 'result' || line !== null)) throw invalid('The greeting is skipped only with the plan of the result');
    ok(res, await editorOpenings({ db, settings: getSettings(), contentId: id, rev: Number(rev), line, plan, skip: skip === '1', ...stubs }));
  });
}
