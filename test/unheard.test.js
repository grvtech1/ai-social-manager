// His speech that a take's transcript has no words for (src/edit/unheard.js): Whisper can jump over a stretch of what
// he said, and AI Edit would then cut those lines out. Measured after each transcription and shown in Takes, where the
// take can be transcribed again (POST …/takes/transcribe { again }).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId } from '../src/core/util.js';
import { takesOf, transcribeTakes } from '../src/content/takes-job.js';
import { savedTranscript } from '../src/media/transcript.js';
import { unheardSpeech, unheardStretches } from '../src/edit/unheard.js';
import { againIds } from '../src/web/api-takes.js';

/** 10 ms levels: his voice (-15 dB) over `speech` [[from, to]] seconds, a quiet room (-60 dB) elsewhere. */
function levels(seconds, speech, dips = []) {
  const out = new Float32Array(Math.round(seconds * 100)).fill(-60);
  for (const [a, b] of speech) out.fill(-15, Math.round(a * 100), Math.round(b * 100));
  for (const [a, b] of dips) out.fill(-45, Math.round(a * 100), Math.round(b * 100));
  return out;
}
const word = (start, end, text = 'xxxxxxxxxx') => ({ text, start, end });
/** Levels as people talk: syllables with dips far under the voice between them, and a pause of 0.8 s after every phrase of 2 s. */
function talk(seconds, spans) {
  const out = new Float32Array(Math.round(seconds * 100)).fill(-60);
  for (const [a, b] of spans) {
    for (let i = Math.round(a * 100); i < Math.round(b * 100); i += 1) {
      const at = (i - Math.round(a * 100)) % 280;
      if (at < 200) out[i] = at % 30 < 14 ? -20 : -41;
    }
  }
  return out;
}
const tenths = (stretches) => stretches.map((s) => [s.from, s.to].map((x) => Math.round(x * 10) / 10));

test('unheardStretches: speech no word covers, across short dips; covered speech, pauses and clicks are not', () => {
  // Heard 1–3 s; spoken but unheard 5–8 s (with consonant dips); a 0.3 s click at 10 s; spoken and heard 12–13 s.
  const lv = levels(14, [[1, 3], [5, 8], [10, 10.3], [12, 13]], [[6.0, 6.03], [7.0, 7.04]]);
  const got = unheardStretches(lv, [word(1, 1.8), word(1.9, 3), word(12, 13)]);
  assert.deepEqual(got, [{ from: 5, to: 8 }]);
  assert.deepEqual(unheardStretches(lv, [word(1, 2), word(2, 3), word(5, 6.5), word(6.5, 8), word(12, 13)]), [], 'all speech heard');
  assert.deepEqual(tenths(unheardStretches(levels(9, [[0.5, 3.5], [5, 8]], [[1.5, 2.0]]), [])), [[0.5, 3.5], [5, 8]], 'his short pause belongs to what he said, a long one does not');
});

test('unheardStretches: a lost sentence is one stretch, though his voice dips between the syllables and he pauses between the phrases', () => {
  const lv = talk(66, [[40, 64]]);
  const said = (from, to) => Array.from({ length: Math.round((to - from) * 2) }, (_, i) => word(from + i / 2, from + (i + 1) / 2, 'agar'));
  const [one, ...more] = unheardStretches(lv, [...said(40, 46), word(46, 60, 'hai'), ...said(60, 64)]);
  assert.deepEqual(more, []);
  assert.ok(one.from < 47 && one.to > 58.5, `${one.from} to ${one.to}`);
  // The same take, all of it heard; and what is loud but no voice: a click, a knock and a breath in his pauses.
  assert.deepEqual(unheardStretches(lv, said(40, 64)), []);
  const noises = levels(12, [[1, 4], [8, 10], [5, 5.04], [5.5, 5.6]], [[6.2, 7.4]]);
  assert.deepEqual(unheardStretches(noises, [word(1, 2.5), word(2.5, 4), word(8, 9), word(9, 10)]), []);
});

test('unheardStretches: a softly recorded take and a loud room are measured against themselves', () => {
  const soft = levels(20, [[1, 4], [6, 9], [11, 14]]).map((x) => (x > -30 ? -40 : -75));
  assert.deepEqual(tenths(unheardStretches(soft, [word(1, 2.5), word(2.5, 4), word(11, 12.5), word(12.5, 14)])), [[6, 9]]);
  const loudRoom = levels(20, [[1, 4], [6, 9], [11, 14]]).map((x) => (x > -30 ? -12 : -30));
  assert.deepEqual(tenths(unheardStretches(loudRoom, [word(1, 2.5), word(2.5, 4), word(11, 12.5), word(12.5, 14)])), [[6, 9]]);
});

test('unheardStretches: a word covers the time its letters need at its start and at its end, not what lies between', () => {
  // Sentences run on, and one short word was given 13.9 s of them: what he said there is named, the word keeps its two ends.
  const long = levels(66, [[40, 64]]);
  const around = [word(40, 41.2, 'agar'), word(41.2, 42.6, 'kisi'), word(42.6, 44.2, 'photo'), word(44.2, 45.94, 'editing'), word(59.84, 61, 'phir'), word(61, 62.5, 'wapas'), word(62.5, 64, 'aaoge')];
  assert.deepEqual(tenths(unheardStretches(long, [...around.slice(0, 4), word(45.94, 59.84, 'hai'), ...around.slice(4)])), [[46.4, 59.4]]);
  // Four seconds on one word, and then nothing until the next one.
  const four = levels(90, [[77, 88]]);
  const spoken = [word(77, 78, 'aapko'), word(78, 78.95, 'yahan'), word(78.95, 83.01, 'nahi'), word(84.61, 85.4, 'milega'), word(85.4, 86.6, 'to'), word(86.6, 88, 'likhna')];
  assert.deepEqual(tenths(unheardStretches(four, spoken)), [[79.5, 82.5], [83.2, 84.5]]);
});

