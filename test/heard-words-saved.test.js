// The words of his recording are finished before they are kept, so his first edit is made from the right ones; the measured
// times stay word by word beside them; a script video keeps what was heard. Made-up files and words; nothing real is started.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addFile, filmed, hearJob, metaOf, offlineModel } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { finished } from '../src/content/heard-words.js';
import { savedTranscript } from '../src/media/transcript.js';

const says = (...sentences) => take('x', sentences).words;

test('his first edit is made from the finished words, and each changed word keeps what was heard', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    const id = addFile(v, 'one.mp4');
    const done = await hearJob(v, { 'one.mp4': says('ye tool antropik ne 18 julai ko banaya', 'iska version 4 .5 dukaan ke kaam aata hai', 'agle hafte phir milenge dosto') });
    assert.equal(done.editReady, true);
    const script = currentVersion(v.db, v.contentId).package.scenes.map((s) => s.narration).join(' ');
    assert.match(script, /Anthropic ne 18 July ko/);
    assert.match(script, /version 4\.5 dukaan/);
    assert.deepEqual(metaOf(v, id).transcript.words.filter((w) => w.was).map((w) => [w.was, w.text]), [['antropik', 'Anthropic'], ['julai', 'July'], ['4 .5', '4.5']]);
    assert.equal(savedTranscript(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id)).words.find((w) => w.text === 'July').was, 'julai');
  } finally { back(); }
});

test('measured times stay beside their words; a script and words he saved by hand are not touched', () => {
  const v = filmed();
  const words = 'version 4 .5 phila de phia klaud haikoo'.split(' ').map((text, i) => ({ text, start: i / 2, end: i / 2 + 0.25 }));
  const aligned = words.map((w) => ({ s: w.start, e: w.end }));
  const row = { content_id: v.contentId };
  const heard = { source: 'x', method: 'asr', words };
  const done = finished(v.db, row, heard, aligned);
  assert.deepEqual(done.transcript.words.map((w) => w.text), ['version', '4.5', 'Philadelphia', 'Claude', 'Haiku']);
  assert.deepEqual(done.aligned, [aligned[0], { s: 0.5, e: 1.25 }, { s: 1.5, e: 2.75 }, aligned[6], aligned[7]]);
  assert.ok(done.transcript.words.every((w) => !Object.hasOwn(w, 'al')));
  assert.equal(finished(v.db, row, { ...heard, method: 'manual' }, null).transcript.words, words);
  const idea = getIdea('token-basics');
  const item = createContentItem(v.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(v.db, item.id, packageFromIdea(idea, v.settings), { createdBy: 'template' });
  assert.equal(finished(v.db, { content_id: item.id }, heard, null).transcript.words, words);
});
