// More than one video holds: a recording's take plan holds 400 lines; past that (or a point's 1,600 letters) the first
// edit takes the newest takes that fit whole and says what is not in. Never a refusal that leaves him with nothing.
// Made-up words only.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion, getItem } from '../src/content/store.js';
import { createRecording, startRecordingEdit, EDIT_READY } from '../src/content/recording-start.js';
import { validatePackage } from '../src/content/package-schema.js';
import { registerEditor } from '../src/web/api-editor.js';
import { addTake, madeSentences } from './first-edit-db-helpers.js';

function video(...takes) {
  const db = freshDb();
  const settings = settingsFor(db, { aiEdit: { firstEdit: 'all' } });
  const { contentId } = createRecording(db, settings, { title: 'A long talk', language: 'hinglish' });
  const ids = takes.map((sentences) => addTake(db, contentId, sentences));
  const made = startRecordingEdit(db, contentId);
  const pkg = currentVersion(db, contentId).package;
  return { db, settings, contentId, ids, made, pkg, plan: pkg.takePlan, reason: getItem(db, contentId).state_reason };
}
const takesUsed = (v) => [...new Set(v.plan.lineChoices.map((c) => c.takeId))];

/** What the Edit screen reads: GET /api/content/:id/editor, answered by the real handler. */
async function editorAnswer(v) {
  const routes = new Map();
  const router = { get: (at, handler) => routes.set(at, handler), post: () => {} };
  registerEditor(router, { db: v.db, getSettings: () => v.settings });
  let body = '';
  const res = { setHeader: () => {}, writeHead: () => {}, end: (text) => { body = String(text ?? ''); } };
  const started = performance.now();
  await routes.get('/api/content/:id/editor')({ headers: {} }, res, { id: v.contentId });
  return { ms: Math.round(performance.now() - started), bytes: Buffer.byteLength(body), data: JSON.parse(body).data };
}

test('400 lines are saved as a version and the Edit screen reads them', async (t) => {
  const v = video(madeSentences(134, 3), madeSentences(133, 5), madeSentences(133, 9));
  assert.equal(v.plan.lines.length, 400);
  assert.equal(v.reason, EDIT_READY);
  const answer = await editorAnswer(v);
  assert.equal(answer.data.project.package.takePlan.lines.length, 400);
  t.diagnostic(`editor route with 400 lines: ${answer.ms} ms, ${answer.bytes} bytes`);
});

test('takes that are too long together: the newest that fit whole, and the reason names what is not in', () => {
  const v = video(madeSentences(130, 3), madeSentences(130, 5), madeSentences(130, 9), madeSentences(130, 11));
  assert.equal(v.made.editReady, true);
  assert.deepEqual(takesUsed(v), v.ids.slice(1));
  assert.equal(v.plan.lines.length, 390);
  assert.equal(v.reason, `${EDIT_READY}. The first take is not in: together they are too long.`);
});

test('a long talk told again in a second take: the newer one, since a point cannot hold the whole first one as cut', () => {
  const talk = madeSentences(40, 3, 8);
  const v = video(talk, talk);
  assert.deepEqual(takesUsed(v), [v.ids[1]]);
  assert.equal(v.plan.lines.length, 40);
  assert.equal(v.reason, `${EDIT_READY}. The first take is not in: too many cut sentences would come one after another. Say what you miss in a short new take.`);
});

test('one take that is too long to be cut by itself keeps every sentence, none cut', () => {
  const talk = madeSentences(40, 3, 8);
  const v = video([...talk, ...talk]);
  assert.equal(v.plan.lines.length, 80);
  assert.ok(v.plan.lines.every((l) => l.status === 'kept'));
  assert.equal(v.plan.cuts, undefined);
  assert.equal(v.reason, `${EDIT_READY}. Too long to cut by itself: every sentence of your last take is in.`);
});

test('one take longer than a video holds keeps its beginning and says so', () => {
  const v = video(madeSentences(430, 3));
  assert.ok(v.plan.lines.length > 340 && v.plan.lines.length <= 400, `${v.plan.lines.length} lines`);
  assert.equal(v.reason, `${EDIT_READY}. The end of your recording is not in: it is too long for one video.`);
});

test('a video that is not from his recording keeps 200 lines and 120 pieces', () => {
  const v = video(madeSentences(130, 3), madeSentences(130, 5));
  const other = { ...v.pkg, generation: { ...v.pkg.generation, method: 'ai', provider: 'gemini' } };
  const paths = validatePackage(other).issues.map((i) => i.path);
  assert.ok(paths.includes('takePlan.lines') && paths.includes('takePlan.lineChoices'), paths.join(' '));
  const pieces = Array.from({ length: 121 }, () => v.plan.pieces[0]);
  assert.ok(validatePackage({ ...other, takePlan: { ...v.plan, pieces } }).issues.some((i) => i.path === 'takePlan.pieces'));
  assert.equal(validatePackage({ ...v.pkg, takePlan: { ...v.plan, pieces } }).ok, true);
});
