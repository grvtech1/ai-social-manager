// UI3 build order item 2 (upload): the cover generation options on the Post screen (words, badge, topic picture, frames, looks, and new words on
// the same frames). The request is the one the older Cover tab sends to POST /api/renders/:id/covers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coverRequest, coverOptionsView, newRunSince, formOf, LOOKS, FRAMES } from '../public/v5/features/post/cover-options.js';
import { postPage } from '../public/v5/features/post/page.view.js';
import { createCoverMaker } from '../public/v5/features/post/cover-maker.js';
import { postApi } from '../public/v5/features/post/post.api.js';

const form = (over = {}) => ({ line: 'ChatGPT *MISSED* it?', badge: '', prop: '', frames: '3', looks: ['pro', 'blast', 'depth'], same: false, ...over });

test('a valid form becomes the request of the older Cover tab', () => {
  const r = coverRequest(form({ badge: '1 FIX', prop: 'chat', frames: '4', looks: ['blast'] }));
  assert.deepEqual(r, { ok: true, body: { line: 'ChatGPT *MISSED* it?', badge: '1 FIX', prop: 'chat', frames: 4, looks: ['blast'] } });
});

test('new words on the same frames send the run to reuse, only when the newest covers can be reused', () => {
  assert.deepEqual(coverRequest(form({ same: true }), { reusableRun: 'run-7' }).body.from, 'run-7');
  assert.equal(coverRequest(form({ same: true }), { reusableRun: null }).body.from, undefined);
  assert.equal(coverRequest(form({ same: false }), { reusableRun: 'run-7' }).body.from, undefined);
});

test('each mistake gets one plain sentence and nothing is sent', () => {
  assert.match(coverRequest(form({ line: '   ' })).error, /Write the words/);
  assert.match(coverRequest(form({ looks: [] })).error, /Pick at least one look/);
  assert.match(coverRequest(form({ looks: ['pro', 'not-a-look'] })).error, /Pick at least one look/);
  assert.match(coverRequest(form({ badge: '123456789012345' })).error, /14 letters/);
  assert.match(coverRequest(form({ frames: '9' })).error, /2, 3 or 4/);
  assert.equal(coverRequest(form({ line: '' })).ok, false);
});

test('the form shows the last covers\' words, badge and picture, all looks ticked, and the reuse box only when it can be used', () => {
  const latest = { run: 'run-7', line: 'Old words', badge: '2 FIX', prop: 'lock', reusable: true };
  const markup = String(coverOptionsView({ line: 'Fallback', latest }));
  assert.match(markup, /<details class="cvopt">/);
  assert.match(markup, /name="line"[^>]*value="Old words"/);
  assert.match(markup, /name="badge"[^>]*value="2 FIX"/);
  assert.match(markup, /<option value="lock" selected>/);
  assert.equal([...markup.matchAll(/name="look"[^>]* checked/g)].length, Object.keys(LOOKS).length);
  assert.match(markup, /name="same" checked/);
  assert.match(markup, /<option value="3" selected>/);
  assert.match(markup, /id="cvo-frames" name="frames" disabled>/, 'frames do not apply while the same frames are ticked');
  assert.deepEqual(FRAMES, [2, 3, 4]);
  const none = String(coverOptionsView({ line: 'Fallback', latest: null }));
  assert.match(none, /name="line"[^>]*value="Fallback"/);
  assert.doesNotMatch(none, /name="same"/);
  assert.doesNotMatch(none, /name="frames" disabled/);
  assert.doesNotMatch(String(coverOptionsView({ line: 'x', latest: { ...latest, reusable: false } })), /name="same"/);
});

test('what he typed in the words is escaped, never markup', () => {
  const markup = String(coverOptionsView({ line: '"><script>alert(1)</script>', latest: null }));
  assert.doesNotMatch(markup, /<script>/);
});

test('new covers are found when the newest set is another one than before the press', () => {
  const answer = (run) => ({ runs: [{ run, candidates: [{ id: 'a', url: '/files/x.png' }] }] });
  assert.equal(newRunSince(answer('run-8'), 'run-7'), true);
  assert.equal(newRunSince(answer('run-7'), 'run-7'), false, 'the old covers are not the new ones');
  assert.equal(newRunSince(answer('run-1'), null), true, 'a video with no covers: the first set');
  assert.equal(newRunSince({ runs: [] }, null), false);
  assert.equal(newRunSince(null, null), false);
});

