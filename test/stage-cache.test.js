// Editor plan Phase 3.3b: the render's slow encodes kept by what goes into them. A result is reused only for exactly its
// inputs (files by content, image sequences frame by frame), never stored when the disk is short, pruned past the
// budget, and given up before a render that needs the room.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { cachedStage, makeRoomForRender, pruneStages, stageDir, stageKey } from '../src/media/stage-cache.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { sha256File } from '../src/core/util.js';
import { freshDb, settingsFor } from './helpers.js';

const ON = { ASM_STAGE_CACHE: 'on', ASM_STAGE_MARGIN_BYTES: '0' };

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
}

function folder(name) {
  ensureDataDirs();
  return fs.mkdtempSync(path.join(paths.data, `${name}-`));
}

test('the key: every input, files by their content wherever they sit, image sequences frame by frame', async (t) => {
  const [a, b] = [folder('stage-a'), folder('stage-b')];
  t.after(() => [a, b].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  for (const d of [a, b]) {
    fs.writeFileSync(path.join(d, 'card.png'), 'card one');
    fs.writeFileSync(path.join(d, 'beat_1_00.png'), 'frame 0');
    fs.writeFileSync(path.join(d, 'beat_1_01.png'), 'frame 1');
  }
  const inputs = (dir) => ({ dir, log: () => {}, total: 12.5, overlays: [{ file: 'card.png', start: 1 }, { sequence: { pattern: 'beat_1_%02d.png' }, start: 3 }], source: path.join(dir, 'card.png') });
  const key = await stageKey('compose', inputs(a), a);
  assert.equal(await stageKey('compose', inputs(b), b), key, 'the same files in another render folder: the same key');
  assert.notEqual(await stageKey('scene', inputs(a), a), key, 'another stage');
  assert.notEqual(await stageKey('compose', { ...inputs(a), total: 12.6 }, a), key, 'another number');
  fs.writeFileSync(path.join(b, 'beat_1_01.png'), 'frame 1, redrawn');
  assert.notEqual(await stageKey('compose', inputs(b), b), key, 'a changed frame of a sequence');
  fs.writeFileSync(path.join(b, 'beat_1_01.png'), 'frame 1');
  fs.writeFileSync(path.join(b, 'beat_1_02.png'), 'frame 2');
  assert.notEqual(await stageKey('compose', inputs(b), b), key, 'a sequence one frame longer');
  fs.rmSync(path.join(b, 'beat_1_02.png'));
  fs.writeFileSync(path.join(b, 'card.png'), 'card two');
  assert.notEqual(await stageKey('compose', inputs(b), b), key, 'a changed card');
});

// P07 S10: the 'stock clip' stage of render.js is given { dir, index, asset, duration, from, to, frame, tag, fit, exact }; `exact` (a saved
// 3D shot is played as made, never slowed or looped) must change the key by itself, and an ordinary AI clip (no `exact`) must keep its key.
test('the key of a stock clip: `exact` changes it by itself, `exact: undefined` adds nothing, two shots never share an entry', async (t) => {
  const dir = folder('stage-exact');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [a, b] = ['shot_a.mp4', 'shot_b.mp4'].map((n, i) => {
    const file = path.join(dir, n);
    fs.writeFileSync(file, `master ${i}`);
    return { id: `ast_${i}`, kind: 'ai_video', path: file, sha256: `sha-${i}`, meta_json: '{"shot":{"schema":"aipop.shot/1"}}' };
  });
  const stage = { dir, index: 2, asset: a, duration: 2, from: 0, to: undefined, frame: { clipH: 1920, top: 0 }, tag: null, fit: true };
  const key = await stageKey('stock clip', stage, dir);
  assert.equal(await stageKey('stock clip', { ...stage, exact: undefined }, dir), key, 'exact: undefined adds nothing');
  assert.notEqual(await stageKey('stock clip', { ...stage, exact: true }, dir), key, 'exact: true is another key');
  assert.equal(await stageKey('stock clip', { ...stage, exact: true }, dir), await stageKey('stock clip', { ...stage, exact: true }, dir), 'and it is stable');
  const other = await stageKey('stock clip', { ...stage, asset: b, exact: true }, dir);
  assert.notEqual(other, await stageKey('stock clip', { ...stage, exact: true }, dir), 'two shots on one video: two entries');
  assert.notEqual(await stageKey('stock clip', { ...stage, asset: b }, dir), key, 'also when neither is exact');
});

// P07 S11a (C4R): the key of a stock clip follows the master's bytes, not its name, its row or its time: a preview swapped in under the master's own name cannot be served from the cache.
test('the key of a stock clip: a master replaced in place (same path, same asset row, same manifest) is another key; the same bytes with a new time are not', async (t) => {
  const dir = folder('stage-swap');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'shot.mp4');
  fs.writeFileSync(file, 'full-size master bytes');
  const asset = { id: 'ast_swap', kind: 'ai_video', path: file, sha256: 'sha-swap', meta_json: '{"shot":{"schema":"aipop.shot/1"}}' };
  const stage = { dir, index: 0, asset, duration: 2, from: 0, to: undefined, frame: { clipH: 1920, top: 0 }, tag: null, fit: true, exact: true };
  const key = await stageKey('stock clip', stage, dir);
  fs.writeFileSync(file, 'preview');
  assert.notEqual(await stageKey('stock clip', stage, dir), key, 'a preview under the master\'s name');
  fs.writeFileSync(file, 'full-size master bytes');
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  assert.equal(await stageKey('stock clip', stage, dir), key, 'the same bytes, saved again: the same entry');
});

