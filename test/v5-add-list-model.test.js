// The list of videos he adds to a video (public/v5/features/add/list.model.js): what is taken, in which order, what each row
// says while it is saved. Pure: a file here is { name, size, lastModified }.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../public/v5/features/add/list.model.js';

const file = (name, at = 1000, size = 5e6) => ({ name, size, lastModified: at });
const add = (files, list = L.EMPTY, opts) => L.addFiles(list, files, opts);
const names = (list) => list.rows.map((r) => r.name);
const row = (list, name) => list.rows.find((r) => r.name === name);

test('MP4, MOV and WEBM are taken, in any case; the order is the time they were filmed, then the name', () => {
  const { list, left } = add([file('c.webm', 3000), file('IMG_10.MOV', 1000), file('b.Mp4', 2000), file('IMG_9.MOV', 1000)]);
  assert.deepEqual(names(list), ['IMG_9.MOV', 'IMG_10.MOV', 'b.Mp4', 'c.webm']);
  assert.deepEqual(left, []);
  assert.ok(list.rows.every((r) => r.state === 'ready' && r.share === 0));
  assert.equal(new Set(list.rows.map((r) => r.id)).size, 4);
});

test('a wrong file is named with its reason and does not stop the others', () => {
  const { list, left } = add([file('notes.pdf'), file('talk.mp4'), file('big.mov', 1, 2_000_000_001), file('nothing.mp4', 1, 0), file('Holiday', 1, 4096), file('whole.mov', 1, 2e9)]);
  assert.deepEqual(names(list), ['whole.mov', 'talk.mp4']);
  assert.deepEqual(left, [{ name: 'notes.pdf', key: 'type' }, { name: 'big.mov', key: 'big' }, { name: 'nothing.mp4', key: 'empty' }, { name: 'Holiday', key: 'type' }]);
  const said = L.leftWords(left);
  assert.equal(said.length, 4);
  assert.match(said[0], /^notes\.pdf .*MP4, MOV or WEBM/);
  assert.match(said[1], /^big\.mov .*2 GB/);
  assert.match(said[2], /^nothing\.mp4 .*empty/);
});

test('the same file twice is taken once, in one go or in two', () => {
  const once = add([file('a.mp4', 5), file('a.mp4', 5)]);
  assert.deepEqual([names(once.list), once.left], [['a.mp4'], [{ name: 'a.mp4', key: 'twice' }]]);
  const later = add([file('a.mp4', 5), file('a.mp4', 6)], once.list);
  assert.deepEqual(names(later.list), ['a.mp4', 'a.mp4'], 'another film with the same name is another film');
  assert.deepEqual(later.left, [{ name: 'a.mp4', key: 'twice' }]);
});

test('at most 30 for a video, counting the ones it has; the first filmed are kept and the rest are counted once', () => {
  const many = Array.from({ length: 31 }, (_, i) => file(`v${i + 1}.mp4`, 100 - i));
  const { list, left } = add(many);
  assert.equal(list.rows.length, 30);
  assert.deepEqual(left, [{ name: 'v1.mp4', key: 'many' }], 'the last filmed is the one too many');
  const some = add([file('a.mp4', 1), file('b.mp4', 2), file('c.mp4', 3)], L.EMPTY, { taken: 28 });
  assert.deepEqual([names(some.list), some.left.map((l) => l.name)], [['a.mp4', 'b.mp4'], ['c.mp4']]);
  const said = L.leftWords(add(Array.from({ length: 33 }, (_, i) => file(`v${i}.mp4`, i))).left);
  assert.equal(said.length, 1, 'three files too many are one sentence');
  assert.match(said[0], /^3 .*30/);
  assert.match(L.leftWords(left)[0], /^v1\.mp4 .*30/);
});

test('what the browser finds of a file fills its row; a picture it cannot show is said, and the file stays', () => {
  const { list } = add([file('a.mp4', 1), file('b.mov', 2)]);
  const [a, b] = list.rows;
  assert.equal(a.picture, undefined, 'still being read');
  const seen = L.look(L.look(list, a.id, { seconds: 61.6, picture: 'blob:1' }), b.id, { seconds: null, picture: '' });
  assert.deepEqual([row(seen, 'a.mp4').seconds, row(seen, 'a.mp4').picture], [61.6, 'blob:1']);
  assert.deepEqual([row(seen, 'b.mov').seconds, row(seen, 'b.mov').picture, row(seen, 'b.mov').state], [null, '', 'ready']);
  assert.equal(list.rows[0].picture, undefined, 'the list before is not changed');
  assert.equal(L.look(seen, 99, { seconds: 1, picture: '' }), seen, 'a row he left out meanwhile');
});

