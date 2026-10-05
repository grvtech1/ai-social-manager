// Programs the app runs (the Piper voice) are named in a file on this PC, never over HTTP.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { localTools, LOCAL_ONLY_SETTINGS } from '../src/core/local-tools.js';

test('the Piper paths come only from data/local-tools.json', () => {
  const file = path.join(paths.data, 'local-tools.json');
  fs.mkdirSync(paths.data, { recursive: true });
  try {
    fs.rmSync(file, { force: true });
    assert.deepEqual(localTools(), { piperExe: '', piperModel: '' }, 'no file: not set up (a value stored in the settings earlier is not used)');
    fs.writeFileSync(file, JSON.stringify({ piperExe: 'D:\\tools\\piper.exe', piperModel: 'D:\\tools\\hi.onnx' }));
    assert.deepEqual(localTools(), { piperExe: 'D:\\tools\\piper.exe', piperModel: 'D:\\tools\\hi.onnx' });
    fs.writeFileSync(file, '{ not json');
    assert.deepEqual(localTools(), { piperExe: '', piperModel: '' }, 'an unreadable file is ignored');
  } finally {
    fs.rmSync(file, { force: true });
  }
  assert.deepEqual(LOCAL_ONLY_SETTINGS.map((k) => k.join('.')), ['production.voice.piperExe', 'production.voice.piperModel']);
});
