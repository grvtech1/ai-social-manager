// "What changed" on the real Edit route (public/v5/features/edit/changes.route.js), on a stand-in page with a stand-in server that runs the real
// editor commands: the way back is Undo as many times as needed, one at a time, each with the newest rev.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, open } from './v5-edit-route-kit.js';

const PATH = `/api/content/${ID}/editor`;
const panel = (p) => p.shown('#e-changes');
const undos = (p) => p.writes.filter((w) => w.path === `${PATH}/undo`);
/** Two cuts of one word each, so the list has two steps. */
async function twoCuts(t, over = {}) {
  const p = await open(t, { history: true, ...over });
  await p.click({ w: '1' });
  await p.click({ w: '3' });
  assert.equal(p.writes.length, 2, 'two changes are saved');
  return p;
}

test('the panel opens beside Undo, newest first, and Escape puts it away', async (t) => {
  const p = await twoCuts(t);
  assert.equal(panel(p), '', 'closed until he asks');
  await p.click({ chg: 'toggle' });
  assert.match(panel(p), /What changed/);
  assert.match(panel(p), /data-chg="open:1"[\s\S]*data-chg="open:0"/);
  assert.equal(await p.key('Escape'), true);
  assert.equal(panel(p), '');
});

test('with nothing changed the panel says so', async (t) => {
  const p = await open(t, { history: true });
  await p.click({ chg: 'toggle' });
  assert.match(panel(p), /Nothing has changed since your last save\./);
});

test('"Go back to before this" takes back that step and the newer ones, one at a time, and says how many; Redo brings them again', async (t) => {
  const p = await twoCuts(t);
  const before = p.truth();
  await p.click({ chg: 'toggle' });
  await p.click({ chg: 'back:0' });
  assert.deepEqual(undos(p).map((w) => w.body.rev), [4, 5]);
  assert.match(panel(p), /Took back 2 changes\. Redo brings them again\./);
  assert.match(panel(p), /Taken back/);
  await p.click({ travel: 'redo' });
  await p.click({ travel: 'redo' });
  assert.deepEqual(p.truth(), before);
});

test('going back to before the newest step takes back one', async (t) => {
  const p = await twoCuts(t);
  await p.click({ chg: 'toggle' });
  await p.click({ chg: 'back:1' });
  assert.equal(undos(p).length, 1);
  assert.match(panel(p), /Took back 1 change\. Redo brings it again\./);
});

test('when one Undo is refused it stops, reads the edit again and says how far it got', async (t) => {
  const p = await twoCuts(t);
  await p.click({ chg: 'toggle' });
  p.refuseWrite(4, 500, { code: 'internal', message: 'The app is busy' });
  const reads = p.gets.filter((g) => g === PATH).length;
  await p.click({ chg: 'back:0' });
  assert.equal(undos(p).length, 2);
  assert.equal(p.gets.filter((g) => g === PATH).length, reads + 1);
  assert.match(panel(p), /Took back 1 of 2 changes, then it stopped\. The app is busy/);
});

test('a lost answer: what the server saved counts, nothing is sent twice', async (t) => {
  const p = await twoCuts(t);
  await p.click({ chg: 'toggle' });
  p.refuseWrite(3, 502, { code: 'bad_gateway', message: 'No reply' }, { after: true });
  await p.click({ chg: 'back:0' });
  assert.equal(undos(p).length, 1);
  assert.match(panel(p), /Took back 1 of 2 changes/);
});

test('a second press while it goes back sends nothing more', async (t) => {
  const p = await twoCuts(t);
  await p.click({ chg: 'toggle' });
  p.hold();
  await p.click({ chg: 'back:1' });
  await p.click({ chg: 'back:1' });
  await p.release();
  assert.equal(undos(p).length, 1);
});

test('opening a line reads that step at the newest rev; a second press closes it', async (t) => {
  const at = `${PATH}/history/0?rev=4`;
  const p = await twoCuts(t, { reads: { [at]: () => ({ index: 0, summary: { items: [{ kind: 'captions_text', labelKey: 'diff.captions.text', before: { text: 'old words' }, after: { text: 'new words' } }] } }) } });
  await p.click({ chg: 'toggle' });
  await p.click({ chg: 'open:0' });
  assert.ok(p.gets.includes(at));
  assert.match(panel(p), /old words/);
  assert.match(panel(p), /new words/);
  await p.click({ chg: 'open:0' });
  assert.doesNotMatch(panel(p), /old words/);
});

test('the speed of the whole video is one command on the draft', async (t) => {
  const p = await open(t);
  await p.click({ cs: 'speed:little' });
  assert.deepEqual(p.writes.map((w) => [w.path, w.body.command]), [[`${PATH}/command`, { type: 'pace.set', speed: 1.02 }]]);
  assert.equal(p.truth().takePlan.speed, 1.02);
  await p.click({ cs: 'speed:little' });
  assert.equal(p.writes.length, 1, 'the speed it already has sends nothing');
});
