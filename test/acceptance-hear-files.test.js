// scripts/acceptance/hear-files.mjs: real recordings through the hearing and the first edit without a server, and what it prints. Here with
// made-up films and a stand-in for the model.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureDataDirs, paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { transcribeTakes } from '../src/content/takes-job.js';
import { hearFiles } from '../scripts/acceptance/hear-files.mjs';
import { QUIET, hearing, offlineModel } from './heard-here-helpers.js';
import { missed, take } from './first-edit-helpers.js';

const SCRIPT = fileURLToPath(new URL('../scripts/acceptance/hear-files.mjs', import.meta.url));
const TALK = take('t', ['aaj dukaan ke ek kaam ki baat', missed(14), 'agle hafte phir milenge dosto']).words;
const HOLE = TALK.find((w) => w.unheard);
const SAID = { 'one.mp4': TALK.filter((w) => !w.unheard) };
const LENGTH = 22; // s
/** What the measure finds in the first film: he speaks there and has no words. */
const measure = async (film) => (film.original_name === 'one.mp4' ? { seconds: 14, stretches: [{ from: HOLE.start, to: HOLE.end }] } : QUIET());

test('each file with what it says and where nobody understood it, and the lines of the edit; the files are only read', { skip: !locateFfmpeg() && 'no ffmpeg' }, async () => {
  ensureDataDirs();
  const back = offlineModel();
  const files = ['one.mp4', 'two.mp4'].map((name) => path.join(paths.tmp, name));
  for (const file of files) await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=gray:s=64x64:r=5:d=${LENGTH}`, '-f', 'lavfi', '-i', `sine=d=${LENGTH}`, '-pix_fmt', 'yuv420p', file]);
  const before = files.map((file) => fs.statSync(file).mtimeMs);
  const steps = [];
  try {
    const out = await hearFiles(files, { say: (line) => steps.push(line), _transcribe: (args) => transcribeTakes({ ...args, hear: hearing(SAID), measure, hearAgain: async () => null }) });
    assert.deepEqual(out.heard.map((h) => [h.file, h.seconds, h.words.length, h.words.filter((w) => w.unheard).length]), [['one.mp4', LENGTH, 13, 1], ['two.mp4', LENGTH, 0, 0]]);
    assert.ok(out.heard[1].notHeard, 'why the other file has no words');
    assert.deepEqual(out.lines.filter((l) => l.status !== 'kept'), [{ text: '(not understood).', status: 'dropped' }]);
    assert.equal(out.lines.filter((l) => l.status === 'kept').map((l) => l.text).join(' ').replace(/[.]/g, '').toLowerCase(), 'aaj dukaan ke ek kaam ki baat agle hafte phir milenge dosto');
    assert.ok(steps.length && steps.every((line) => /^\d+ s: /.test(line)));
    assert.deepEqual(files.map((file) => fs.statSync(file).mtimeMs), before);
    assert.deepEqual(fs.readdirSync(paths.uploads).filter((name) => name.endsWith('.mp4')), [], 'nothing is copied');
  } finally { back(); }
});

test('without a scratch folder, or without a recording, nothing is started', () => {
  const run = (args, dir) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ASM_DATA_DIR: dir } });
  for (const [args, dir, why] of [[[SCRIPT, SCRIPT], '', /ASM_DATA_DIR is not set/], [[SCRIPT], paths.data, /name at least one recording/], [[SCRIPT, 'gone.mp4'], paths.data, /there is no file gone\.mp4/]]) {
    const { status, stderr } = run(args, dir);
    assert.equal(status, 2);
    assert.match(stderr, why);
  }
});