test('unheardStretches: no false alarm on words as he says them: quick, drawn out, or with a pause the recogniser wrote into one', () => {
  const said = [['to', 0.12], ['main', 0.3], ['aapko', 0.62], ['bataunga', 0.9], ['ki', 1.1], ['subscription', 1.6], ['hai', 1.4], ['aur', 0.2]];
  let at = 1;
  const row = said.map(([text, long]) => { const w = word(at, at + long, text); at += long; return w; });
  assert.deepEqual(unheardStretches(levels(at + 1, [[1, at]]), row), [], 'his voice runs on under all of them');
  assert.deepEqual(unheardStretches(levels(12, [[1, 1.4], [6, 6.5]]), [word(1, 6, 'hai'), word(6, 6.5, 'na')]), [], 'five seconds of quiet inside a word are no speech');
});

async function videoWithTakes(db, settings, n = 2) {
  const item = createContentItem(db, { title: 'Unheard', series: 'ai-in-30', pillar: 'news' });
  addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'test' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const ids = [];
  for (let i = 0; i < n; i += 1) {
    const id = newId('ast');
    const file = path.join(paths.uploads, `${id}.mp4`);
    fs.writeFileSync(file, 'x');
    // Measured already (no FFmpeg needed here): the take's look and length.
    const meta = { takeLook: { seconds: 20, look: [], clipped: false, lufs: -20 } };
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, `take-${i}.mp4`, item.id, new Date(Date.now() + i).toISOString(), JSON.stringify(meta)); // a millisecond apart: the takes keep their order
    ids.push(id);
  }
  return { contentId: item.id, ids };
}

const words = (text, t0) => text.split(' ').map((w, i) => ({ w: ` ${w}`, s: t0 + i * 0.4, e: t0 + i * 0.4 + 0.3, p: 0.9 }));

test('unheardSpeech: an entry for what nobody understood is no word: the stretch still counts', async () => {
  const heard = [word(1, 1.6, 'namaste')];
  const entry = { ...word(1.76, 9, '(not understood)'), unheard: true };
  const of = (words) => unheardSpeech({ path: 'none.mp4', meta: {} }, { clock: 'file', words }, { levels: async () => levels(12, [[1, 9]]) });
  const before = await of(heard);
  assert.ok(before.seconds > 7);
  assert.deepEqual(await of([...heard, entry]), before);
});

test('a long talk with many holes: every one of them is given on', async () => {
  const holes = Array.from({ length: 25 }, (_, i) => [i * 3 + 1, i * 3 + 2.5]);
  const { stretches } = await unheardSpeech({ path: 'none.mp4', meta: {} }, { clock: 'file', words: [] }, { levels: async () => levels(80, holes) });
  assert.equal(stretches.length, 25);
});

test('transcribeTakes: speech without words is measured and kept with each new transcript; "again" redoes only the takes named', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, ids } = await videoWithTakes(db, settings);
  const sent = [];
  let text = 'pehli baar suna';
  const asr = async ({ files }) => {
    sent.push(files.map((f) => f.name));
    return { results: Object.fromEntries(files.map((f) => [f.name, { hindi: { words: words(text, 1) } }])), cleanup: null };
  };
  const measure = async (take) => (take.id === ids[0] ? { seconds: 7.2, stretches: [{ from: 18.7, to: 25.6 }] } : { seconds: 0, stretches: [] });
  const logs = [];
  const first = await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId, kaggleClient: {}, asr, measure, log: (m) => logs.push(m) });
  assert.deepEqual(first.unheard, [{ take: 'take-0.mp4', takeId: ids[0], seconds: 7.2 }]);
  assert.match(logs.join('\n'), /take-0\.mp4: 7\.2 s of your speech has no words in its transcript \(18\.7–25\.6 s\)/);
  const [a, b] = takesOf(db, contentId);
  assert.deepEqual([a.meta.unheard.seconds, b.meta.unheard.seconds], [7.2, 0]);
  // Heard again: only the take named goes up; its new transcript replaces the old one; the other keeps its own.
  text = 'doosri baar poora suna gaya';
  const redo = await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId, again: [ids[0]], kaggleClient: {}, asr, measure: async () => ({ seconds: 0, stretches: [] }) });
  assert.deepEqual(sent, [[ids[0], ids[1]], [ids[0]]]);
  assert.deepEqual(redo.unheard, []);
  const [a2, b2] = takesOf(db, contentId);
  assert.match(savedTranscript(a2).text, /doosri baar poora suna gaya/);
  assert.match(savedTranscript(b2).text, /pehli baar suna/);
  assert.equal(a2.meta.unheard.seconds, 0);
});

test('againIds: only this video\'s takes, as a list; nothing asked is nothing redone', () => {
  const takes = [{ id: 'ast_a1' }, { id: 'ast_b2' }];
  assert.deepEqual(againIds({}, takes), []);
  assert.deepEqual(againIds({ again: ['ast_a1'] }, takes), ['ast_a1']);
  for (const bad of [{ again: ['ast_a1', 'ast_a1'] }, { again: 'ast_a1' }, { again: ['ast_zz'] }, { again: [3] }]) assert.throws(() => againIds(bad, takes), /takes of this video/);
});
