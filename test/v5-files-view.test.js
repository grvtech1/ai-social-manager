// UI3 "Your files": the drawer and the lifted-out file as HTML (no DOM). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dividersView, drawerView } from '../public/v5/features/files/files.view.js';
import { detailBodyView, previewView } from '../public/v5/features/files/detail.view.js';
import { addFormView } from '../public/v5/features/files/add.view.js';
import { GROUP_ORDER } from '../public/v5/features/files/files.model.js';
import { filesLink, recordingsLink } from '../public/v5/features/files/way-in.view.js';
import { soundPanel } from '../public/v5/features/edit/sound.view.js';

const item = (patch = {}) => ({ id: 'ast_1', kind: 'image', name: 'Blue kettle.png', addedAt: '2026-12-26T10:00:00Z', seconds: null, rights: 'owned', license: '', credit: '', needsLook: false, checked: false, missing: false, url: '/files/uploads/ast_1.png', video: null, usedIn: [], canDelete: true, ...patch });
const one = (kind, items) => ({ total: items.length, counts: { [kind]: items.length }, groups: [{ kind, count: items.length, next: null, items }] });
const UI = { played: false, shown: false, asking: false, busy: '', problem: '' };
const str = (v) => String(v);

test('each kind is drawn as its own shape', () => {
  const shapes = { takes: 'tape', screens: 'screen', pictures: 'photo', pages: 'page', clips: 'film', music: 'cassette' };
  for (const group of GROUP_ORDER) {
    const out = str(drawerView(one(group, [item()]), { kind: group, q: '' }));
    assert.match(out, new RegExp(`class="fl-item ${shapes[group]} is-image"`), group);
    assert.match(out, /Blue kettle\.png/);
    assert.match(out, /not used yet/);
    assert.doesNotMatch(out, /style=/);
  }
});

