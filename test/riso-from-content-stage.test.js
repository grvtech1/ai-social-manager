// src/riso/from-content/folder.js + build-stage.js: the reel folder on disk and the engine scripts run on it (a tiny fake engine pack).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeEngine } from './riso-from-content.helpers.js';

const { writeDraft, publishDraft, reelMadeFor, slugFor } = await import('../src/riso/from-content/folder.js');
const { estimateStage, engineCheck, writeEpisode } = await import('../src/riso/from-content/build-stage.js');
const { episodeSchema } = await import('../src/riso/episode/manifest-schema.js');

const dirOf = (name) => fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR, `${name}-`));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const EP = { slug: 'riso-c1-v2', series: 'From scripts', number: 3, title: 'Meri video', contentId: 'c1', versionId: 'ver1' };
const LINES = [{ n: 1, text: 'Pehli line.', sentences: ['Pehli line.'] }, { n: 2, text: 'Doosri line. Samjhe na?', sentences: [] }];
const UNITS = [{ id: 'u2000', lines: [1], text: 'पहली लाइन।' }, { id: 'u2001', lines: [2], text: 'दूसरी लाइन।' }, { id: 'u2002', lines: [2], text: 'समझे ना?' }];

test('slugFor: the same script version always gives the same folder name, and it is a safe one', () => {
  assert.equal(slugFor('c1', 2), 'riso-c1-v2');
  assert.equal(slugFor('cnt_AbC-9/../x', 11), 'riso-cnt-abc-9-x-v11');
  assert.match(slugFor('é'.repeat(200), 1), /^riso-.*v1$/);
  assert.ok(slugFor('a'.repeat(200), 1).length <= 80);
});

test('writeDraft: a hidden folder with exactly the files riso reads, and an episode.json that passes the schema', () => {
  const root = dirOf('reels');
  const draft = writeDraft(root, EP, { lines: LINES, units: UNITS });
  assert.equal(path.basename(draft), '.riso-c1-v2.draft', 'hidden: the Series list skips it while it is being written');
  assert.equal(read(draft, 'research', 'script_v1.md'), '## Meri video\n\n1. Pehli line.\n2. Doosri line. Samjhe na?\n');
  assert.deepEqual(JSON.parse(read(draft, 'voice', 'job-inputs', 'units_v1.json')).units, UNITS);
  const pick = JSON.parse(read(draft, 'voice', 'pick.json'));
  for (const k of ['reel', 'run', 'review', 'numbers', 'must', 'chapters', 'hook', 'punch', 'beat_before', 'list', 'rise']) assert.ok(k in pick, `pick.py refuses to start without "${k}"`);
  assert.deepEqual(pick.hook, ['u2000']);
  assert.match(read(draft, 'stage', 'timeline-config.mjs'), /UNIT_LINES = \{"u2000":\[1\],"u2001":\[2\],"u2002":\[2\]\}/);
  const manifest = episodeSchema.parse(JSON.parse(read(draft, 'episode.json')));
  assert.equal(manifest.contentId, 'c1');
  assert.equal(manifest.versionId, 'ver1');
  assert.equal(manifest.slug, EP.slug);
  for (const rel of [manifest.script, manifest.units, manifest.pick]) assert.ok(fs.existsSync(path.join(draft, rel)), rel);
});

test('writeDraft: a draft left by a stopped job is replaced, not mixed in', () => {
  const root = dirOf('reels');
  const draft = writeDraft(root, EP, { lines: LINES, units: UNITS });
  fs.writeFileSync(path.join(draft, 'old.txt'), 'x');
  writeDraft(root, EP, { lines: LINES, units: UNITS });
  assert.equal(fs.existsSync(path.join(draft, 'old.txt')), false);
});

test('publishDraft: the whole folder appears at once; a folder that is already there is never overwritten', () => {
  const root = dirOf('reels');
  const draft = writeDraft(root, EP, { lines: LINES, units: UNITS });
  const reel = publishDraft(root, draft, EP.slug);
  assert.equal(reel, path.join(root, EP.slug));
  assert.ok(fs.existsSync(path.join(reel, 'episode.json')));
  assert.equal(fs.existsSync(draft), false);
  const again = writeDraft(root, EP, { lines: LINES, units: UNITS });
  assert.throws(() => publishDraft(root, again, EP.slug), { code: 'riso_folder_exists' });
});

test('reelMadeFor: true only for a folder this feature made from this very script version', () => {
  const root = dirOf('reels');
  assert.equal(reelMadeFor(root, EP), false);
  const draft = writeDraft(root, EP, { lines: LINES, units: UNITS });
  publishDraft(root, draft, EP.slug);
  assert.equal(reelMadeFor(root, EP), true);
  assert.throws(() => reelMadeFor(root, { ...EP, versionId: 'other' }), { code: 'riso_folder_exists' });
  fs.writeFileSync(path.join(root, EP.slug, 'episode.json'), '{broken');
  assert.throws(() => reelMadeFor(root, EP), { code: 'riso_folder_exists' });
});

