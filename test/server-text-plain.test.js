// App v5 W1.3: the server texts that reach the v5 screens (the setup rows and the Make "waits" reasons) are plain English too:
// no file path, drive letter, tool name or setting name (Kaggle is allowed). Scans every literal of the three files that
// word them, and runs the preflight checks that warn or block.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plainProblems, sourceTexts } from './v5-strings-scan.js';
import { diskCheck, driveChecks, ffmpegCheck, whisperCheck, zonosCheck } from '../src/ops/preflight.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['src/ops/preflight.js', 'src/looks/availability.js', 'src/looks/adapters/riso.js'];
// Not shown to anyone: a log line, an SQL text, a test-only note.
const NOT_UI = /^(?:preflight: |SELECT )/;

test('every word in the preflight and look-availability scripts is plain', () => {
  const bad = [];
  for (const file of FILES) {
    for (const [text, multiWord] of sourceTexts(fs.readFileSync(path.join(root, file), 'utf8'))) {
      if (NOT_UI.test(text)) continue;
      for (const name of plainProblems(text, multiWord)) bad.push(`${file}: ${name}: ${JSON.stringify(text)}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('the preflight checks that warn or block say it plainly (data in, words out)', () => {
  const tools = { reelEngineScratchDir: 'D:\\scratch', zonosDir: 'D:/tools/zonos', pythonExe: 'C:\\py\\python.exe' };
  const checks = [
    diskCheck({ dir: 'C:\\data', statfs: () => ({ bavail: 1e8 / 4096, bsize: 4096 }) }),
    diskCheck({ dir: 'C:\\data', statfs: () => { throw new Error('no'); } }),
    ...driveChecks({ tools, dataDir: 'C:\\app\\data', exists: () => false }),
    ffmpegCheck({ version: () => null }),
    whisperCheck({ ready: () => false }),
    zonosCheck({ zonos: () => ({ missing: ['x'] }) }),
  ];
  assert.deepEqual(checks.map((c) => c.id), ['disk', 'disk', 'drive-d', 'ffmpeg', 'whisper', 'zonos']);
  assert.ok(checks.every((c) => c.level === 'block' || c.level === 'warn'));
  const bad = checks.flatMap((c) => [c.message, c.fix].flatMap((t) => plainProblems(t).map((name) => `${c.id}: ${name}: ${JSON.stringify(t)}`)));
  assert.deepEqual(bad, []);
});