test('cachedStage: made once, then copied for the same inputs; never stored when the disk is short', async (t) => {
  const [a, b, c] = [folder('stage-run-a'), folder('stage-run-b'), folder('stage-run-c')];
  t.after(() => [a, b, c].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  let made = 0;
  const run = (dir, text = 'clip') => {
    fs.writeFileSync(path.join(dir, 'in.txt'), text);
    const out = path.join(dir, 'out.mp4');
    const lines = [];
    return cachedStage({ name: 'presenter', dir, inputs: { dir, src: 'in.txt', zoom: 1.08 }, out, log: (m) => lines.push(m) }, async () => {
      made += 1;
      fs.writeFileSync(out, `encoded ${text}`);
      return out;
    }).then((file) => ({ file, lines }));
  };
  await withEnv(ON, async () => {
    const first = await run(a);
    assert.equal(made, 1);
    const second = await run(b);
    assert.equal(made, 1, 'not made again');
    assert.equal(fs.readFileSync(second.file, 'utf8'), 'encoded clip');
    assert.match(second.lines.join(' '), /presenter: reused from an earlier render/);
    assert.equal(fs.readFileSync(first.file, 'utf8'), 'encoded clip');
    await run(c, 'another clip');
    assert.equal(made, 2, 'other inputs: made');
  });
  // The disk short of a render's room and the margin: made every time, nothing kept.
  const d = folder('stage-run-d');
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  await withEnv({ ...ON, ASM_STAGE_MARGIN_BYTES: String(1e15) }, () => run(d, 'a third clip'));
  await withEnv({ ...ON, ASM_STAGE_MARGIN_BYTES: String(1e15) }, () => run(d, 'a third clip'));
  assert.equal(made, 4);
  // Off (as in every other test): no reuse at all.
  await withEnv({ ASM_STAGE_CACHE: 'off' }, () => run(a));
  assert.equal(made, 5);
});

test('the budget drops the least recently used; a render that needs the room empties the oldest first', async (t) => {
  const dir = folder('stage-prune');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = ['old', 'mid', 'new'].map((n, i) => {
    const f = path.join(dir, `${n}.mp4`);
    fs.writeFileSync(f, Buffer.alloc(1000));
    fs.utimesSync(f, new Date(Date.now() - (3 - i) * 60_000), new Date(Date.now() - (3 - i) * 60_000));
    return f;
  });
  fs.writeFileSync(path.join(dir, 'stale.mp4.part'), 'half');
  fs.utimesSync(path.join(dir, 'stale.mp4.part'), new Date(Date.now() - 2 * 3600_000), new Date(Date.now() - 2 * 3600_000));
  assert.deepEqual(pruneStages({ dir, maxBytes: 2500 }), { removed: 1, freedBytes: 1000 });
  assert.deepEqual(files.map((f) => fs.existsSync(f)), [false, true, true]);
  assert.ok(!fs.existsSync(path.join(dir, 'stale.mp4.part')), 'a half-written file an hour old');
  // The disk 500 bytes short of what a render wants: the oldest result goes, the newest stays.
  let free = Number(process.env.ASM_MIN_FREE_BYTES) - 500;
  const room = await withEnv({ ASM_STAGE_MARGIN_BYTES: '0' }, () => {
    const r = makeRoomForRender({ dir, free: () => free });
    return r;
  });
  assert.deepEqual(room, { removed: 2, freedBytes: 2000 }, 'with no real space freed, it gives everything up');
  fs.writeFileSync(files[2], Buffer.alloc(1000));
  free = Number(process.env.ASM_MIN_FREE_BYTES) + 1;
  assert.deepEqual(await withEnv({ ASM_STAGE_MARGIN_BYTES: '0' }, () => makeRoomForRender({ dir, free: () => free })), { removed: 0, freedBytes: 0 }, 'room enough: nothing goes');
});

test('his clip cut at its pauses is kept by the clip and the cuts: the same cuts again copy it', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 120_000 }, async (t) => {
  const { applyCuts } = await import('../src/media/tighten.js');
  const [a, b] = [folder('stage-cut-a'), folder('stage-cut-b')];
  t.after(() => [a, b].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  const video = path.join(a, 'take.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=160x284:r=30:d=3', '-pix_fmt', 'yuv420p', video]);
  const wav = path.join(a, 'take.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=300:duration=3', '-ar', '48000', '-ac', '1', wav]);
  const segs = [[0, 1], [1.6, 3]];
  const runs = [];
  for (const dir of [a, b]) {
    const lines = [];
    const out = await withEnv(ON, () => applyCuts({ dir, wav, video, segs, log: (m) => lines.push(m) }));
    runs.push({ out, lines });
  }
  assert.ok(!runs[0].lines.some((l) => /reused/.test(l)));
  assert.match(runs[1].lines.join(' '), /cut clip: reused from an earlier render/);
  assert.equal(await sha256File(runs[1].out.video), await sha256File(runs[0].out.video), 'the very same clip');
  const other = folder('stage-cut-c');
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  const lines = [];
  await withEnv(ON, () => applyCuts({ dir: other, wav, video, segs: [[0, 1.2], [1.6, 3]], log: (m) => lines.push(m) }));
  assert.ok(!lines.some((l) => /reused/.test(l)), 'other cuts: cut again');
});