test('estimateStage: the engine files and an estimated timeline, with no voice anywhere', async () => {
  const root = dirOf('reels');
  const { engineDir, engineSha, risoWorkDir } = fakeEngine(dirOf('engine'));
  const draft = writeDraft(root, EP, { lines: LINES, units: UNITS });
  const stageDir = await estimateStage({ reelDir: draft, snapDir: path.join(dirOf('scratch'), 'x', 'snap'), engineDir, engineSha, risoWorkDir });
  const tl = JSON.parse(read(stageDir, 'timeline.json'));
  assert.equal(tl.args, 0, 'no voice folder: the timing is an estimate');
  assert.equal(tl.rig, path.join(risoWorkDir, 'presenter', 'rig', 'muse'));
});

test('estimateStage: no presenter art, or a script the engine refuses, is said in plain words without a path', async () => {
  const root = dirOf('reels');
  const { engineDir, engineSha, risoWorkDir } = fakeEngine(dirOf('engine'));
  const draft = writeDraft(root, EP, { lines: LINES, units: UNITS });
  const opts = { reelDir: draft, engineDir, engineSha };
  await assert.rejects(estimateStage({ ...opts, snapDir: path.join(dirOf('s'), 'a'), risoWorkDir: null }), { code: 'riso_no_rig' });
  fs.writeFileSync(path.join(engineDir, 'build-timeline.mjs'), `throw new Error('unit/line map does not match ' + process.cwd());`);
  await assert.rejects(estimateStage({ ...opts, snapDir: path.join(dirOf('s'), 'b'), risoWorkDir }), (err) => err.code === 'riso_timeline_failed' && /unit\/line map/.test(err.message) && !err.message.includes('D:'));
});

test('estimateStage: a pack whose own copy script fails is said in plain words, without a path', async () => {
  const root = dirOf('reels');
  const { engineDir, engineSha, risoWorkDir } = fakeEngine(dirOf('engine'));
  const draft = writeDraft(root, EP, { lines: LINES, units: UNITS });
  fs.writeFileSync(path.join(engineDir, 'sync.mjs'), `throw new Error('cannot copy into ' + process.cwd());`);
  await assert.rejects(estimateStage({ reelDir: draft, snapDir: path.join(dirOf('s'), 'a'), engineDir, engineSha, risoWorkDir }),
    (err) => err.code === 'riso_stage_failed' && /cannot copy into/.test(err.message) && !err.message.includes('D:'));
});

test('engineCheck: the drawings the pack has, and what it refuses and warns about in a card', async () => {
  const { engineDir } = fakeEngine(dirOf('engine'));
  assert.deepEqual(await engineCheck({ engineDir }), { kinds: ['book', 'chat'], pages: [], refused: [], warned: [] });
  const tmp = dirOf('cards');
  const cardFile = path.join(tmp, 'card.json'), timelineFile = path.join(tmp, 'timeline.json');
  fs.writeFileSync(timelineFile, '{}');
  const check = (card) => { fs.writeFileSync(cardFile, JSON.stringify(card)); return engineCheck({ engineDir, cardFile, timelineFile }); };
  assert.deepEqual(await check({ throws: 'episodeFromCard: the card is not valid:\n- scene 1: a\n- scene 102: b' }), { kinds: ['book', 'chat'], pages: [], refused: ['scene 1: a', 'scene 102: b'], warned: [] });
  assert.deepEqual((await check({ throws: 'RangeError: odd' })).refused, ['RangeError: odd']);
  assert.deepEqual((await check({ fit: ['scene 2, entry 0 (typeLine): wide'], warnings: ['scene 3, entry 1 (picture): late', 'pace is low'] })).warned, ['scene 2, entry 0 (typeLine): wide', 'scene 3, entry 1 (picture): late']);
});

test('engineCheck: a pack that cannot be read is an error, not "no drawings"', async () => {
  await assert.rejects(engineCheck({ engineDir: dirOf('empty') }), { code: 'riso_engine_broken' });
});

test('writeEpisode: exit 0 and 1 are built (1 = with warnings), 2 is not built', async () => {
  const { engineDir } = fakeEngine(dirOf('engine'));
  const tmp = dirOf('cards');
  const run = (exit) => {
    fs.writeFileSync(path.join(tmp, 'card.json'), JSON.stringify({ exit }));
    return writeEpisode({ engineDir, cardFile: path.join(tmp, 'card.json'), stageDir: tmp });
  };
  assert.deepEqual(await run(0), { warned: false });
  assert.ok(fs.existsSync(path.join(tmp, 'episode.js')));
  assert.deepEqual(await run(1), { warned: true });
  await assert.rejects(run(2), (err) => err.code === 'riso_card_failed' && /scene 1 is bad/.test(err.message));
});

test('writeEpisode: a pack that crashes also exits 1, but has built nothing: that is an error', async () => {
  const { engineDir } = fakeEngine(dirOf('engine'));
  fs.writeFileSync(path.join(engineDir, 'episode-from-card.mjs'), "throw new Error('boom');");
  await assert.rejects(writeEpisode({ engineDir, cardFile: 'x', stageDir: dirOf('cards') }), (err) => err.code === 'riso_card_failed' && /boom/.test(err.message));
});
