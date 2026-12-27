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
import { behind, runBehind } from '../src/core/priority.js';
import { runPowerShell } from '../src/core/powershell.js';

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

test('a program that is run to its end goes behind too, and gives what execFile gives', { skip }, async () => {
  const { stdout, stderr } = await runBehind(process.execPath, ['-e', 'setTimeout(() => console.log(os.getPriority()), 400)'], { windowsHide: true });
  assert.deepEqual([stdout.trim(), stderr], [String(PRIORITY_BELOW_NORMAL), '']);
  await assert.rejects(runBehind(process.execPath, ['-e', "console.error('the reason'); process.exit(3)"]), (e) => e.code === 3 && /the reason/.test(e.stderr));
  await assert.rejects(runBehind(path.join(root, 'no-such-program.exe'), []), (e) => e.code === 'ENOENT');
});

test('PowerShell: a small question stays beside the app, work of minutes goes behind', { skip }, async () => {
  const ask = 'Start-Sleep -Milliseconds 300; [string](Get-Process -Id $PID).PriorityClass';
  assert.equal(await runPowerShell(ask, { heavy: true }), 'BelowNormal');
  assert.equal(await runPowerShell(ask), { [PRIORITY_NORMAL]: 'Normal', [PRIORITY_BELOW_NORMAL]: 'BelowNormal' }[os.getPriority()]);
  const src = (f) => fs.readFileSync(path.join(root, 'src', f), 'utf8');
  assert.match(src('media/tts.js'), /runPowerShell\(script, \{ timeoutMs: 5 \* 60_000, heavy: true \}\)/, 'the Windows voice');
  assert.match(src('media/screen-ocr.js'), /runPowerShell\(OCR_SCRIPT, \{[^}]*heavy: true/, 'reading the pictures of a screen recording');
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
  'core/powershell.js': 'the key store and small questions to Windows; minutes of work ask for `heavy`',
  'core/priority.js': 'puts them there',
  'media/cursor-track.js': 'reads the mouse while he records',
  'publishing/quick-tunnel.js': 'passes a video on to Instagram',
  'web/phone.js': 'small questions to Tailscale',
};

test('every other program the app starts goes behind', () => {
  const src = path.join(root, 'src');
  const files = fs.readdirSync(src, { recursive: true }).map((f) => f.split(path.sep).join('/')).filter((f) => f.endsWith('.js') && !f.startsWith('reels/engine/') && !(f in QUICK));
  const loose = files.flatMap((f) => fs.readFileSync(path.join(src, f), 'utf8').split('\n').flatMap((line, i) => {
    const starts = /(?<![\w.])(?:_?spawn|spawnFn|spawnImpl)\(/.test(line) && !/^\s*(?:\/\/|\*)/.test(line) && !/'\/T', '\/F'/.test(line); // taskkill ends a program
    const runs = /(?<![\w.])execFile\b/.test(line) && !/^\s*(?:\/\/|\*)/.test(line); // runBehind (core/priority.js) runs one to its end
    return (starts && !/behind\((?:_?spawn|spawnFn|spawnImpl)\(/.test(line)) || runs ? [`${f}:${i + 1}`] : [];
  }));
  assert.deepEqual(loose, []);
});
