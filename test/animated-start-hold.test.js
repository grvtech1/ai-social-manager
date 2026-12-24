// The animated start holds while other work on the video waits or runs: at the press, and again right before its job is queued, because the
// project takes seconds to build. A start refused then leaves no job and no project folder. No FFmpeg: the scene times are given.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { startFullAi } from '../src/content/full-ai.js';
import { enqueue } from '../src/jobs/queue.js';
import { enqueueAnimatedRender } from '../src/web/api-animated.js';
import { fileRender, video } from './finished-reel-fixture.js';

const RIG = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'animated-rig');
const noSecrets = { has: () => false, get: async () => null };
const count = (w, type) => w.db.get('SELECT COUNT(*) AS n FROM jobs WHERE type = ?', type).n;

function world(name) {
  const w = video('template');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const wav = path.join(paths.uploads, `${name}.wav`);
  fs.writeFileSync(wav, 'voice');
  const scenes = w.v1.package.scenes.map((s, i) => ({ sceneId: s.id, start: i, end: i + 1 }));
  w.db.run(`INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
    VALUES ('ast_1', ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '[]', 1, 0, 1, '2026-01-01T00:00:00.000Z', ?)`, w.id, wav, JSON.stringify({ scenes }));
  const out = path.join(paths.tmp, `hold-${name}`);
  /** `meanwhile` happens while the project is being made. */
  const start = (meanwhile = () => {}) => enqueueAnimatedRender(w.db, w.settings(), w.id, {
    _rigConfig: { rigDir: path.join(RIG, 'muse'), gsapPath: path.join(RIG, 'gsap.min.js'), fps: 30 }, _outDir: out,
    _getMouthCues: async ({ nFrames }) => { await meanwhile(); return { shapes: Array(nFrames).fill('X') }; },
  });
  const left = () => (fs.existsSync(out) ? fs.readdirSync(out) : []);
  return { ...w, start, left };
}

test('nothing else is at work: the animated video starts', async () => {
  const w = world('free');
  assert.equal((await w.start()).queued, true);
  assert.deepEqual([count(w, 'reels.render'), w.left().length], [1, 1]);
});

test('a voice run that is going refuses the start before anything is made', async () => {
  const w = world('voice');
  w.db.run("INSERT INTO voice_runs (id, content_id, version_id, status, created_at, updated_at) VALUES ('vrn_1', ?, ?, 'running', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')", w.id, w.v1.id);
  await assert.rejects(() => w.start(() => assert.fail('nothing is made')), { code: 'conflict', status: 409, message: /working on this video/ });
  assert.deepEqual([count(w, 'reels.render'), w.left()], [0, []]);
});

test('what happens while the project is made is seen before the job is queued, and no half-made project stays', async () => {
  const MEANWHILE = {
    fullai: [(w) => startFullAi(w.db, w.settings(), noSecrets, w.id, { voiceEngine: 'kokoro', aiClipsEngine: null }), /working on this video/],
    cancelled: [(w) => w.db.run("UPDATE content_items SET state = 'cancelled' WHERE id = ?", w.id), /cancelled/],
    finished: [(w) => fileRender(w.db, { contentId: w.id, versionId: w.v1.id, pkg: w.v1.package, finished: 'import' }), /Write a new script/],
  };
  for (const [name, [change, message]] of Object.entries(MEANWHILE)) {
    const w = world(name);
    await assert.rejects(() => w.start(() => change(w)), { code: 'conflict', status: 409, message }, name);
    assert.deepEqual([count(w, 'reels.render'), w.left()], [0, []], name);
  }
});

test('a shot of the Make screen or a 3D preview never changes the video: it holds neither start; a full 3D run does', async () => {
  const JOBS = [['shot.render', {}, false], ['engine.reels', { mode: 'preview' }, false], ['engine.reels', { mode: 'full' }, true]];
  for (const [i, [type, payload, holds]] of JOBS.entries()) {
    const w = world(`shot${i}`);
    enqueue(w.db, { type, payload: { contentId: w.id, ...payload } });
    const full = () => startFullAi(w.db, w.settings(), noSecrets, w.id, { voiceEngine: 'kokoro', aiClipsEngine: null });
    if (holds) {
      await assert.rejects(() => w.start(), { code: 'conflict', message: /working on this video/ });
      await assert.rejects(full, { code: 'conflict', message: /working on this video/ });
    } else {
      assert.equal((await w.start()).queued, true, type);
      w.db.run("DELETE FROM jobs WHERE type = 'reels.render'");
      assert.ok((await full()).versionId, type);
    }
  }
});
