// Every ask that names a take and a second goes to the server with a real take (public/v5/features/edit/roll.door.js).
// With one take the page's requests are passed on exactly as they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoll } from '../public/v5/features/edit/roll.model.js';
import { rollApi } from '../public/v5/features/edit/roll.door.js';
import { TAKES, PKG, ROLL, A, B } from './v5-edit-roll-fixture.js';

const roll = createRoll({ pkg: PKG, takes: TAKES, roll: ROLL });

/** A transport that writes down what it was asked and answers from `answers[path]`. */
function server(answers = {}) {
  const asked = [];
  const api = async (...args) => { asked.push(args); return typeof answers[args[1]] === 'function' ? answers[args[1]](...args) : (answers[args[1]] ?? {}); };
  return { api, asked };
}

test('one take: the very same arguments reach the server', async () => {
  const { api, asked } = server();
  const door = rollApi(api, () => null);
  const body = { rev: 1, command: { type: 'words.cut' } };
  await door('POST', '/api/content/c1/editor/command', body);
  await door('GET', '/api/assets/ast_1/waveform');
  assert.equal(asked[0].length, 3);
  assert.equal(asked[0][2], body);
  assert.deepEqual(asked[1], ['GET', '/api/assets/ast_1/waveform']);
});

test('the sound curve is asked for each real take once and put together in the order of the video', async () => {
  const flat = (value) => ({ peaks: Array.from({ length: 100 }, () => value) });
  const { api, asked } = server({ '/api/assets/ta/waveform': flat(0.2), '/api/assets/tb/waveform': flat(0.5), '/api/assets/tc/waveform': flat(0.9) });
  const door = rollApi(api, () => roll);
  const { peaks } = await door('GET', '/api/assets/roll/waveform');
  await door('GET', '/api/assets/roll/waveform');
  assert.deepEqual(asked.map((a) => a[1]).sort(), ['/api/assets/ta/waveform', '/api/assets/tb/waveform', '/api/assets/tc/waveform']);
  const at = (i) => peaks[Math.floor((roll.take.words[i].start + 0.05) / roll.take.seconds * peaks.length)];
  assert.deepEqual([at(0), at(10), at(14), at(22)], [0.2, 0.5, 0.2, 0.9]);
});

test('a take with no curve yet: none is drawn, and it is asked again next time', async () => {
  let ready = false;
  const { api } = server({ '/api/assets/tb/waveform': () => ({ peaks: ready ? [1] : null }), '/api/assets/ta/waveform': { peaks: [1] }, '/api/assets/tc/waveform': { peaks: [1] } });
  const door = rollApi(api, () => roll);
  assert.equal((await door('GET', '/api/assets/roll/waveform')).peaks, null);
  ready = true;
  assert.ok((await door('GET', '/api/assets/roll/waveform')).peaks);
});

test('his outline is asked for in the take and at the second of that take', async () => {
  const { api, asked } = server();
  const door = rollApi(api, () => roll);
  await door('POST', '/api/fx-outline', { contentId: 'c1', takeId: 'roll', time: roll.take.words[14].start });
  const body = asked[0][2];
  assert.equal(body.takeId, 'ta');
  assert.equal(body.contentId, 'c1');
  assert.ok(Math.abs(body.time - A[10].start) < 0.002);
});

test('the music level is measured against a real take', async () => {
  const { api, asked } = server();
  await rollApi(api, () => roll)('GET', '/api/content/c1/editor/music-level?assetId=m1&takeId=roll');
  assert.equal(asked[0][1], `/api/content/c1/editor/music-level?assetId=m1&takeId=${roll.main}`);
});

test('a suggestion he left out is kept by the take\'s numbers and read back in the screen\'s', async () => {
  const { api, asked } = server({ '/api/content/c1/editor/effects/suggest': { popups: [], dismissed: ['tb:stamp:0-2:Open the settings', 'gone:stamp:1-1:x'] } });
  const door = rollApi(api, () => roll);
  const got = await door('GET', '/api/content/c1/editor/effects/suggest');
  assert.deepEqual(got.dismissed, ['roll:stamp:10-12:Open the settings', 'gone:stamp:1-1:x']);
  await door('POST', '/api/content/c1/editor/effects/dismiss', { key: 'roll:stamp:17-18:Then press' });
  assert.deepEqual(asked.at(-1)[2], { key: 'tb:stamp:4-5:Then press' });
  assert.equal(B[4].text, 'Then');
});

test('an ask that names no take goes on as it is', async () => {
  const { api, asked } = server();
  await rollApi(api, () => roll)('GET', '/api/content/c1/editor/pacing');
  assert.deepEqual(asked[0], ['GET', '/api/content/c1/editor/pacing']);
});
