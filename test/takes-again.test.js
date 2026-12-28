// Right after a take is heard, what got no words is heard again, once (src/content/takes-again.js), and only then the number
// "x s of your speech has no words" is written. Made-up files, words and sounds; no model is started.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { savedTranscript } from '../src/media/transcript.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { takeLevels } from '../src/edit/levels.js';
import { unheardStretches } from '../src/edit/unheard.js';
import { transcribeTakes } from '../src/content/takes-job.js';
import { hearMissed } from '../src/content/takes-again.js';
import { addFile, filmed, metaOf, NO_KEYS } from './heard-here-helpers.js';

const word = (text, start, end) => ({ text, start, end });
const HOLE = { from: 1.6, to: 9.4 };
const FIRST = [word('namaste', 1, 1.5), word('hai', 1.5, 9.5), word('phir', 9.5, 9.9)];
const MORE = [word('namaste', 1, 1.5), word('hai', 1.5, 1.8), word('kal', 2, 2.4), word('phir', 9.5, 9.9)];

/** The job on one file: what each measure and each second hearing was asked is kept. */
async function hearOne({ measures, again, localReady = () => true, ...more }) {
  const v = filmed();
  const id = addFile(v, 'clip-a.mp4');
  const seen = { measured: [], asked: [], logged: [] };
  const done = await transcribeTakes({
    db: v.db, secrets: NO_KEYS, settings: v.settings, contentId: v.contentId, localReady,
    hear: async () => ({ words: FIRST, engine: 'faster-whisper-cpu-int8', clock: 'file' }),
    measure: async (_take, tr) => { seen.measured.push(tr.words.length); return measures[seen.measured.length - 1]; },
    hearAgain: async (args) => { seen.asked.push(args); return again(args); },
    log: (m) => seen.logged.push(m), ...more,
  });
  const meta = metaOf(v, id);
  return { done, seen, meta, words: savedTranscript({ meta_json: JSON.stringify(meta) })?.text };
}
const hole = { seconds: 7.8, stretches: [HOLE] };