test('the total: how many, and how long once every length is known', () => {
  const { list } = add([file('a.mp4', 1), file('b.mov', 2), file('c.mov', 3)]);
  assert.equal(L.totalWords(L.EMPTY), '');
  assert.equal(L.totalWords(list), '3 videos');
  const two = L.look(L.look(list, 1, { seconds: 61.6, picture: 'x' }), 2, { seconds: 30, picture: 'x' });
  assert.equal(L.totalWords(two), '3 videos', 'not a sum of the ones read so far');
  assert.equal(L.totalWords(L.look(two, 3, { seconds: 10, picture: '' })), '3 videos, 1:42 long');
  assert.equal(L.totalWords(L.look(two, 3, { seconds: null, picture: '' })), '3 videos, at least 1:32 long');
  const one = L.look(add([file('a.mp4')]).list, 1, { seconds: 42, picture: '' });
  assert.equal(L.totalWords(one), '1 video, 0:42 long');
});

test('a row says its length and size in plain units', () => {
  const { list } = add([file('a.mp4', 1, 1.24e9)]);
  assert.equal(L.rowWords(list.rows[0]), '1.2 GB');
  assert.equal(L.rowWords(L.look(list, 1, { seconds: 125, picture: '' }).rows[0]), '2:05, 1.2 GB');
  assert.equal(L.rowWords({ size: 48e6, seconds: 9 }), '0:09, 48 MB');
});

test('he can leave a file out, and add it again', () => {
  const { list } = add([file('a.mp4', 1), file('b.mp4', 2)]);
  const less = L.leaveOut(list, list.rows[0].id);
  assert.deepEqual(names(less), ['b.mp4']);
  const back = add([file('a.mp4', 1)], less).list;
  assert.deepEqual(names(back), ['a.mp4', 'b.mp4']);
  assert.notEqual(row(back, 'a.mp4').id, list.rows[0].id, 'a new row, so an old answer about the first one cannot land on it');
});

test('saving one after the other: the percent, then the check of the file, then saved', () => {
  const { list } = add([file('a.mp4', 1), file('b.mp4', 2), file('c.mp4', 3)]);
  assert.deepEqual(L.waiting(list).map((r) => r.name), ['a.mp4', 'b.mp4', 'c.mp4']);
  let now = L.saved(L.sending(list, 1), 1);
  now = L.share(L.sending(now, 2), 2, 0.426);
  assert.deepEqual(now.rows.map((r) => r.state), ['saved', 'sending', 'ready']);
  assert.equal(L.shareWords(now.rows[1]), '42%');
  assert.equal(L.savingWords(now), 'Saving 2 of 3');
  assert.match(L.shareWords(L.share(now, 2, 1).rows[1]), /^Checking/, 'all bytes are sent: the app reads the file, and the page does not say 100% while it waits');
  assert.equal(L.savingWords(list), '');
  assert.deepEqual(L.waiting(now).map((r) => r.name), ['c.mp4']);
  assert.equal(L.leaveOut(now, 2), now, 'the one on its way is not taken out of the list');
});

test('a file that failed keeps its row and its reason, and can be tried again; saved late, the row says it comes after the others', () => {
  const { list } = add([file('a.mp4', 1), file('b.mp4', 2)]);
  const bad = L.failed(L.sending(list, 1), 1, { key: 'offline', why: 'x', unsure: true });
  assert.deepEqual([bad.rows[0].state, bad.rows[0].problem.key], ['failed', 'offline']);
  assert.deepEqual(L.waiting(bad).map((r) => r.name), ['b.mp4'], 'the others go on');
  const both = L.saved(L.sending(bad, 2), 2);
  assert.deepEqual(L.counts(both), { files: 2, saved: 1, failed: 1, waiting: 0 });
  const again = L.again(both, 1);
  assert.deepEqual([again.rows[0].state, again.rows[0].unsure], ['ready', true], 'it may have been saved: that is asked before it is sent again');
  const done = L.saved(L.sending(again, 1), 1);
  assert.equal(done.rows[0].late, true);
  assert.equal(done.rows[1].late, false);
  assert.equal(done.rows[0].problem, null);
});

test('files added after some were saved stand behind them: the app keeps the takes in the order they came', () => {
  const { list } = add([file('b.mp4', 2), file('c.mp4', 3)]);
  const one = L.saved(L.sending(list, 1), 1);
  assert.deepEqual(names(add([file('a.mp4', 1)], one).list), ['b.mp4', 'a.mp4', 'c.mp4']);
});
