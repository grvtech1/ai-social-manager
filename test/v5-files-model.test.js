// UI3 "Your files": the rules of the list and of adding a file (no DOM, no server). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, canSayLooked, dayText, elsewhereLink, lengthText, nameOf, previewOf, usedRows, usedText, viewOfAddress, withItem, withMore } from '../public/v5/features/files/files.model.js';
import { MAX_BYTES, fileProblem, kindsOf, paramsOf, pastedName, problemsOf, sizeText } from '../public/v5/features/files/add.model.js';
import { filesApi } from '../public/v5/features/files/files.api.js';

const file = (name, size = 1000) => ({ name, size, type: '' });
const item = (patch = {}) => ({ id: 'ast_1', kind: 'screenshot', name: 'a.png', url: '/files/uploads/ast_1.png', missing: false, needsLook: true, checked: false, usedIn: [], ...patch });

test('the address keeps the kind and the words; an unknown kind means all', () => {
  assert.deepEqual(viewOfAddress({ kind: 'music', q: 'rain' }), { kind: 'music', q: 'rain' });
  assert.deepEqual(viewOfAddress({ kind: 'nonsense' }), { kind: '', q: '' });
  assert.equal(addressOf({ kind: '', q: '' }), '#/files');
  assert.equal(addressOf({ kind: 'clips', q: 'a b' }), '#/files?kind=clips&q=a+b');
});

test('where a file is used is said in a few words, and each place gets a link', () => {
  const uses = [{ type: 'video', id: 'c1', title: 'One', now: true }, { type: 'video', id: 'c2', title: 'Two', now: false }, { type: 'picture', id: 'img_1', title: 'Post' }, { type: 'settings', what: 'music' }];
  assert.equal(usedText(uses), 'in 2 videos, in 1 picture post, used in Settings');
  assert.equal(usedText([]), 'not used yet');
  assert.equal(usedText([{ type: 'edit', id: 'c1', title: 'One' }]), 'in unsaved Edit work');
  assert.deepEqual(usedRows(uses), [
    { text: 'Video: One', href: '#/edit/c1' }, { text: 'Video: Two (only an older version)', href: '#/edit/c2' },
    { text: 'Picture post: Post', href: '#/pictures/img_1' }, { text: 'Settings: the music for new videos', href: '#/settings' },
  ]);
});

test('lengths and days read plainly', () => {
  assert.equal(lengthText(42.4), '0:42');
  assert.equal(lengthText(725), '12:05');
  assert.equal(lengthText(null), '');
  assert.equal(dayText('2026-12-26T10:00:00Z', Date.parse('2026-12-27T10:00:00Z')), '26 Dec');
  assert.equal(dayText('2025-01-05T10:00:00Z', Date.parse('2026-12-27T10:00:00Z')), '5 Jan 2025');
});

test('a take is changed in Takes, the camera recording and voice in Edit, the voice sample in Settings', () => {
  const video = { id: 'cnt_1', title: 'T' };
  assert.equal(elsewhereLink(item({ kind: 'take_video', video })).href, '#/takes/cnt_1');
  assert.equal(elsewhereLink(item({ kind: 'presenter_video', video })).href, '#/edit/cnt_1');
  assert.equal(elsewhereLink(item({ kind: 'voice_ref', video: null })).href, '#/settings');
  assert.equal(elsewhereLink(item({ kind: 'image', video })), null);
});

test('"I looked" is offered only after he had it in front of him', () => {
  const still = item();
  const clip = item({ kind: 'screen_recording', url: '/files/uploads/ast_1.mp4' });
  assert.equal(canSayLooked(still, {}), false);
  assert.equal(canSayLooked(still, { shown: true }), true);
  assert.equal(canSayLooked(clip, { shown: true }), false, 'a recording must be played');
  assert.equal(canSayLooked(clip, { played: true }), true);
  assert.equal(canSayLooked({ ...still, checked: true }, { shown: true }), false);
  assert.equal(canSayLooked({ ...still, missing: true, url: null }, { shown: true }), false);
  assert.equal(canSayLooked(item({ kind: 'image', needsLook: false }), { shown: true }), false);
  assert.equal(previewOf(item({ kind: 'music', url: '/files/uploads/a.M4A' })), 'audio');
});

test('a file changed or gone makes a new list and leaves the old one alone', () => {
  const data = { total: 2, counts: { pictures: 2 }, groups: [{ kind: 'pictures', count: 2, next: null, items: [item(), item({ id: 'ast_2' })] }] };
  const checked = withItem(data, 'ast_2', { checked: true });
  assert.equal(checked.groups[0].items[1].checked, true);
  assert.equal(data.groups[0].items[1].checked, false);
  const gone = withItem(data, 'ast_1', null);
  assert.deepEqual([gone.total, gone.counts.pictures, gone.groups[0].count, gone.groups[0].items.map((i) => i.id)], [1, 1, 1, ['ast_2']]);
  assert.equal(data.counts.pictures, 2);
  const more = withMore(data, { groups: [{ kind: 'pictures', count: 3, next: null, items: [item({ id: 'ast_2' }), item({ id: 'ast_3' })] }] });
  assert.deepEqual(more.groups[0].items.map((i) => i.id), ['ast_1', 'ast_2', 'ast_3']);
});