/** A file with a tone where he speaks and silence elsewhere: 1 to 2 s, 3 to 7 s, 8 to 9 s of 12 s. */
async function tone(file) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  await ffmpeg(['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*220*t)*(between(t,1,2)+between(t,3,7)+between(t,8,9))':s=16000:d=12", '-ac', '1', file]);
}

test('what got no words is heard again once, put in its place, and measured again', async () => {
  const left = { seconds: 1.2, stretches: [{ from: 5, to: 6.2 }] };
  const { seen, meta, words, done } = await hearOne({ measures: [hole, left], again: async () => ({ words: MORE, aligned: null }) });
  assert.equal(seen.asked.length, 1, 'never a second round, though 1.2 s are still without words');
  assert.deepEqual([seen.asked[0].stretches, seen.asked[0].language], [[HOLE], 'hinglish']);
  assert.equal(words, 'namaste hai kal phir');
  assert.deepEqual(seen.measured, [3, 4]);
  assert.equal(meta.unheard.seconds, 1.2, 'the number follows what is left');
  assert.deepEqual(done.unheard, []);
});

test('a second hearing that fails or finds nothing never costs the first one', async () => {
  const fails = await hearOne({ measures: [hole], again: async () => { throw new Error('no memory left'); } });
  assert.equal(fails.words, 'namaste hai phir');
  assert.equal(fails.meta.unheard.seconds, 7.8);
  assert.match(fails.seen.logged.join('\n'), /no memory left/);
  assert.equal(fails.done.transcribed, 1);
  const nothing = await hearOne({ measures: [hole], again: async () => null });
  assert.equal(nothing.words, 'namaste hai phir');
  assert.equal(nothing.seen.measured.length, 1);
  // More words than the app takes: the first hearing stays.
  const many = Array.from({ length: 3001 }, (_, i) => word('na', i / 50, i / 50 + 0.01));
  assert.equal((await hearOne({ measures: [hole, hole], again: async () => ({ words: many, aligned: null }) })).words, 'namaste hai phir');
});

test('nothing is heard again without a hole, or without the offline model', async () => {
  assert.equal((await hearOne({ measures: [{ seconds: 0, stretches: [] }], again: async () => null })).seen.asked.length, 0);
  assert.equal((await hearOne({ measures: [hole], again: async () => null, localReady: () => false, settings: filmed({}).settings })).seen.asked.length, 0);
});

test('what nobody understood after both hearings stands in the words of the take, once, and the number stays', async () => {
  const v = filmed();
  const id = addFile(v, 'clip-a.mp4', { takeLook: { seconds: 12 } });
  const file = v.db.get('SELECT path FROM assets WHERE id = ?', id).path;
  await tone(file);
  const run = () => transcribeTakes({
    db: v.db, secrets: NO_KEYS, settings: v.settings, contentId: v.contentId, localReady: () => true, again: [id],
    hear: async () => ({ words: [word('namaste', 1, 2), word('hai', 2.9, 7.4), word('phir', 8, 9)], engine: 'faster-whisper-cpu-int8', clock: 'file' }),
    hearAgain: async () => null,
  });
  await run();
  const meta = metaOf(v, id);
  assert.deepEqual(meta.transcript.words.map((w) => w.text), ['namaste', 'hai', '(not understood)', 'phir']);
  const [, hai, entry] = meta.transcript.words;
  assert.equal(entry.unheard, true);
  assert.ok(entry.end - entry.start > 3 && hai.end <= entry.start && hai.end - hai.start < 1);
  assert.deepEqual([meta.unheard.stretches.length, meta.unheard.stretches[0].from], [1, entry.start]);
  await run();
  assert.equal(metaOf(v, id).transcript.words.filter((w) => w.unheard).length, 1, 'heard again: the old entry is gone with the old words');
});

test('a take whose new hearing fails keeps its words and its one entry: nothing is heard or marked a second time', async () => {
  const v = filmed();
  const id = addFile(v, 'clip-a.mp4', { takeLook: { seconds: 12 } });
  await tone(v.db.get('SELECT path FROM assets WHERE id = ?', id).path);
  const asked = [];
  const run = (hear, more = {}) => transcribeTakes({ db: v.db, secrets: NO_KEYS, settings: v.settings, contentId: v.contentId, localReady: () => true, hear, hearAgain: async () => { asked.push(1); return null; }, ...more });
  await run(async () => ({ words: [word('namaste', 1, 2), word('phir', 8, 9)], engine: 'faster-whisper-cpu-int8', clock: 'file' }));
  const first = metaOf(v, id);
  assert.equal(first.transcript.words.filter((w) => w.unheard).length, 1);
  await run(async () => { throw new Error('the model stopped'); }, { again: [id] });
  const { notHeard: _why, ...after } = metaOf(v, id);
  assert.deepEqual(after, first);
  assert.equal(asked.length, 1);
});

test('the app was closed while it was listening: what the first files miss is still found when the job goes on', async () => {
  const v = filmed();
  const [a, b] = ['clip-a.mp4', 'clip-b.mp4'].map((name) => addFile(v, name, { takeLook: { seconds: 12 } }));
  const old = addFile(v, 'older.mp4', { takeLook: { seconds: 12 }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: FIRST } });
  for (const id of [a, b, old]) await tone(v.db.get('SELECT path FROM assets WHERE id = ?', id).path);
  const asked = [];
  const run = (hear) => transcribeTakes({ db: v.db, secrets: NO_KEYS, settings: v.settings, contentId: v.contentId, localReady: () => true, hear, hearAgain: async ({ take }) => { asked.push(take.original_name); return null; } });
  const said = async () => ({ words: [word('namaste', 1, 2), word('phir', 8, 9)], engine: 'faster-whisper-cpu-int8', clock: 'file' });
  const closed = Object.assign(new Error('the app is closing'), { code: 'ENOSPC' }); // a fault that ends the job at once, as closing the app does
  await assert.rejects(run(async (args) => { if (args.take.id === b) throw closed; return said(); }));
  assert.deepEqual(asked, [], 'the second hearing comes after the first one of every file');
  const done = await run(said);
  assert.deepEqual(asked, ['clip-a.mp4', 'clip-b.mp4']);
  assert.deepEqual([a, b].map((id) => metaOf(v, id).transcript.words.filter((w) => w.unheard).length), [1, 1]);
  assert.deepEqual(done.unheard.map((u) => u.take), ['clip-a.mp4', 'clip-b.mp4']);
  assert.deepEqual(metaOf(v, old).transcript.words, FIRST, 'words from before are not touched: his edit may stand on them');
  // Closed after the last file was heard: nothing is left to hear, and the holes are still looked for.
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.unheard', NULL, '$.transcript.words', json(?)) WHERE id = ?", JSON.stringify((await said()).words), b);
  assert.deepEqual((await run(async () => { throw new Error('nothing to hear'); })).unheard.map((u) => u.take), ['clip-b.mp4']);
  assert.equal(metaOf(v, b).transcript.words.filter((w) => w.unheard).length, 1);
});

