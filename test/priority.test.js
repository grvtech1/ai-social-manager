// Who goes first on a busy laptop: the app answers, its heavy work goes behind it and behind his own programs (src/core/priority.js).
// 27 Dec: with the laptop busy one answer of the app took up to 19 s. Windows runs a scheduled task below normal, in the processor, on
// the disk and in memory, and the app is started by one: it stood behind everything, and its own renders stood beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { behind } from '../src/core/priority.js';

const { PRIORITY_NORMAL, PRIORITY_BELOW_NORMAL } = os.constants.priority;
const root = path.join(import.meta.dirname, '..');
const skip = process.platform !== 'win32' && 'the app runs on Windows';
const said = (child) => new Promise((resolve, reject) => {
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.once('error', reject);
  child.once('close', () => resolve(out.trim()));
});

test('heavy work goes behind, and what it starts itself goes there too', { skip }, async () => {
  const code = "setTimeout(() => console.log(require('node:child_process').execFileSync(process.execPath, ['-p', 'os.getPriority()'], { encoding: 'utf8' }).trim()), 400)";
  const child = behind(spawn(process.execPath, ['-e', code], { windowsHide: true }));
  assert.equal(os.getPriority(child.pid), PRIORITY_BELOW_NORMAL);
  assert.equal(await said(child), String(PRIORITY_BELOW_NORMAL));
});

test('a program that could not start, or a stand-in of a test, is given back untouched', async () => {
  const none = spawn(path.join(root, 'no-such-program.exe'), []);
  const failed = new Promise((resolve) => { none.once('error', resolve); });
  assert.equal(behind(none), none);
  assert.ok(await failed);
  const standIn = Object.assign(new EventEmitter(), { pid: process.pid });
  const mine = os.getPriority();
  assert.equal(behind(standIn), standIn);
  assert.equal(os.getPriority(), mine, 'the number of a stand-in may belong to any program');
});

test('the app started by a scheduled task takes the class of an ordinary program', { skip }, async () => {
  const code = "import(process.argv[1]).then(({ answerFirst }) => setTimeout(() => { answerFirst(); console.log(os.getPriority()); }, 400))";
  const child = spawn(process.execPath, ['-e', code, new URL('../src/core/priority.js', import.meta.url).href], { windowsHide: true });
  os.setPriority(child.pid, PRIORITY_BELOW_NORMAL);
  assert.equal(await said(child), String(PRIORITY_NORMAL));
});

test('the server puts itself first before it does anything else', () => {
  const server = fs.readFileSync(path.join(root, 'src', 'server.js'), 'utf8');
  assert.match(server, /async function main\(\) \{\n {2}answerFirst\(\);/);
});

test('the start task is made with the priority of an ordinary program', () => {
  const script = fs.readFileSync(path.join(root, 'scripts', 'install-autostart.ps1'), 'utf8');
  assert.match(script, /New-ScheduledTaskSettingsSet [^\n]*-Priority 4\b/);
});

// Done in a moment, or in time with what he does: they stay in the class of the app.
const QUICK = {
  'core/powershell.js': 'the key store and small questions to Windows',
  'media/cursor-track.js': 'reads the mouse while he records',
  'publishing/quick-tunnel.js': 'passes a video on to Instagram',
};

test('every other program the app starts goes behind', () => {
  const src = path.join(root, 'src');
  const files = fs.readdirSync(src, { recursive: true }).map((f) => f.split(path.sep).join('/')).filter((f) => f.endsWith('.js') && !f.startsWith('reels/engine/') && !(f in QUICK));
  const loose = files.flatMap((f) => fs.readFileSync(path.join(src, f), 'utf8').split('\n').flatMap((line, i) => {
    const starts = /(?<![\w.])(?:_?spawn|spawnFn|spawnImpl)\(/.test(line) && !/^\s*(?:\/\/|\*)/.test(line) && !/'\/T', '\/F'/.test(line); // taskkill ends a program
    return starts && !/behind\((?:_?spawn|spawnFn|spawnImpl)\(/.test(line) ? [`${f}:${i + 1}`] : [];
  }));
  assert.deepEqual(loose, []);
});
