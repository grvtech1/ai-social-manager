// The render's video must survive the quality check, and a passed render must land where the File step looks
// (<reel>/app/final.mp4). Found 4 Dec: the gate deleted jobs/<id> (with out/final.mp4) after every check.
import './helpers.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pruneRenderScratch, placeFinal } from '../src/riso/render/place-final.js';
import { insertEpisode, insertStep, updateStep } from '../src/riso/steps-store.js';
import { risoGateJob } from '../src/riso/riso-gate-job.js';
import { paths } from '../src/config.js';

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeJob(scratch, jobId) {
  const jobDir = path.join(scratch, 'jobs', jobId);
  const outDir = path.join(jobDir, 'out');
  fs.mkdirSync(path.join(jobDir, 'snap', 'stage'), { recursive: true });
  fs.mkdirSync(path.join(jobDir, 'pack'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'segments'), { recursive: true });
  fs.writeFileSync(path.join(jobDir, 'snap', 'stage', 'timeline.json'), '{}');
  fs.writeFileSync(path.join(jobDir, 'pack', 'sync.mjs'), '');
  fs.writeFileSync(path.join(outDir, 'segments', 'seg-000.mp4'), 'SEG');
  fs.writeFileSync(path.join(outDir, 'segments.txt'), 'file seg-000.mp4');
  fs.writeFileSync(path.join(outDir, 'mix.wav'), 'WAV');
  fs.writeFileSync(path.join(outDir, 'final.mp4'), 'FINAL_BYTES');
  return { jobDir, outDir };
}

describe('pruneRenderScratch', () => {
  it('keeps out/final.mp4 and removes the snapshot, the pack and every other render file', (t) => {
    const scratch = tmp(t, 'prune-');
    const { jobDir, outDir } = fakeJob(scratch, 'render-a-1');
    pruneRenderScratch(outDir);
    assert.deepEqual(fs.readdirSync(jobDir), ['out']);
    assert.deepEqual(fs.readdirSync(outDir), ['final.mp4']);
    assert.equal(fs.readFileSync(path.join(outDir, 'final.mp4'), 'utf8'), 'FINAL_BYTES');
  });

  it('only touches a folder shaped jobs/<id>/out (never a shallow folder)', (t) => {
    const scratch = tmp(t, 'prune-shallow-');
    const outDir = path.join(scratch, 'fake-out');
    fs.mkdirSync(outDir);
    fs.writeFileSync(path.join(outDir, 'final.mp4'), 'X');
    fs.writeFileSync(path.join(scratch, 'keep-me.txt'), 'his file');
    fs.writeFileSync(path.join(outDir, 'mix.wav'), 'W');
    pruneRenderScratch(outDir);
    assert.ok(fs.existsSync(path.join(scratch, 'keep-me.txt')), 'sibling of a shallow out folder survives');
    assert.ok(fs.existsSync(path.join(outDir, 'mix.wav')), 'nothing removed when the shape is wrong');
  });
});

describe('placeFinal', () => {
  it('places the video at app/final.mp4 inside the reel folder', (t) => {
    const reel = tmp(t, 'place-reel-');
    const src = path.join(tmp(t, 'place-src-'), 'final.mp4');
    fs.writeFileSync(src, 'NEW');
    const r = placeFinal(src, reel, { now: new Date('2026-12-04T10:00:00Z') });
    assert.equal(r.placedRel, 'app/final.mp4');
    assert.equal(r.supersededRel, null);
    assert.equal(fs.readFileSync(path.join(reel, 'app', 'final.mp4'), 'utf8'), 'NEW');
    assert.ok(fs.existsSync(src), 'the render copy stays so the player keeps working');
    assert.deepEqual(fs.readdirSync(path.join(reel, 'app')), ['final.mp4'], 'no temp file left behind');
  });

  it('moves an older app/final.mp4 aside instead of writing over it (it may be a hard link to a filed video)', (t) => {
    const reel = tmp(t, 'place-old-');
    const appDir = path.join(reel, 'app');
    fs.mkdirSync(appDir);
    const old = path.join(appDir, 'final.mp4');
    fs.writeFileSync(old, 'OLD');
    const filedCopy = path.join(reel, 'filed.mp4');
    fs.linkSync(old, filedCopy); // the filed video shares the bytes
    const src = path.join(tmp(t, 'place-src2-'), 'final.mp4');
    fs.writeFileSync(src, 'NEW');

    const r = placeFinal(src, reel, { now: new Date('2026-12-04T10:00:00Z') });
    assert.equal(fs.readFileSync(old, 'utf8'), 'NEW');
    assert.equal(fs.readFileSync(filedCopy, 'utf8'), 'OLD', 'the hard-linked filed video is untouched');
    assert.match(r.supersededRel, /^app\/_superseded\/final-20261204T100000Z\.mp4$/);
    assert.equal(fs.readFileSync(path.join(reel, ...r.supersededRel.split('/')), 'utf8'), 'OLD');
  });

  it('refuses an app folder that is a link pointing outside the reel', (t) => {
    const reel = tmp(t, 'place-link-');
    const outside = tmp(t, 'place-outside-');
    try { fs.symlinkSync(outside, path.join(reel, 'app'), 'junction'); } catch (err) {
      if (err.code === 'EPERM') return t.skip('cannot make links here');
      throw err;
    }
    const src = path.join(tmp(t, 'place-src3-'), 'final.mp4');
    fs.writeFileSync(src, 'NEW');
    assert.throws(() => placeFinal(src, reel), (err) => err.code === 'riso_path_escape');
    assert.deepEqual(fs.readdirSync(outside), []);
  });
});

