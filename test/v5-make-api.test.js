// App v5 P1D (PR D4): the Make screen's calls on a fake `api` (method, path, body) and the answer -> state (make.data.js):
// the right paths and bodies, ids encoded, Undo names the video, soft estimates and preflight, last good state kept on a
// bad poll, frames only from this app's folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadMake, makeApi, plainError } from '../public/v5/features/make/make.api.js';
import { fromMake, nextState, mediaPath, estimatesOf } from '../public/v5/features/make/make.data.js';
import { timelineView } from '../public/v5/features/edit/timeline.view.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));

/** A fake transport: answers by "METHOD path", records every call; an Error answer is thrown. */
function fakeApi(answers) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const a = answers[`${method} ${path}`];
    if (a instanceof Error) throw a;
    if (a === undefined) throw Object.assign(new Error('Not found'), { status: 404 });
    return structuredClone(a);
  };
  return { api, calls };
}

const ID = FIX.contentId;

test('loadMake reads the make answer, the estimates and the preflight', async () => {
  const { api, calls } = fakeApi({ [`GET /api/content/${ID}/make`]: FIX.make, [`GET /api/content/${ID}/looks/estimates`]: FIX.estimates, 'GET /api/preflight': FIX.preflight });
  const got = await loadMake(api, ID);
  assert.equal(got.make.lines.length, 8);
  assert.equal(got.estimates.totals.remainingMinutes, 4);
  assert.deepEqual(got.preflight, { checks: [] });
  assert.equal(calls.length, 3);
});

test('loadMake: failed estimates and preflight are null (no time shown, "Could not check this PC"); a failed make throws', async () => {
  const down = Object.assign(new Error('down'), { status: 503 });
  const { api } = fakeApi({ [`GET /api/content/${ID}/make`]: FIX.make, [`GET /api/content/${ID}/looks/estimates`]: down, 'GET /api/preflight': down });
  const got = await loadMake(api, ID);
  assert.equal(got.estimates, null);
  assert.equal(got.preflight, null);
  const state = fromMake(got.make, got);
  assert.equal(state.estimates.loaded, false);
  assert.equal(state.pc.checked, false);
  const { api: bad } = fakeApi({});
  await assert.rejects(loadMake(bad, ID), /Not found/);
});

test('Mix and One look send the mode, the look and every line\'s rev', async () => {
  const { api, calls } = fakeApi({ [`POST /api/content/${ID}/looks/mix`]: FIX.mixAnswer });
  const calls$ = makeApi(api);
  const state = fromMake(FIX.make);
  const got = await calls$.mix(ID, { mode: 'mix', lines: state.lines });
  assert.equal(got.pickId, 'pck_fixture00000002');
  assert.deepEqual(calls[0].body, { mode: 'mix', revs: { l1: 2, l2: 2, l3: 2, l4: 2, l5: 3, l6: 2, l7: 2, l8: 2 } });
  await calls$.mix(ID, { mode: 'one', look: 'text', lines: state.lines.slice(0, 1) });
  assert.deepEqual(calls[1].body, { mode: 'one', look: 'text', revs: { l1: 2 } });
  await assert.rejects(calls$.mix(ID, { mode: 'one' }), /needs a look/);
  await assert.rejects(calls$.mix(ID, { mode: 'all' }), /unknown mode/);
  assert.equal(calls.length, 2, 'a bad request never reaches the server');
});

test('remake, setLook, plan, undo and waveform use their paths; ids are encoded; Undo names the video', async () => {
  const odd = 'a b&c';
  const answers = {
    [`POST /api/content/${encodeURIComponent(odd)}/shots/l4/remake`]: { shot: { lineId: 'l4', look: '3d', state: 'queued', position: 2, ahead: [] }, job: 'job_1' },
    [`PUT /api/content/${encodeURIComponent(odd)}/looks/l4`]: { line: { lineId: 'l4', look: 'screen', rev: 3 } },
    [`POST /api/content/${encodeURIComponent(odd)}/looks/plan`]: { planned: 2, pickId: 'pck_p' },
    [`POST /api/ai-picks/pck_1/undo?content=${encodeURIComponent(odd)}`]: { restored: 8, kept: ['sc_1'] },
    'GET /api/assets/ast_v/waveform': FIX.waveform,
  };
  const { api, calls } = fakeApi(answers);
  const c = makeApi(api);
  assert.equal((await c.remake(odd, 'l4')).shot.state, 'queued');
  assert.deepEqual(calls.at(-1).body, {});
  await c.remake(odd, 'l4', '3d');
  assert.deepEqual(calls.at(-1).body, { look: '3d' });
  assert.equal((await c.setLook(odd, 'l4', 'screen', 2)).line.rev, 3);
  assert.deepEqual(calls.at(-1).body, { look: 'screen', rev: 2 });
  assert.equal((await c.plan(odd)).planned, 2);
  assert.deepEqual(calls.at(-1).body, {});
  assert.deepEqual(await c.undo(odd, 'pck_1'), { restored: 8, kept: ['sc_1'] });
  assert.deepEqual(calls.at(-1).body, {});
  assert.equal((await c.waveform('ast_v')).peaks.length, FIX.waveform.peaks.length);
});

test('plainError gives the server\'s message and hint, or a plain fallback', () => {
  assert.equal(plainError(Object.assign(new Error('That look cannot be made now.'), { hint: 'Plug in the D: drive.' })), 'That look cannot be made now. Plug in the D: drive.');
  assert.equal(plainError(new Error('  ')), 'Something went wrong.');
  assert.equal(plainError(null), 'Something went wrong.');
});