test('a missing file and a file not looked at are stamped', () => {
  const gone = str(drawerView(one('pictures', [item({ missing: true, url: null })]), { kind: '', q: '' }));
  assert.match(gone, /fl-item photo is-image gone/);
  assert.match(gone, /Missing/);
  assert.doesNotMatch(gone, /<img/);
  assert.match(str(drawerView(one('music', [item({ kind: 'music', missing: true, url: null })]), { kind: '', q: '' })), /fl-stamp bad">Missing/);
  assert.match(str(drawerView(one('pictures', [item({ needsLook: true })]), { kind: '', q: '' })), /Look first/);
  assert.match(str(drawerView(one('pictures', [item({ rights: '' })]), { kind: '', q: '' })), /not recorded/);
});

test('names are escaped', () => {
  const out = str(drawerView(one('pictures', [item({ name: '<img onerror=x>' })]), { kind: '', q: '' }));
  assert.doesNotMatch(out, /<img onerror/);
});

test('"See all" for a kind with more, "Show more" inside a kind, and words for nothing found', () => {
  const data = { total: 30, counts: { pictures: 30 }, groups: [{ kind: 'pictures', count: 30, next: 'x|y', items: [item()] }] };
  assert.match(str(drawerView(data, { kind: '', q: '' })), /href="#\/files\?kind=pictures"[^>]*>See all 30/);
  assert.match(str(drawerView(data, { kind: 'pictures', q: '' })), /Show more \(29 left\)/);
  assert.match(str(drawerView({ total: 0, counts: {}, groups: [] }, { kind: '', q: 'zzz' })), /No file matches “zzz”/);
  assert.match(str(drawerView({ total: 0, counts: {}, groups: [] }, { kind: '', q: '' })), /No files yet/);
});

test('the dividers show every kind with its count and mark the open one', () => {
  const out = str(dividersView({ takes: 2, screens: 0, pictures: 1, pages: 0, clips: 0, music: 0 }, { kind: 'takes', q: '' }));
  assert.match(out, />All <b>3<\/b>/);
  assert.match(out, /aria-current="page">Takes and voice <b>2<\/b>/);
  assert.equal(out.match(/<a /g).length, 7);
});

test('a used file says where with links and offers no delete', () => {
  const out = str(detailBodyView(item({ canDelete: false, usedIn: [{ type: 'video', id: 'cnt_1', title: 'First', now: true }] }), UI));
  assert.match(out, /href="#\/edit\/cnt_1">Video: First/);
  assert.match(out, /It is used, so it cannot be deleted/);
  assert.doesNotMatch(out, /data-act="ask-delete"|data-act="delete"/);
});

test('an unused picture is deleted in two presses, the second naming it', () => {
  assert.match(str(detailBodyView(item(), UI)), /data-act="ask-delete"/);
  assert.doesNotMatch(str(detailBodyView(item(), UI)), /data-act="delete"/);
  const asking = str(detailBodyView(item(), { ...UI, asking: true }));
  assert.match(asking, /Delete “Blue kettle\.png” from this laptop\? This cannot be undone\./);
  assert.match(asking, /data-act="delete"[^>]*>Delete Blue kettle\.png</);
  assert.match(asking, /data-act="keep"/);
});

test('a take is only shown, with the way to Takes', () => {
  const out = str(detailBodyView(item({ kind: 'take_video', canDelete: false, video: { id: 'cnt_1', title: 'T' }, url: '/files/a.mp4' }), UI));
  assert.match(out, /href="#\/takes\/cnt_1">Open in Takes/);
  assert.doesNotMatch(out, /ask-delete/);
});

test('"I looked" waits until it was played, and says so', () => {
  const clip = item({ kind: 'screen_recording', needsLook: true, url: '/files/a.mp4' });
  assert.match(str(detailBodyView(clip, UI)), /aria-disabled="true">I looked: nothing private shows/);
  assert.match(str(detailBodyView(clip, UI)), /Press play and watch it first/);
  assert.doesNotMatch(str(detailBodyView(clip, { ...UI, played: true })), /aria-disabled|Press play/);
  assert.match(str(detailBodyView({ ...clip, checked: true }, UI)), /You said it shows nothing private/);
  assert.match(str(previewView(clip)), /<video [^>]*controls/);
});

test('whose it is, licence and credit are shown', () => {
  const out = str(detailBodyView(item({ rights: 'cc', license: 'CC BY 4.0', credit: 'A. Maker' }), UI));
  assert.match(out, /Free licence, with credit/);
  assert.match(out, /CC BY 4\.0/);
  assert.match(out, /A\. Maker/);
  assert.match(str(detailBodyView(item({ rights: '' }), UI)), /cannot go into a video/);
});

test('the form asks what and whose, and chooses nothing for him except where only one answer is possible', () => {
  const png = str(addFormView({ file: { name: 'a.png', size: 100 } }, 'blob:x'));
  assert.doesNotMatch(png, /name="kind" value="[a-z_]+" checked/);
  assert.doesNotMatch(png, /name="rights" value="[a-z]+" checked/);
  assert.match(png, /sent out only if a video that uses it is made in the cloud/);
  assert.match(str(addFormView({ file: { name: 'a.png', size: 100 }, pasted: true }, 'blob:x')), /value="screenshot" checked/);
  assert.match(str(addFormView({ file: { name: 't.mp3', size: 100 } }, 'blob:x')), /value="music" checked/);
  assert.match(str(addFormView({ file: { name: 'a.png', size: 100 } }, 'blob:x', { i: 1, n: 3 })), /File 1 of 3/);
});

test('the ways in: Home, the tunes on Edit, a shot that plays his recording', () => {
  assert.match(str(filesLink()), /href="#\/files"/);
  assert.match(str(recordingsLink()), /href="#\/files\?kind=screens"/);
  assert.match(str(soundPanel({ tunes: [], mix: { voice: 0, music: -18, sfx: 0 }, on: { music: false, sfx: false } })), /href="#\/files\?kind=music">Add or remove tunes in Your files/);
});

test('on Home the line is its own, under the week and not inside its head (there it lay over the Calendar link)', () => {
  assert.match(str(filesLink()), /^<p class="fl-wayin">/);
  const route = fs.readFileSync('public/v5/features/home/home.route.js', 'utf8');
  assert.match(route, /id="week-slot"><\/div>\$\{filesLink\(\)\}/);
  assert.doesNotMatch(route, /calendarLink\(\)\}\$\{filesLink/);
});