describe('risoGateJob keeps the render video', () => {
  it('a failed check keeps out/final.mp4, clears the in-between files and places nothing', async (t) => {
    const scratch = tmp(t, 'gate-keep-');
    const reels = tmp(t, 'gate-reels-');
    fs.mkdirSync(path.join(reels, 'ep-keep'));
    const { jobDir, outDir } = fakeJob(scratch, 'render-k-1');
    const { openDatabase } = await import(new URL('../src/db/database.js', import.meta.url).href);
    const db = openDatabase(':memory:');
    t.after(() => { try { db.close(); } catch {} });
    const ep = insertEpisode(db, { reelRel: 'ep-keep', series: 't', number: 1, title: 'Keep', manifestSha: 'k' });
    const step = insertStep(db, { episodeId: ep.id, kind: 'render', status: 'running', inputKey: 'k', engineSha: 'aabbcc112233' });
    updateStep(db, step.id, { status: 'done', resultJson: { outRel: 'jobs/render-k-1/out' } });
    const toolsFile = path.join(paths.data, 'local-tools.json');
    fs.writeFileSync(toolsFile, JSON.stringify({ risoScratchDir: scratch }));
    t.after(() => fs.rmSync(toolsFile, { force: true }));

    const result = await risoGateJob({ stepId: step.id }, { db, getSettings: () => ({}), log: () => {} }, { _reelsRoot: reels });
    assert.equal(result.allOk, false, 'fake bytes cannot pass the checks');
    assert.equal(fs.readFileSync(path.join(outDir, 'final.mp4'), 'utf8'), 'FINAL_BYTES');
    assert.deepEqual(fs.readdirSync(jobDir), ['out']);
    assert.equal(fs.existsSync(path.join(reels, 'ep-keep', 'app')), false, 'a failed render is not placed');
  });
});

describe('placeFinal — 4 Dec security review', () => {
  it('a hard-linked leftover .part file is never written through', (t) => {
    const reel = tmp(t, 'place-part-');
    fs.mkdirSync(path.join(reel, 'app'));
    const victim = path.join(reel, 'victim.mp4');
    fs.writeFileSync(victim, 'FILED');
    fs.linkSync(victim, path.join(reel, 'app', 'final.mp4.part'));
    const src = path.join(tmp(t, 'place-src-p-'), 'final.mp4');
    fs.writeFileSync(src, 'NEW');
    placeFinal(src, reel);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'FILED');
    assert.equal(fs.readFileSync(path.join(reel, 'app', 'final.mp4'), 'utf8'), 'NEW');
  });

  it('refuses a reel folder outside the reels root', (t) => {
    const root = tmp(t, 'place-root-');
    const elsewhere = tmp(t, 'place-elsewhere-');
    const src = path.join(tmp(t, 'place-src-r-'), 'final.mp4');
    fs.writeFileSync(src, 'NEW');
    assert.throws(() => placeFinal(src, elsewhere, { reelsRoot: root }), (err) => err.code === 'riso_path_escape');
    assert.equal(fs.existsSync(path.join(elsewhere, 'app')), false);
  });

  it('if the new video cannot be put in place, the older one is moved back', (t) => {
    const reel = tmp(t, 'place-back-');
    fs.mkdirSync(path.join(reel, 'app'));
    fs.writeFileSync(path.join(reel, 'app', 'final.mp4'), 'OLD');
    const src = path.join(tmp(t, 'place-src-b-'), 'final.mp4');
    fs.writeFileSync(src, 'NEW');
    let calls = 0;
    const realRename = fs.renameSync;
    t.mock.method(fs, 'renameSync', (a, b) => { calls += 1; if (calls === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return realRename(a, b); });
    assert.throws(() => placeFinal(src, reel), /busy/);
    t.mock.restoreAll();
    assert.equal(fs.readFileSync(path.join(reel, 'app', 'final.mp4'), 'utf8'), 'OLD');
    assert.ok(!fs.readdirSync(path.join(reel, 'app')).some((n) => n.endsWith('.part')));
  });
});
