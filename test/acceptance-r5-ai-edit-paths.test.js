// R5 final review, finding 7: scripts/acceptance/r5-ai-edit.mjs empties <scratch>/data before it copies the live database there.
// Given the live app folder as the scratch folder, that would be the LIVE data. It must refuse, and it must not leave the copied
// encrypted Gemini key record behind when a run crashes. Only throw-away folders are used here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { unsafeFolders, withKeyRecordRemoved } from '../scripts/acceptance/r5-ai-edit-paths.mjs';

const LIVE = 'C:/Users/someone/Documents/ai-social-manager/data';

test('the live app folder, the live data folder, a folder inside either, or a parent of them is refused as the scratch folder', () => {
  for (const scratch of [
    'C:/Users/someone/Documents/ai-social-manager', 'C:/Users/someone/Documents/ai-social-manager/', 'C:/Users/someone/Documents/ai-social-manager/data',
    'C:/Users/someone/Documents/ai-social-manager/data/p7', 'C:/Users/someone/Documents/ai-social-manager/tmp/p7', 'C:/Users/someone/Documents/ai-social-manager/tmp/../',
    'c:/users/someone/documents/AI-SOCIAL-MANAGER', 'C:\\Users\\someone\\Documents\\ai-social-manager\\p7',
    'C:/Users/someone/Documents', 'C:/Users/someone', 'C:/',
  ]) {
    const why = unsafeFolders({ liveData: LIVE, scratch });
    assert.equal(typeof why, 'string', `${scratch} must be refused`);
    assert.match(why, /live/i);
  }
});

test('a folder of its own is allowed, also one that only starts with the same letters as the app folder', () => {
  for (const scratch of ['D:/reel-engine-scratch/app-b2-scratch/p7', 'C:/Users/someone/Documents/ai-social-manager-copies/p7', 'C:/Users/someone/Documents/ai-social-manager2', 'E:/x']) {
    assert.equal(unsafeFolders({ liveData: LIVE, scratch }), null, scratch);
  }
});

test('a live data folder given another way (--live) is judged by where it really is', () => {
  assert.equal(typeof unsafeFolders({ liveData: 'D:/work/app/data', scratch: 'D:/work/app' }), 'string');
  assert.equal(unsafeFolders({ liveData: 'D:/work/app/data', scratch: 'D:/work/scratch' }), null);
});

const tmp = () => fs.mkdtempSync(path.join(process.env.TEMP ?? os.tmpdir(), 'asm-r5paths-'));

test('the copied key record is removed after the work, after an error (which is not hidden), and when it is not there', async () => {
  const dir = tmp();
  const file = path.join(dir, 'gemini_api_key.secret.json');
  try {
    fs.writeFileSync(file, '{}');
    assert.equal(await withKeyRecordRemoved(file, async () => { assert.ok(fs.existsSync(file), 'there while the work runs'); return 7; }), 7);
    assert.equal(fs.existsSync(file), false);
    fs.writeFileSync(file, '{}');
    await assert.rejects(withKeyRecordRemoved(file, async () => { throw new Error('the run crashed'); }), /the run crashed/);
    assert.equal(fs.existsSync(file), false);
    await assert.doesNotReject(withKeyRecordRemoved(file, async () => 1), 'no file: nothing to remove');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the script itself refuses a scratch folder that is the app folder, exits 2 and leaves every file where it was', () => {
  const root = tmp();
  try {
    const app = path.join(root, 'app');
    const data = path.join(app, 'data');
    fs.mkdirSync(path.join(data, 'secrets'), { recursive: true });
    fs.writeFileSync(path.join(data, 'app.db'), 'not a real database');
    fs.writeFileSync(path.join(data, 'secrets', 'gemini_api_key.secret.json'), '{"keep":true}');
    const run = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(import.meta.dirname, '..', 'scripts', 'acceptance', 'r5-ai-edit.mjs'), '--live', data, '--scratch', app, '--out', path.join(root, 'out.json')], { encoding: 'utf8', timeout: 60000 });
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /refused/i);
    assert.equal(fs.readFileSync(path.join(data, 'app.db'), 'utf8'), 'not a real database');
    assert.equal(fs.readFileSync(path.join(data, 'secrets', 'gemini_api_key.secret.json'), 'utf8'), '{"keep":true}');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
