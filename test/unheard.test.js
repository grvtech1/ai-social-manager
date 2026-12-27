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
import { unheardStretches } from '../src/edit/unheard.js';
import { againIds } from '../src/web/api-takes.js';

/** 10 ms levels: his voice (-15 dB) over `speech` [[from, to]] seconds, a quiet room (-60 dB) elsewhere. */
function levels(seconds, speech, dips = []) {
  const out = new Float32Array(Math.round(seconds * 100)).fill(-60);
  for (const [a, b] of speech) out.fill(-15, Math.round(a * 100), Math.round(b * 100));
  for (const [a, b] of dips) out.fill(-45, Math.round(a * 100), Math.round(b * 100));
  return out;
}
const word = (start, end) => ({ text: 'x', start, end });

test('unheardStretches: speech no word covers, across short dips; covered speech, pauses and clicks are not', () => {
  // Heard 1–3 s; spoken but unheard 5–8 s (with consonant dips); a 0.3 s click at 10 s; spoken and heard 12–13 s.
  const lv = levels(14, [[1, 3], [5, 8], [10, 10.3], [12, 13]], [[6.0, 6.03], [7.0, 7.04]]);
  const got = unheardStretches(lv, [word(1, 1.8), word(1.9, 3), word(12, 13)]);
  assert.deepEqual(got, [{ from: 5, to: 8 }]);
  assert.deepEqual(unheardStretches(lv, [word(1, 3), word(5, 8), word(12, 13)]), [], 'all speech heard');
  assert.deepEqual(unheardStretches(levels(4, [[0.5, 3.5]], [[1.5, 2.0]]), []).map((s) => [s.from, s.to]), [[0.5, 1.5], [2, 3.5]], 'a half-second pause splits a stretch');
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
  assert.deepEqual(againIds({ again: ['ast_a1', 'ast_a1'] }, takes), ['ast_a1']);
  for (const bad of [{ again: 'ast_a1' }, { again: ['ast_zz'] }, { again: [3] }]) assert.throws(() => againIds(bad, takes), /takes of this video/);
});
