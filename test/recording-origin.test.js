// One rule says whether a video was started from his recording: the server and the new look's screens ask the same function.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isRecordingOrigin } from '../src/content/recording-origin.js';
import { isRecordingOrigin as onScreen } from '../public/v5/core/recording-origin.js';

test('the server and the screens ask the same function', () => {
  assert.equal(onScreen, isRecordingOrigin);
  assert.equal(onScreen({ generation: { method: 'manual', provider: 'recording' } }), true);
  for (const pkg of [null, {}, { generation: { method: 'ai', provider: 'recording' } }, { generation: { method: 'manual', provider: 'claude-code' } }]) assert.equal(onScreen(pkg), false);
});

test('no screen of the new look has a rule of its own', () => {
  const root = path.resolve(import.meta.dirname, '../public/v5');
  const own = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js') && !f.endsWith('recording-origin.js'))
    .filter((f) => /provider\s*===\s*(?:'recording'|RECORDING)/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(own, []);
});