test('only pictures, screen recordings, AI clips and music can be added', () => {
  assert.deepEqual(kindsOf('Shot.PNG'), ['screenshot', 'image']);
  assert.deepEqual(kindsOf('r.webm'), ['screen_recording', 'ai_video']);
  assert.deepEqual(kindsOf('t.mp3'), ['music']);
  assert.match(fileProblem(file('notes.pdf')), /cannot be added here/);
  assert.match(fileProblem(file('voice.ogg')), /cannot be added here/);
  assert.match(fileProblem(file('a.png', 0)), /is empty/);
  assert.match(fileProblem(file('a.png', MAX_BYTES.image + 1)), /too big: 15 MB. The most for this kind is 15 MB/);
  assert.equal(fileProblem(file('a.mp4', 280e6)), '', 'allowed as an AI clip');
  assert.match(problemsOf({ kind: 'screen_recording', rights: 'owned' }, file('a.mp4', 280e6)).kind, /too big/);
});

test('his own file needs no licence; one that is not his needs both licence and credit', () => {
  const png = file('a.png');
  assert.deepEqual(Object.keys(problemsOf({ kind: '', rights: '' }, png)), ['kind', 'rights']);
  assert.deepEqual(problemsOf({ kind: 'image', rights: 'owned' }, png), {});
  assert.deepEqual(Object.keys(problemsOf({ kind: 'image', rights: 'cc', license: ' ', credit: '' }, png)), ['license', 'credit']);
  assert.deepEqual(problemsOf({ kind: 'image', rights: 'licensed', license: 'bought', credit: 'A. Maker' }, png), {});
  assert.deepEqual(paramsOf({ kind: 'image', rights: 'owned', license: 'old words', credit: 'old' }, png), { kind: 'image', usage_rights: 'owned', filename: 'a.png' });
  assert.deepEqual(paramsOf({ kind: 'image', rights: 'cc', license: ' CC BY 4.0 ', credit: 'A. Maker' }, png), { kind: 'image', usage_rights: 'cc', filename: 'a.png', license: 'CC BY 4.0', attribution: 'A. Maker' });
});

test('an AI clip needs its tool and the rules tick; music needs a place', () => {
  const clip = file('c.mp4');
  assert.deepEqual(Object.keys(problemsOf({ kind: 'ai_video', rights: 'owned' }, clip)), ['generator', 'rules']);
  assert.deepEqual(paramsOf({ kind: 'ai_video', rights: 'owned', generator: 'Flow', rules: true }, clip), { kind: 'ai_video', usage_rights: 'owned', filename: 'c.mp4', rules_ok: '1', generator: 'Flow' });
  const tune = file('t.mp3');
  assert.deepEqual(Object.keys(problemsOf({ kind: 'music', rights: 'owned', youtube: false, instagram: false }, tune)), ['where']);
  assert.equal(paramsOf({ kind: 'music', rights: 'owned', youtube: true, instagram: false }, tune).platforms, 'youtube');
});

test('a pasted picture gets a name that says when', () => {
  assert.deepEqual([sizeText(40), sizeText(52_300), sizeText(2_400_000), sizeText(25e6)], ['1 KB', '52 KB', '2.4 MB', '25 MB']);
  assert.equal(pastedName('image/png', new Date(2026, 11, 27, 9, 5, 7)), 'pasted picture 2026-12-27 09.05.07.png');
  assert.match(pastedName('image/jpeg', new Date(2026, 0, 1)), /\.jpg$/);
});

test('the calls go to the asset routes, and adding sends the file as it is', async () => {
  const calls = [];
  const api = filesApi((...args) => { calls.push(args); return Promise.resolve({}); });
  await api.list({ kind: 'music', q: 'a&b' });
  await api.list();
  await api.remove('ast_1');
  await api.looked('ast_1');
  const body = { name: 'a.png', type: 'image/png' };
  await api.add(body, { kind: 'image', usage_rights: 'owned', filename: 'a b.png' });
  assert.deepEqual(calls.map((c) => [c[0], c[1]]), [
    ['GET', '/api/files?kind=music&q=a%26b'], ['GET', '/api/files'], ['DELETE', '/api/assets/ast_1'], ['POST', '/api/assets/ast_1/privacy-checked'],
    ['POST', '/api/assets?kind=image&usage_rights=owned&filename=a+b.png'],
  ]);
  assert.equal(calls[4][2], body);
  assert.deepEqual(calls[4][3], { raw: true, headers: { 'Content-Type': 'image/png' } });
});

test('a file is named in plain words: the underscores the server puts for spaces are read as spaces', () => {
  assert.equal(nameOf({ name: 'screen_recording_2026-12-27_09.37.mp4' }), 'screen recording 2026-12-27 09.37.mp4');
  assert.equal(nameOf({ name: 'pexels-4242.mp4' }), 'pexels-4242.mp4');
});
