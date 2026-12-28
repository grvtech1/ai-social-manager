// A file of his that is in no edit because it has no words: the list that Home reads names it, in one query, and so does the video itself (Check). Made-up files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { filesMissing } from '../src/content/files-missing.js';
import { filesWithoutWords, WEAK_SOURCE } from '../src/content/takes-heard.js';
import { createRecording } from '../src/content/recording-start.js';
import { getItem, listContent } from '../src/content/store.js';
import { takesOf } from '../src/content/takes-job.js';
import { listExtras } from '../src/web/content-list.js';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { paths } from '../src/config.js';
import { NO_KEYS, addFile, filmed } from './heard-here-helpers.js';

const WORDS = { source: 'faster-whisper-cpu-int8', method: 'asr', clock: 'file', words: [{ text: 'dukaan', start: 0.2, end: 0.6 }, { text: 'kholo', start: 0.7, end: 1 }] };
const more = (v) => ({ ...v, contentId: createRecording(v.db, v.settings, { title: 'Another one', firstEdit: 'all' }).contentId });

/** Three files: one heard, one that failed, one he left out. */
function three() {
  const v = filmed();
  addFile(v, 'a.mp4', { transcript: WORDS });
  addFile(v, 'b.mp4', { notHeard: { why: 'late' } });
  addFile(v, 'c.mp4', { exclude: [{ from: 0, to: 65 }] });
  return v;
}

test('the failed file is counted, the one he left out is not; words of the small model alone do not count', () => {
  const v = three();
  assert.deepEqual(filesMissing(v.db, [v.contentId]).get(v.contentId), { files: 2, names: ['b.mp4'] });
  addFile(v, 'd.mp4', { transcript: { ...WORDS, source: WEAK_SOURCE } });
  assert.deepEqual(filesMissing(v.db, [v.contentId]).get(v.contentId), { files: 3, names: ['b.mp4', 'd.mp4'] });
});

test('it says the same as Edit does, also for a damaged record, no words at all and a transcript that cannot be read', () => {
  const v = three();
  addFile(v, 'e.mp4', { transcript: { ...WORDS, words: [] } });
  addFile(v, 'f.mp4', { transcript: 'text' });
  const broken = addFile(v, 'g.mp4');
  v.db.run("UPDATE assets SET meta_json = '{not json' WHERE id = ?", broken);
  const edit = filesWithoutWords(takesOf(v.db, v.contentId));
  assert.deepEqual(filesMissing(v.db, [v.contentId]).get(v.contentId), { files: edit.files, names: edit.without.map((f) => f.name) });
});

test('the list: a video with a file that is missing says how many, one with all its words says nothing, and it stays one query', () => {
  const v = three();
  const whole = more(v);
  addFile(whole, 'x.mp4', { transcript: WORDS });
  const empty = more(v);
  const asked = [];
  const db = new Proxy(v.db, { get: (target, name) => (name === 'all' ? (sql, ...args) => { asked.push(sql); return target.all(sql, ...args); } : typeof target[name] === 'function' ? target[name].bind(target) : target[name]) });
  const rows = Object.fromEntries(listExtras(db, listContent(v.db), paths.data).map((i) => [i.id, i.noWords]));
  assert.deepEqual(rows, { [v.contentId]: { files: 2, names: ['b.mp4'] }, [whole.contentId]: null, [empty.contentId]: null });
  assert.equal(asked.filter((sql) => sql.includes('$.transcript.words')).length, 1);
});

test('an approved video is not cut again, so the list does not name its files', () => {
  const v = three();
  v.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", v.contentId);
  assert.equal(getItem(v.db, v.contentId).state, 'approved');
  assert.equal(listExtras(v.db, listContent(v.db), paths.data)[0].noWords, null);
});

test('GET /api/content/:id says it for Check', async () => {
  const v = three();
  const router = createRouter();
  registerContent(router, { db: v.db, secrets: NO_KEYS, getSettings: () => v.settings });
  const url = new URL(`/api/content/${v.contentId}`, 'http://127.0.0.1');
  const { handler, params } = router.match('GET', url.pathname);
  let body;
  await handler({ headers: {} }, { writeHead() {}, setHeader() {}, end(text) { body = JSON.parse(text); } }, params, url);
  assert.deepEqual(body.data.noWords, { files: 2, names: ['b.mp4'] });
});