async function cameraVideo(db, settings, clip) {
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { applyPresenter } = await import('../src/content/presenter.js');
  const { nowIso } = await import('../src/core/util.js');
  const item = createContentItem(db, { title: 'Recorded tutorial', series: 'ai-in-30', pillar: 'tutorial' });
  db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,created_at) VALUES ('ast_stage_cam','presenter_video',?,'camera.mp4',?,'user_upload','owned',1,1,?,?)", clip, await sha256File(clip), item.id, nowIso());
  let pkg = packageFromIdea(getIdea('token-basics'), settings);
  pkg.scenes[1].visual = { type: 'code', label: 'Python', lines: ['if True:', '    print("Hello")'] };
  pkg = applyPresenter(pkg, { mode: 'camera', assetId: 'ast_stage_cam', layout: 'face', background: 'original' });
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { item, pkg, addVersion };
}

test('a render after a card change reuses his presenter track; the picture with the card is made again', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 600_000 }, async () => {
  const { renderContent } = await import('../src/media/render.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
    const clip = path.join(paths.uploads, 'stage-camera.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=720x1280:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
    const { item, pkg, addVersion } = await cameraVideo(db, settings, clip);
    const render = async () => {
      const lines = [];
      const { renderId } = await withEnv(ON, () => renderContent({ db, secrets: null, settings, contentId: item.id, force: true, log: (m) => lines.push(String(m)) }));
      return { lines, render: db.get('SELECT * FROM renders WHERE id = ?', renderId) };
    };
    const first = await render();
    assert.equal(first.render.status, 'succeeded');
    assert.ok(!first.lines.some((l) => /reused from an earlier render/.test(l)), 'nothing to reuse the first time');
    assert.ok(!first.lines.some((l) => /stage cache: /.test(l)), `no trouble keeping its stages:\n${first.lines.filter((l) => /stage cache/.test(l)).join('\n')}`);
    assert.ok(fs.readdirSync(stageDir()).length >= 2, 'its stages kept');
    // The same video again: the presenter track and the composed picture come from the cache.
    const again = await render();
    assert.equal(again.render.status, 'succeeded');
    for (const name of ['presenter', 'compose']) assert.ok(again.lines.some((l) => l.startsWith(`${name}: reused`)), `${name} reused:\n${again.lines.join('\n')}`);
    assert.ok(Math.abs(again.render.duration_s - first.render.duration_s) < 0.05);
    // A changed card: his presenter track is kept, the picture with the card is made again (never a stale card).
    const changed = { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 1 ? { ...s, visual: { ...s.visual, lines: ['if True:', '    print("Changed")'] } } : s)) };
    addVersion(db, item.id, changed, { createdBy: 'test' });
    const card = await render();
    assert.equal(card.render.status, 'succeeded');
    assert.ok(card.lines.some((l) => l.startsWith('presenter: reused')), card.lines.join('\n'));
    assert.ok(!card.lines.some((l) => l.startsWith('compose: reused')), 'the composed picture holds the card: made again');
  } finally {
    db.close();
  }
});
