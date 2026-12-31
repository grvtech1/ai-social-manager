// His feedback and the rules he confirms (src/learning): the "Feedback on this video" box, the chips that sort
// unsure words, and the Rules panel. His words are sorted here and never sent to any AI.
import { ok, readJson } from './http.js';
import { currentVersion, getItem, latestRender } from '../content/store.js';
import { addFeedback, feedbackFor, pickTag, RATINGS, syncLedger } from '../learning/ledger.js';
import { confirmFromScreen, refreshSuggestions } from '../learning/confirm.js';
import { expireRules, listRules, ruleChange, seedPack, suggestFromFeedback, suggestFromQc, undoRule } from '../learning/rules.js';
import { MIN_VIDEOS, MUTE_FROM, qcCalibration } from '../learning/calibrate.js';
import { writeHowHeJudges } from '../learning/how-he-judges.js';
import { RULES, rulesForTag, TAGS } from '../learning/registry.js';
import { invalid } from '../core/errors.js';

const MAX_TEXT = 2000;

/** The rules a piece of feedback suggests, with their sentences (for "aage bhi? haan, ye rule rakho"). */
const suggestionsFor = (tags) => [...new Set(tags.flatMap((t) => rulesForTag(t.tag)))].map((key) => ({ key, text: RULES[key].text, kind: RULES[key].kind }));

export function registerLearning(router, ctx) {
  const { db } = ctx;

  router.get('/api/content/:id/feedback', (req, res, { id }) => {
    getItem(db, id);
    syncLedger(db);
    ok(res, { feedback: feedbackFor(db, id), tags: TAGS });
  });

  router.post('/api/content/:id/feedback', async (req, res, { id }) => {
    getItem(db, id);
    const b = await readJson(req);
    const rating = b.rating === undefined || b.rating === null || b.rating === '' ? null : String(b.rating);
    if (rating !== null && !RATINGS.includes(rating)) throw invalid('Rate it 👍, 😐 or 👎');
    const text = b.text === undefined || b.text === null ? null : String(b.text);
    if (text !== null && text.length > MAX_TEXT) throw invalid(`At most ${MAX_TEXT} letters`);
    if (rating === null && !(text && text.trim())) throw invalid('Give a rating or a few words');
    const version = currentVersion(db, id);
    const render = version ? latestRender(db, version.id) : null;
    const fb = addFeedback(db, { source: 'box', contentId: id, versionId: version?.id ?? null, renderId: render?.id ?? null, rating, text });
    ok(res, { feedback: fb, ask: fb.ask, suggestions: suggestionsFor(fb.tags) });
  });

  router.post('/api/feedback/:fid/pick', async (req, res, { fid }) => {
    const b = await readJson(req);
    const fb = pickTag(db, fid, String(b.tag ?? ''));
    ok(res, { feedback: fb, suggestions: suggestionsFor(fb.tags) });
  });

  router.get('/api/learning/rules', (req, res) => {
    syncLedger(db);
    expireRules(db);
    suggestFromFeedback(db);
    refreshSuggestions(db);
    // How his QC ticks read (calibrate.js): shown as a table, and a mute suggested where they clearly support it.
    const calibration = qcCalibration(db);
    suggestFromQc(db, calibration);
    // Each rule that changes a setting says which one, and from what to what, before he presses.
    const rules = listRules(db).map((r) => ({ ...r, change: ruleChange(db, r.key) }));
    ok(res, { rules, calibration, calibrationRule: { minVideos: MIN_VIDEOS, muteFrom: MUTE_FROM }, catalogue: Object.entries(RULES).map(([key, r]) => ({ key, kind: r.kind, text: r.text, seed: r.seed })) });
  });

  router.post('/api/learning/seed', (req, res) => ok(res, { added: seedPack(db), rules: listRules(db) }));

  // "How he judges": one page from what he did, never his words (src/learning/how-he-judges.js), saved as
  // data/learning/HOW-HE-JUDGES.md each time it is shown.
  router.get('/api/learning/how-he-judges', (req, res) => {
    syncLedger(db);
    ok(res, writeHowHeJudges(db));
  });

  // `seen`: the rev of the rule as the screen showed it, so an old screen cannot confirm other numbers than it showed.
  router.post('/api/learning/rules/:key/confirm', async (req, res, { key }) => ok(res, { rule: confirmFromScreen(db, key, { seen: (await readJson(req, 1_000))?.seen, by: 'owner' }) }));
  router.post('/api/learning/rules/:key/undo', (req, res, { key }) => ok(res, { rule: undoRule(db, key, { by: 'owner' }) }));
}