test('the covers job is asked with the options, and with only the words when there are none (the first Make covers button)', async () => {
  const sent = [];
  const api = async (method, path, body) => { sent.push({ method, path, body }); return {}; };
  await postApi(api).makeCovers('rnd1', 'Words');
  await postApi(api).makeCovers('rnd1', 'Words', { badge: '1 FIX', frames: 2, looks: ['pro'] });
  assert.deepEqual(sent.map((s) => [s.method, s.path]), [['POST', '/api/renders/rnd1/covers'], ['POST', '/api/renders/rnd1/covers']]);
  assert.deepEqual(sent[0].body, { line: 'Words' });
  assert.deepEqual(sent[1].body, { line: 'Words', badge: '1 FIX', frames: 2, looks: ['pro'] });
});

test('the cover maker hands the options to the request, and a second press while it works sends nothing', async () => {
  const asked = [];
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const maker = createCoverMaker({ request: async (opts) => { asked.push(opts); await slow; }, found: async () => false, onChange: () => {}, timers: { set: () => 1, clear: () => {}, now: () => 0 } });
  const first = maker.click({ badge: 'X' });
  await maker.click({ badge: 'Y' });
  release();
  await first;
  assert.deepEqual(asked, [{ badge: 'X' }]);
  maker.stop();
});

test('the Post screen has the options box, waits for a new set, and keeps the choice of cover as it is', () => {
  const route = readFileSync(new URL('../public/v5/features/post/post.route.js', import.meta.url), 'utf8');
  assert.match(String(postPage()), /id="p-cover-opts"/);
  assert.match(route, /newRunSince\(/);
  assert.match(route, /make-opts/);
  assert.match(route, /el\.name === 'same'/);
});

test('covers still being made: the refusal is shown in his words, the old covers are not taken for the answer, and he can try again', async () => {
  const seen = [];
  const refusal = Object.assign(new Error('Covers are still being made for this video.'), { status: 409, hint: 'Wait until they are ready, then try again with the new words or look.' });
  const maker = createCoverMaker({ request: async () => { throw refusal; }, found: async () => true, onChange: (s) => seen.push(s), timers: { set: () => 1, clear: () => {}, now: () => 0 } });
  await maker.click({ badge: 'X' });
  assert.equal(maker.making, false);
  assert.match(seen.at(-1).error, /Covers are still being made for this video\. Wait until they are ready/);
  await maker.click({ badge: 'X' }); // the button works again
  assert.equal(seen.filter((s) => s.making).length, 2);
});

test('words typed while the first covers are made survive the rebuild of the box', () => {
  const typed = { line: 'My new words', badge: '3 CHECKS', prop: 'robot', frames: '4', looks: ['blast'], same: false };
  const markup = String(coverOptionsView({ line: 'Fallback', latest: { run: 'r1', line: 'Old', badge: '', prop: '', reusable: true }, typed }));
  assert.match(markup, /name="line"[^>]*value="My new words"/);
  assert.match(markup, /name="badge"[^>]*value="3 CHECKS"/);
  assert.match(markup, /<option value="robot" selected>/);
  assert.match(markup, /<option value="4" selected>/);
  assert.equal([...markup.matchAll(/name="look"[^>]* checked/g)].length, 1);
  assert.match(markup, /name="look" value="blast" checked/);
  assert.doesNotMatch(markup, /name="same" checked/, 'he unticked it: it stays unticked');
  assert.doesNotMatch(markup, /name="frames" disabled/, 'same frames are off, so the number applies');
});

test('formOf reads the box as it is, and nothing from an empty box', () => {
  const field = (v) => ({ value: v });
  const els = { line: field('A'), badge: field('B'), prop: field('lock'), frames: field('2'), same: { checked: false } };
  const root = { querySelector: (sel) => els[/name=(\w+)/.exec(sel)?.[1]] ?? null, querySelectorAll: () => [{ value: 'pro' }, { value: 'depth' }] };
  assert.deepEqual(formOf(root), { line: 'A', badge: 'B', prop: 'lock', frames: '2', looks: ['pro', 'depth'], same: false });
  const noSame = { ...els }; delete noSame.same;
  assert.equal('same' in formOf({ ...root, querySelector: (sel) => noSame[/name=(\w+)/.exec(sel)?.[1]] ?? null }), false, 'no box for it yet: it starts ticked when it appears');
  assert.equal(formOf({ querySelector: () => null, querySelectorAll: () => [] }), null);
});
