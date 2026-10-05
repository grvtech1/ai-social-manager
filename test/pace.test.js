// How long a script will run, at the pace you really speak: measured from your own finished
// videos, else the pace set in Setup; shown against the length the channel aims for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { measuredPace, scriptEstimate } from '../src/content/pace.js';
import { newId, nowIso } from '../src/core/util.js';

const words = (pkg) => pkg.scenes.map((s) => s.narration).join(' ').split(/\s+/).filter(Boolean).length;

function renderOf(db, settings, ideaId, { seconds, provider }) {
  const idea = getIdea(ideaId);
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, tts_provider, assets_json, cost_usd, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, '[]', 0, ?)", newId('rnd'), item.id, v.id, seconds, provider, nowIso());
  return v.package;
}

test('your pace comes from your own recordings, not synthetic or AI voices', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  assert.equal(measuredPace(db), null, 'no own recording yet');
  const a = renderOf(db, settings, 'token-basics', { seconds: 50, provider: 'camera' });
  const b = renderOf(db, settings, 'context-window', { seconds: 40, provider: 'upload' });
  renderOf(db, settings, 'rag-explained', { seconds: 10, provider: 'kokoro' });
  renderOf(db, settings, 'agents-explained', { seconds: 10, provider: 'avatar' });
  const pace = measuredPace(db);
  assert.equal(pace.videos, 2);
  const expected = [words(a) / 50, words(b) / 40].sort((x, y) => x - y);
  assert.ok(Math.abs(pace.wordsPerSecond - (expected[0] + expected[1]) / 2) < 0.02, JSON.stringify({ pace, expected }));
});

test('the estimate uses your pace when known and says whether it fits the target length', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  const n = words(pkg);
  const bySetting = scriptEstimate(pkg, settings, null);
  assert.deepEqual([bySetting.words, bySetting.source, bySetting.wordsPerSecond], [n, 'setting', settings.production.wordsPerSecond]);
  const mine = scriptEstimate(pkg, settings, { wordsPerSecond: 2, videos: 3 });
  assert.deepEqual([mine.seconds, mine.source], [Math.round(n / 2), 'your recordings']);
  const slow = scriptEstimate(pkg, settings, { wordsPerSecond: n / 90, videos: 1 });
  assert.equal(slow.fits, false);
  assert.match(slow.advice, /cut about \d+ words/);
});

test('truncated clips are excluded and recognised speech replaces an off-script word count', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  renderOf(db, settings, 'token-basics', { seconds: 6, provider: 'camera' });
  assert.equal(measuredPace(db), null, 'an entire lesson script over a six-second clip is not a usable pace');
  renderOf(db, settings, 'context-window', { seconds: 20, provider: 'upload' });
  const row = db.get("SELECT id FROM renders WHERE tts_provider = 'upload'");
  const transcript = Array.from({ length: 40 }, () => 'word').join(' ');
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ captionSource: 'spoken', transcript }), row.id);
  assert.equal(measuredPace(db).wordsPerSecond, 2);
  assert.equal(measuredPace(db).basis, 'spoken-word estimate');
  db.close();
});