test('a take that Kaggle heard is heard again here too, and the times measured from its sound stay beside their words', async () => {
  const v = filmed({});
  const id = addFile(v, 'clip-a.mp4');
  const asr = async () => ({ results: { [id]: { hindi: { words: FIRST.map((w) => ({ w: w.text, s: w.start, e: w.end, p: 0.9 })), aligned: [{ s: 1.02, e: 1.4 }, null, null] } } }, cleanup: null });
  let had;
  await transcribeTakes({
    db: v.db, secrets: NO_KEYS, settings: v.settings, contentId: v.contentId, localReady: () => true, kaggleClient: {}, asr,
    measure: async (_take, tr) => (tr.words.length === 3 ? hole : { seconds: 0, stretches: [] }),
    hearAgain: async ({ take, transcript }) => { had = [take.meta.transcriptAligned?.length, transcript.words.length]; return { words: MORE, aligned: [{ s: 1.02, e: 1.4 }, null, null, null] }; },
  });
  assert.deepEqual(had, [3, 3]);
  const meta = metaOf(v, id);
  assert.deepEqual([meta.transcript.words.length, meta.transcriptAligned.length, meta.transcriptAligned[0]], [4, 4, { s: 1.02, e: 1.4 }]);
});

test('the parts are cut from the take\'s own sound, and the words come back on its clock', async () => {
  const file = path.join(paths.uploads, 'again-tone.wav');
  await tone(file);
  const words = [word('namaste', 1, 2), word('hai', 2.9, 7.4), word('phir', 8, 9)];
  const sound = await takeLevels(file);
  const stretches = unheardStretches(sound, words);
  assert.equal(stretches.length, 1);
  let asked;
  const hear = async (wav, parts, { language, levels }) => {
    asked = { parts, language, size: fs.statSync(wav).size, levels: levels.length };
    return [{ text: 'kal', start: 3.1, end: 3.6, p: 0.9 }, { text: 'maine', start: 3.7, end: 4.4, p: 0.2 }];
  };
  const got = await hearMissed({ take: { path: file, meta: {} }, transcript: { words }, stretches, language: 'hinglish', levels: takeLevels, hear });
  assert.equal(asked.parts.length, 1);
  assert.ok(asked.parts[0].from < 3 && asked.parts[0].to > 7 && asked.parts[0].to < 8);
  assert.ok(asked.size > 12 * 16000 * 2 && asked.levels >= 1199, 'the whole take as sound, on its own clock');
  assert.deepEqual(got.words.map((w) => w.text), ['namaste', 'hai', 'kal', 'maine', 'phir']);
  assert.equal(got.words[3].doubt, true, 'an unsure word is marked like one of the first hearing');
  assert.equal(got.aligned, null);
});