test('nextState keeps the last good state when a poll answer is broken', () => {
  const good = fromMake(FIX.make);
  assert.equal(nextState(good, null), good);
  assert.equal(nextState(good, { nonsense: true }), good);
  const fresh = nextState(good, FIX.make);
  assert.notEqual(fresh, good);
  assert.equal(fresh.lines.length, 8);
  assert.equal(nextState(null, null).ok, false);
});

test('mediaPath: the two media folders and only the exact media routes (a take still, a shot preview), nothing else under /api/', () => {
  for (const good of ['/v5/looks/face.jpg', '/files/assets/a1/voice.mp3', '/api/takes/ast_1/frame?t=2.5', '/api/takes/ast_1/frame?t=3', '/api/content/x/shots/l1/preview?look=3d', '/api/content/cnt_1/shots/l-8/preview?look=riso']) assert.equal(mediaPath(good), good, good);
  const bad = [
    'https://evil.example/a.jpg', '//evil/a.jpg', '/v5/looks/../../app.db', '/etc/passwd', 'javascript:alert(1)', '/v5/looks/%2e%2e/x', null, 42,
    '/api/content/x/make', '/api/content/x/looks/mix', '/api/content/x/shots/l1/remake', '/api/content/x/shots/l1/preview', '/api/content/x/shots/l1/preview?look=nope',
    '/api/content/x/shots/l1/preview?look=3d&x=1', '/api/takes/ast_1/frame', '/api/takes/ast_1/frame?t=-1', '/api/takes/ast_1/delete', '/api/takes/a/b/frame?t=1', '/api/settings',
  ];
  for (const b of bad) assert.equal(mediaPath(b), null, String(b));
});

test('mediaPath takes the take stills exactly as the app builds them (the Edit timeline\'s r1 times, Studio\'s toFixed(2))', () => {
  const strip = String(timelineView({ doc: { inserts: [], effects: [], cutRanges: [], lines: [], words: [] }, seconds: 31.7, takeId: 'ast_take01' }));
  const urls = [...strip.matchAll(/src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  assert.equal(urls.length, 12);
  for (const u of urls) assert.equal(mediaPath(u), u, u);
  assert.ok(urls.includes('/api/takes/ast_take01/frame?t=1.3'));
  assert.equal(mediaPath('/api/takes/ast_take01/frame?t=15.85'), '/api/takes/ast_take01/frame?t=15.85', 'public/js/views/studio-takes.js: toFixed(2)');
  for (const bad of ['/api/takes/ast_take01/frame?t=1e3', '/api/takes/ast_take01/frame?t=.5', '/api/takes/ast_take01/frame?t=1.2345', '/api/takes/ast_take01/frame?t=NaN']) assert.equal(mediaPath(bad), null, bad);
});

test('estimatesOf keeps 0 minutes left (nothing left to make) apart from null (no history yet)', () => {
  const zero = estimatesOf({ ...structuredClone(FIX.estimates), totals: { remainingMinutes: 0, unknownShots: 0 } });
  assert.equal(zero.totals.remainingMinutes, 0);
  const none = estimatesOf({ ...structuredClone(FIX.estimates), totals: { remainingMinutes: null, unknownShots: 2 } });
  assert.equal(none.totals.remainingMinutes, null);
  for (const bad of [-1, 2.5, '3']) assert.equal(estimatesOf({ ...structuredClone(FIX.estimates), totals: { remainingMinutes: bad } }).totals.remainingMinutes, null, String(bad));
});

test('the fixture\'s catalog tags are the server\'s CSS classes; the screen still builds its catalog from Home\'s looks', () => {
  assert.deepEqual(FIX.make.looks.map((l) => l.tag), ['t-face', 't-3d', 't-scr', 't-riso', 't-clip', 't-text']);
  assert.deepEqual(fromMake(FIX.make).looks.map((l) => [l.tag, l.label]), [['t-face', 'Your face'], ['t-3d', '3D'], ['t-scr', 'Real screen'], ['t-riso', 'Paper drawing'], ['t-clip', 'AI clip'], ['t-text', 'Text card']]);
});

test('fromMake drops a line or shot whose id is not a plain short id, so an id never reaches a selector or an address', () => {
  const m = structuredClone(FIX.make);
  m.lines[1].lineId = 'l2"] , [x';
  m.lines[2].lineId = 'x'.repeat(81);
  m.shots[0].lineId = 'bad id';
  const s = fromMake(m);
  assert.deepEqual(s.lines.map((l) => l.lineId), ['l1', 'l4', 'l5', 'l6', 'l7', 'l8']);
  assert.equal(s.shots.some((x) => x.lineId === 'bad id'), false);
});

test('fromMake: frames only from this app\'s folders; damaged parts become empty or "not checked"', () => {
  const m = structuredClone(FIX.make);
  m.lines[0].frame.url = 'https://evil.example/a.jpg';
  m.shots[0].previewUrl = '/files/../secret';
  m.lines[1].look = 'violet-look';
  delete m.availability['3d'];
  m.shots.push({ lineId: 'l2', look: 'nope', state: 'ready' });
  const s = fromMake(m);
  assert.equal(s.lines[0].frame.url, null);
  assert.equal(s.shots[0].previewUrl, null);
  assert.equal(s.lines[1].look, null);
  assert.equal(s.availability['3d'].available, null);
  assert.equal(s.shots.length, 8);
  const empty = fromMake(undefined);
  assert.equal(empty.ok, false);
  assert.equal(empty.lines.length, 0);
  assert.equal(empty.state, 'no_lines');
});

test('fromMake: the state is frozen, and the answer is not changed', () => {
  const answer = structuredClone(FIX.make);
  const before = JSON.stringify(answer);
  const s = fromMake(answer, { estimates: FIX.estimates });
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.lines) && Object.isFrozen(s.lines[0]) && Object.isFrozen(s.availability['3d']));
  assert.equal(JSON.stringify(answer), before);
});
