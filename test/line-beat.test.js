// The length of a line with a measured voice is the length the render gives it: from the line's start (line 1 from 0) to
// the next line's start, pause included. A shot made shorter is slowed down to fill the line. Shots already saved at the
// spoken length still go into the video as before. Made-up voice times; tiny pictures and clips made by ffmpeg.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { paths } from '../src/config.js';
import { currentVersion } from '../src/content/store.js';
import { newId } from '../src/core/util.js';
import { beatLengths } from '../src/media/beat-lengths.js';
import { probe } from '../src/media/ffmpeg.js';
import { speechText } from '../src/media/tts.js';
import { lineTiming } from '../src/looks/line-seconds.js';
import { exactFor } from '../src/looks/shot-manifest.js';
import { callRoute, real, routesOf, setLook } from './looks-master-helpers.js';
import { callPick, fixtureFile, reuseWorld } from './looks-reuse-helpers.js';

const FRAME = 1 / 30;
/** Lines of `speech` seconds with `pause` between them, after a quiet `lead` (as the app's own voices are joined). */
const timed = (ids, { speech = 2, pause = 0.5, lead = 0.12 } = {}) => ids.map((id, i) => {
  const start = Number((lead + i * (speech + pause)).toFixed(3));
  return { id, start, end: Number((start + speech).toFixed(3)) };
});
const viewOf = (scenes) => ({ seconds: scenes.at(-1).end, lines: scenes.map((s) => ({ at: s.start })) });

test('lineTiming with a measured voice: each line runs to the next line\'s start, line 1 from 0, the last to its own end', () => {
  const scenes = timed(['a', 'b', 'c']);
  const voice = { measured: true, scenes };
  const seconds = [0, 1, 2].map((i) => lineTiming(viewOf(scenes), voice, i).seconds);
  assert.deepEqual(seconds, [2.62, 2.5, 2]);
});

test('the board and the render give every line of the same voice the same length (within one frame)', () => {
  for (const shape of [{}, { pause: 0 }, { pause: 0.45, lead: 0 }, { speech: 7.31, pause: 1.07 }]) {
    const scenes = timed(['a', 'b', 'c', 'd'], shape);
    const render = beatLengths(scenes.map((s) => s.id), scenes, scenes.at(-1).end);
    const board = scenes.map((_, i) => lineTiming(viewOf(scenes), { measured: true, scenes }, i).seconds);
    board.forEach((s, i) => assert.ok(Math.abs(s - render[i]) <= FRAME, `${JSON.stringify(shape)} line ${i + 1}: board ${s}, render ${render[i]}`));
  }
});

test('beatLengths: null for times the render refuses (a line missing, going back, or past the end of the voice)', () => {
  const scenes = timed(['a', 'b', 'c']);
  const ids = scenes.map((s) => s.id);
  assert.equal(beatLengths(ids, scenes.slice(1), 10), null);
  assert.equal(beatLengths(ids, [scenes[0], { id: 'b', end: 4 }, scenes[2]], 10), null, 'a line with no start');
  assert.equal(beatLengths(ids, [scenes[0], { ...scenes[1], start: 9 }, scenes[2]], 10), null);
  assert.equal(beatLengths(ids, scenes, 3), null);
  assert.equal(beatLengths(ids, [{ ...scenes[0], start: -1 }, scenes[1], scenes[2]], 10), null);
});

// ---- shots on such a voice ----

function addVoice(w, scenes, createdAt) {
  const fingerprint = crypto.createHash('sha256').update(w.pkg.scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n')).digest('hex');
  const id = newId('ast');
  w.db.run(
    "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'voice_narration', ?, 'vo.wav', 'x', 'generated', 'owned', 1, '[]', ?, ?, ?)",
    id, path.join(paths.data, 'voices', `${id}.wav`), w.item.id, createdAt, JSON.stringify({ narrationFingerprint: fingerprint, scenes }),
  );
}

/** A video whose line s2 is a Paper drawing and every other line a Text card. */
function world(t) {
  const w = reuseWorld(t);
  setLook(w, 's1', 'text');
  const router = routesOf(w);
  const make = async () => (await callRoute(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  const pick = async () => callPick(router, w, 's2', { kind: 'drawing', file: await fixtureFile('png') });
  const apply = async () => {
    const d = await make();
    return callRoute(router, 'POST', `/api/content/${w.item.id}/looks/apply`, { revs: Object.fromEntries(d.lines.map((l) => [l.lineId, l.rev])), versionId: d.versionId });
  };
  const row = () => w.db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'ai_video' ORDER BY rowid DESC LIMIT 1", w.item.id);
  const s2Beat = (scenes) => beatLengths(scenes.map((s) => s.id), scenes, scenes.at(-1).end)[1];
  return { ...w, make, pick, apply, row, s2Beat };
}

test('a drawing chosen on a voice with pauses is as long as the render\'s line, so it plays exactly', real, async (t) => {
  const w = world(t);
  const scenes = timed(w.lineIds);
  addVoice(w, scenes, '2026-01-01T00:00:00.000Z');
  assert.equal((await w.pick()).status, 200);
  const row = w.row();
  const clipSeconds = Number((await probe(row.path)).format.duration);
  assert.ok(exactFor(row, clipSeconds, w.s2Beat(scenes)), `clip ${clipSeconds} s on a line of ${w.s2Beat(scenes)} s`);
});

test('a shot saved at the spoken length still goes into the video; the screen says it is not the length of the line', real, async (t) => {
  const w = world(t);
  addVoice(w, timed(w.lineIds, { pause: 0, lead: 0 }), '2026-01-01T00:00:00.000Z'); // the line is as long as its words: 2 s
  assert.equal((await w.pick()).status, 200);
  const saved = w.row();
  addVoice(w, timed(w.lineIds), '2026-01-02T00:00:00.000Z'); // the same words spoken as long, now with pauses: the line is 2.5 s
  const board = await w.make();
  assert.deepEqual(board.shots.find((s) => s.lineId === 's2').saved, { verdict: 'stale', reason: 'wrong_duration' });
  assert.equal(board.lines.find((l) => l.lineId === 's2').canApply, true);
  const reply = await w.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  const scene = currentVersion(w.db, w.item.id).package.scenes.find((s) => s.id === 's2');
  assert.deepEqual([scene.broll.kind, scene.broll.assetId], ['ai', saved.id]);
});

test('a shot of a voice that really changed length is still not let in', real, async (t) => {
  const w = world(t);
  addVoice(w, timed(w.lineIds, { pause: 0, lead: 0 }), '2026-01-01T00:00:00.000Z');
  assert.equal((await w.pick()).status, 200);
  addVoice(w, timed(w.lineIds, { speech: 3 }), '2026-01-02T00:00:00.000Z');
  assert.equal((await w.make()).lines.find((l) => l.lineId === 's2').canApply, false);
  assert.equal((await w.apply()).status, 409);
});
