// App v5 (UI3 Settings B3 fix round): what the Series list card does, with no DOM (stand-in app, no network). The rules: nothing is sent while the page only
// opens; one request at a time; a save sends ONE request with only { series }, then the list is read again and the message says what THAT read shows;
// a refusal names the item by its place and its name, in plain words; a list with a problem or no change sends nothing; a phone sends nothing; a late
// answer after the page was left draws nothing; add and remove change the draft only, and Remove asks first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeriesController } from '../public/v5/features/settings/series.ctl.js';
import { series as S } from '../public/v5/strings/en.series.js';
import { defaultSettings } from '../src/core/settings.js';

const T = { timeout: 10000 };
const HOSTILE = '"><img src=x onerror=alert(1)>';
const SAVED = () => structuredClone(defaultSettings().series);
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 6; i += 1) await tick(); };
const refused = (problems, code = 'validation_failed') => Object.assign(new Error('Series 1: x'), { code, status: 422, problems });
const coded = (code, status = 403) => Object.assign(new Error('server words that must never be shown: C:\\secret\\token'), { code, status });

/** A stand-in app: it keeps `series`, answers GET /api/settings like the app, applies a PUT of { series } (replacing the list), and can be told to fail, hold or lie. */
function standIn({ series = SAVED(), phone = false, blocked = false, fail = null, hold = null, readFail = false, keep = null } = {}) {
  const app = { series: structuredClone(series), reads: 0 };
  const calls = [];
  const flags = { phone, blocked, readFail };
  const request = async (method, path, body) => {
    calls.push([method, path, structuredClone(body)]);
    if (method === 'GET' && path === '/api/settings') {
      if (flags.readFail) throw coded(flags.readFail === true ? 'offline' : flags.readFail);
      app.reads += 1;
      return { settings: { series: structuredClone(app.series), backup: { keep: 9 } }, brandMemory: {} };
    }
    if (hold) await hold.promise;
    if (fail) { const failure = fail(body); if (failure) throw failure; }
    if (method === 'PUT' && path === '/api/settings') { app.series = structuredClone(keep ? keep(body.series) : body.series); return { ok: true }; }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const phoneCalls = [];
  const ctl = createSeriesController({ request, initial: app.series, phone: () => flags.phone, onPhone: () => { flags.phone = true; phoneCalls.push('phone'); }, blocked: () => flags.blocked });
  const seen = [];
  ctl.subscribe((s) => seen.push(s));
  return { ctl, app, calls, flags, seen, phoneCalls, puts: () => calls.filter(([m]) => m === 'PUT'), gets: () => calls.filter(([m]) => m === 'GET') };
}
const itemOf = (ctl, n) => ctl.state().draft[n];
const typeInto = (ctl, n, field, value) => ctl.edit(itemOf(ctl, n).uid, field, value);

test('opening sends nothing: the list comes from what the page already read, the draft is the saved list, and nothing is unsaved', () => {
  const s = standIn();
  assert.deepEqual(s.calls, []);
  const state = s.ctl.state();
  assert.equal(state.status, 'ready');
  assert.equal(state.saved.length, SAVED().length);
  assert.equal(state.draft.length, SAVED().length);
  assert.equal(s.ctl.dirty(), false);
  assert.equal(state.busy, false);
  assert.equal(state.confirm, null);
  assert.equal(state.message, null);
  assert.ok(Object.isFrozen(state) && Object.isFrozen(state.draft) && Object.isFrozen(state.draft[0]));
  assert.equal(new Set(state.draft.map((d) => d.uid)).size, state.draft.length, 'every item has its own name for the page');
});

test('a list the page could not read (damaged or missing) is "not known": no draft, nothing to save, and Try again reads it once', async () => {
  for (const initial of [undefined, null, 'x', [], [{ id: 5 }]]) {
    const calls = [];
    const ctl = createSeriesController({ request: async (m, p, b) => { calls.push([m, p, b]); return { settings: { series: SAVED() } }; }, initial });
    assert.equal(ctl.state().status, 'failed', JSON.stringify(initial));
    assert.equal(ctl.state().kind, 'unread');
    assert.deepEqual(ctl.state().draft, []);
    assert.deepEqual(calls, []);
    await ctl.save();
    ctl.add();
    assert.deepEqual(calls, [], 'nothing is sent or changed for a list that is not known');
    assert.equal(ctl.state().draft.length, 0);
    await ctl.load();
    assert.deepEqual(calls, [['GET', '/api/settings', undefined]]);
    assert.equal(ctl.state().status, 'ready');
    assert.equal(ctl.state().draft.length, SAVED().length);
  }
});

test('a failed read says so plainly; the controller never keeps a half list', { ...T }, async () => {
  const s = standIn();
  const ctl = createSeriesController({ request: async () => { throw coded('offline'); }, initial: null });
  await ctl.load();
  assert.equal(ctl.state().status, 'failed');
  assert.equal(ctl.state().kind, 'offline');
  assert.deepEqual(ctl.state().draft, []);
  assert.equal(s.calls.length, 0);
});

test('typing changes the draft without drawing again (no notice), marks the list unsaved, and the first change after a message clears it', () => {
  const s = standIn();
  const before = s.seen.length;
  typeInto(s.ctl, 0, 'name', 'A new name');
  typeInto(s.ctl, 0, 'durationSeconds', '55');
  typeInto(s.ctl, 1, 'needsDemo', true);
  typeInto(s.ctl, 2, 'pillar', 'experiment');
  typeInto(s.ctl, 2, 'format', 'x');
  assert.equal(s.seen.length, before, 'typing does not notify: the boxes being typed in are never drawn again');
  assert.equal(s.ctl.dirty(), true);
  assert.equal(itemOf(s.ctl, 0).name, 'A new name');
  assert.equal(itemOf(s.ctl, 0).durationSeconds, '55');
  assert.equal(itemOf(s.ctl, 1).needsDemo, true);
  assert.ok(Object.isFrozen(itemOf(s.ctl, 0)), 'an edit makes a new item; the old one is never changed');
  assert.equal(s.ctl.state().rev, 0, 'the list does not need to be drawn again for typing');
  typeInto(s.ctl, 0, 'name', SAVED()[0].name);
  typeInto(s.ctl, 0, 'durationSeconds', String(SAVED()[0].durationSeconds));
  typeInto(s.ctl, 1, 'needsDemo', SAVED()[1].needsDemo);
  typeInto(s.ctl, 2, 'pillar', SAVED()[2].pillar);
  typeInto(s.ctl, 2, 'format', SAVED()[2].format);
  assert.equal(s.ctl.dirty(), false, 'typing the saved values back is no change');
});

test('"needs a demo" is on only for exactly true: text such as "false", the number 1 or nothing never switches it on', () => {
  const s = standIn();
  const uid = itemOf(s.ctl, 0).uid;
  const was = itemOf(s.ctl, 0).needsDemo;
  assert.equal(was, false, 'the stand-in list holds a series that needs no demo');
  for (const odd of ['true', 'false', 1, 'on', {}, [], null, undefined]) {
    s.ctl.edit(uid, 'needsDemo', odd);
    assert.equal(itemOf(s.ctl, 0).needsDemo, false, String(odd));
  }
  s.ctl.edit(uid, 'needsDemo', true);
  assert.equal(itemOf(s.ctl, 0).needsDemo, true);
  s.ctl.edit(uid, 'needsDemo', 'false');
  assert.equal(itemOf(s.ctl, 0).needsDemo, false, 'anything that is not true switches it off');
});

test('an edit of something that is not an item or not a field changes nothing (a prototype word, an unknown name, a name of another item)', () => {
  const s = standIn();
  const draft = s.ctl.state().draft;
  for (const [uid, field] of [['nope', 'name'], [itemOf(s.ctl, 0).uid, '__proto__'], [itemOf(s.ctl, 0).uid, 'constructor'], [itemOf(s.ctl, 0).uid, 'uid'], [itemOf(s.ctl, 0).uid, 'toString'], ['__proto__', 'name'], [undefined, 'name'], [5, 'name']]) {
    s.ctl.edit(uid, field, 'zzz');
  }
  assert.equal(s.ctl.state().draft, draft, 'the very same draft');
  assert.equal(s.ctl.dirty(), false);
  assert.equal(Object.prototype.polluted, undefined);
});

test('Add puts one empty series at the end (the draft only), puts focus on its code, and says so; at 20 it adds nothing and says why', () => {
  const s = standIn();
  s.ctl.add();
  const state = s.ctl.state();
  assert.equal(state.draft.length, SAVED().length + 1);
  assert.deepEqual({ ...state.draft.at(-1), uid: null }, { uid: null, id: '', name: '', pillar: 'tutorial', format: '', durationSeconds: '40', needsDemo: false });
  assert.deepEqual(state.focus, { uid: state.draft.at(-1).uid, field: 'id' });
  assert.equal(state.rev, 1, 'the list is drawn again');
  assert.equal(state.message.kind, 'added');
  assert.equal(state.message.text, `Series ${SAVED().length + 1} added at the end of the list. It is kept when you press Save series.`);
  assert.equal(s.ctl.dirty(), true);
  assert.deepEqual(s.calls, [], 'adding sends nothing');
  while (s.ctl.state().draft.length < 20) s.ctl.add();
  const full = s.ctl.state();
  s.ctl.add();
  assert.equal(s.ctl.state().draft, full.draft, 'the twenty-first is not added');
  assert.equal(s.ctl.state().message.kind, 'atMost');
  assert.equal(s.ctl.state().message.text, 'The list can hold at most 20 series.');
});

test('Remove asks first (a question about that series), Cancel closes it, Confirm takes it off the draft only, and nothing is sent', () => {
  const s = standIn();
  const target = itemOf(s.ctl, 2);
  s.ctl.askRemove(target.uid);
  assert.deepEqual(s.ctl.state().confirm, { uid: target.uid });
  assert.equal(s.ctl.state().draft.length, SAVED().length, 'asking changes nothing');
  s.ctl.cancel();
  assert.equal(s.ctl.state().confirm, null);
  assert.equal(s.ctl.state().draft.length, SAVED().length);
  s.ctl.confirmRemove();
  assert.equal(s.ctl.state().draft.length, SAVED().length, 'a confirm with no question open removes nothing');
  s.ctl.askRemove(target.uid);
  s.ctl.confirmRemove();
  const state = s.ctl.state();
  assert.equal(state.draft.length, SAVED().length - 1);
  assert.ok(!state.draft.some((d) => d.uid === target.uid));
  assert.equal(state.confirm, null);
  assert.equal(state.rev, 1);
  assert.deepEqual(state.focus, { uid: null, field: 'add' });
  assert.equal(state.message.kind, 'removed');
  assert.match(state.message.text, /^Series 3 \("AI News: What Actually Changed\?"\) removed from the list\. It is gone for good when you press Save series\.$/);
  s.ctl.confirmRemove();
  assert.equal(s.ctl.state().draft.length, SAVED().length - 1, 'a second confirm (a double click) removes nothing more');
  assert.deepEqual(s.calls, []);
  assert.equal(s.ctl.dirty(), true);
});

test('Remove of a series that is not on the list asks nothing; the last series cannot be removed (the app wants at least one)', () => {
  const s = standIn({ series: SAVED().slice(0, 1) });
  s.ctl.askRemove('nope');
  s.ctl.askRemove(undefined);
  s.ctl.askRemove('__proto__');
  assert.equal(s.ctl.state().confirm, null);
  s.ctl.askRemove(itemOf(s.ctl, 0).uid);
  assert.equal(s.ctl.state().confirm, null);
  assert.equal(s.ctl.state().message.kind, 'atLeast');
  assert.equal(s.ctl.state().message.text, 'The list needs at least 1 series.');
  assert.equal(s.ctl.state().draft.length, 1);
});

test('Discard changes puts the saved list back (and closes a question that was open); with the draft untouched it still says so, and sends nothing', () => {
  const s = standIn();
  typeInto(s.ctl, 0, 'name', 'Changed');
  s.ctl.add();
  s.ctl.askRemove(itemOf(s.ctl, 1).uid);
  s.ctl.revert();
  const state = s.ctl.state();
  assert.equal(s.ctl.dirty(), false);
  assert.equal(state.draft.length, SAVED().length);
  assert.equal(itemOf(s.ctl, 0).name, SAVED()[0].name);
  assert.equal(state.confirm, null);
  assert.equal(state.message.kind, 'discarded');
  assert.ok(state.rev >= 2);
  assert.deepEqual(s.calls, []);
});

test('Save with a problem sends nothing, names the series and the field in plain words, and moves focus to that field', async () => {
  const s = standIn();
  typeInto(s.ctl, 1, 'name', 'x');
  typeInto(s.ctl, 3, 'durationSeconds', '9.5');
  typeInto(s.ctl, 3, 'id', 'Bad Id');
  await s.ctl.save();
  assert.deepEqual(s.calls, []);
  const { message, focus } = s.ctl.state();
  assert.equal(message.tone, 'error');
  assert.equal(message.kind, 'refused');
  assert.equal(message.text, 'Series 2 ("x"): Name: use at least 2 characters. Series 4 ("Prompt Before vs. After"): Code: use 2 to 40 small letters, numbers or dashes. Series 4 ("Prompt Before vs. After"): Length in seconds: use a whole number.');
  assert.deepEqual(focus, { uid: itemOf(s.ctl, 1).uid, field: 'name' }, 'the first problem');
  assert.equal(s.ctl.state().busy, false);
  assert.equal(s.ctl.dirty(), true, 'what was typed stays');
});

test('Save of an unchanged list sends nothing and says there is nothing to save', async () => {
  const s = standIn();
  await s.ctl.save();
  assert.deepEqual(s.calls, []);
  assert.equal(s.ctl.state().message.kind, 'nothing');
  assert.equal(s.ctl.state().message.tone, 'info');
  typeInto(s.ctl, 0, 'name', 'Other');
  typeInto(s.ctl, 0, 'name', SAVED()[0].name);
  await s.ctl.save();
  assert.deepEqual(s.calls, [], 'a typed-back value is no change');
});

test('Save sends ONE request with only { series }, then reads the list again, and the message and the list are what that read shows', { ...T }, async () => {
  const s = standIn();
  typeInto(s.ctl, 0, 'name', HOSTILE);
  typeInto(s.ctl, 0, 'durationSeconds', '55');
  s.ctl.add();
  const added = itemOf(s.ctl, SAVED().length);
  s.ctl.edit(added.uid, 'id', 'new-series');
  s.ctl.edit(added.uid, 'name', 'New series');
  s.ctl.edit(added.uid, 'pillar', 'news');
  s.ctl.edit(added.uid, 'format', 'quick take');
  s.ctl.edit(added.uid, 'durationSeconds', '35');
  s.ctl.edit(added.uid, 'needsDemo', true);
  await s.ctl.save();
  assert.equal(s.puts().length, 1);
  assert.deepEqual(Object.keys(s.puts()[0][2]), ['series'], 'nothing else of the settings travels with it');
  assert.equal(s.puts()[0][2].series.length, SAVED().length + 1);
  assert.deepEqual(s.puts()[0][2].series.at(-1), { id: 'new-series', name: 'New series', pillar: 'news', format: 'quick take', durationSeconds: 35, needsDemo: true });
  assert.equal(s.puts()[0][2].series[0].name, HOSTILE);
  assert.equal(s.puts()[0][2].series[0].durationSeconds, 55);
  assert.deepEqual(s.calls.map(([m]) => m), ['PUT', 'GET'], 'one write, then one read');
  const state = s.ctl.state();
  assert.equal(state.busy, false);
  assert.equal(state.message.kind, 'saved');
  assert.equal(state.message.tone, 'ok');
  assert.equal(state.message.text, `Series saved. The list now has ${SAVED().length + 1} series.`);
  assert.equal(s.ctl.dirty(), false);
  assert.equal(state.saved.length, SAVED().length + 1);
  assert.equal(state.draft.length, SAVED().length + 1);
  assert.equal(state.draft[0].name, HOSTILE, 'the saved name is shown as read back');
  assert.ok(state.rev >= 2, 'the list is drawn again from what was read back');
});

test('a double press sends one request; add, remove, discard and a second save wait while it runs', { ...T }, async () => {
  let release;
  const hold = { promise: new Promise((r) => { release = r; }) };
  const s = standIn({ hold });
  typeInto(s.ctl, 0, 'name', 'Changed');
  const first = s.ctl.save();
  const second = s.ctl.save();
  s.ctl.add();
  s.ctl.askRemove(itemOf(s.ctl, 0).uid);
  s.ctl.revert();
  await flush();
  assert.equal(s.puts().length, 1);
  assert.equal(s.ctl.state().busy, true);
  assert.equal(s.ctl.state().draft.length, SAVED().length, 'nothing was added while it ran');
  assert.equal(s.ctl.state().confirm, null);
  assert.equal(itemOf(s.ctl, 0).name, 'Changed', 'discard did not run');
  release();
  await Promise.all([first, second]);
  assert.equal(s.puts().length, 1);
  assert.equal(s.ctl.state().busy, false);
  assert.equal(s.ctl.state().message.kind, 'saved');
});

test('a change typed while the save runs is kept (it is a newer edit), and the list is then unsaved again', { ...T }, async () => {
  let release;
  const hold = { promise: new Promise((r) => { release = r; }) };
  const s = standIn({ hold });
  typeInto(s.ctl, 0, 'name', 'First');
  const saving = s.ctl.save();
  await flush();
  typeInto(s.ctl, 1, 'name', 'Typed meanwhile');
  release();
  await saving;
  assert.equal(s.app.series[0].name, 'First');
  assert.equal(itemOf(s.ctl, 1).name, 'Typed meanwhile', 'the newer edit survives the answer');
  assert.equal(s.ctl.state().saved[0].name, 'First');
  assert.equal(s.ctl.dirty(), true);
  assert.equal(s.ctl.state().message.kind, 'saved');
});

test('while another part of the page has a request running, nothing is sent', { ...T }, async () => {
  const s = standIn({ blocked: true });
  typeInto(s.ctl, 0, 'name', 'Changed');
  await s.ctl.save();
  s.ctl.add();
  s.ctl.askRemove(itemOf(s.ctl, 0).uid);
  assert.deepEqual(s.calls, []);
  assert.equal(s.ctl.state().draft.length, SAVED().length);
  assert.equal(s.ctl.state().confirm, null);
  assert.equal(s.ctl.state().message.kind, 'waiting', 'a press that cannot be done says why, in plain words');
  assert.equal(s.ctl.state().message.text, 'Another change is being saved. Try again in a moment.');
  assert.equal(s.ctl.state().message.tone, 'info');
  for (const press of [() => s.ctl.save(), () => s.ctl.add(), () => s.ctl.askRemove(itemOf(s.ctl, 0).uid), () => s.ctl.revert()]) {
    s.ctl.edit(itemOf(s.ctl, 0).uid, 'format', 'x'); // typing clears a message
    await press();
    assert.equal(s.ctl.state().message?.kind, 'waiting');
  }
  s.flags.blocked = false;
  s.ctl.askRemove(itemOf(s.ctl, 0).uid);
  s.flags.blocked = true;
  s.ctl.confirmRemove();
  assert.equal(s.ctl.state().message.kind, 'waiting', 'the Confirm of the question waits too');
  assert.equal(s.ctl.state().draft.length, SAVED().length);
  s.flags.blocked = false;
  s.ctl.cancel();
  assert.equal(s.ctl.dirty(), true, 'what was typed is still there');
  await s.ctl.save();
  assert.equal(s.puts().length, 1);
});

test('a refusal naming a place one past the end of the list (or nothing) ends the save: it says so generally, is not stuck busy, and the next save works', { ...T }, async () => {
  const n = SAVED().length;
  let first = true;
  const s = standIn({ fail: () => { if (!first) return null; first = false; return refused([`series.${n}.id`, 'series.99.name', '__proto__']); } });
  typeInto(s.ctl, 0, 'name', 'Changed');
  await s.ctl.save();
  const { message, busy } = s.ctl.state();
  assert.equal(busy, false);
  assert.equal(message.kind, 'refused');
  assert.equal(message.text, 'The app did not accept the list.');
  assert.equal(s.ctl.dirty(), true, 'what was typed is kept');
  await s.ctl.save();
  assert.equal(s.puts().length, 2);
  assert.equal(s.ctl.state().message.kind, 'saved');
});

test('a read that fails as out of date (while a list is known) offers Reload page, not Try again; any other failed read still offers Try again', { ...T }, async () => {
  const stale = standIn();
  stale.flags.readFail = 'csrf';
  await stale.ctl.load();
  assert.equal(stale.ctl.state().message.kind, 'stale');
  assert.equal(stale.ctl.state().message.reload, true);
  assert.equal(stale.ctl.state().message.retry, false);
  assert.equal(stale.ctl.state().status, 'ready', 'the list that is known stays');
  const offline = standIn();
  offline.flags.readFail = true;
  await offline.ctl.load();
  assert.equal(offline.ctl.state().message.kind, 'unread');
  assert.equal(offline.ctl.state().message.retry, true);
  const afterSave = standIn({ fail: () => { afterSave.flags.readFail = 'csrf'; return null; } });
  typeInto(afterSave.ctl, 0, 'name', 'Changed');
  await afterSave.ctl.save();
  assert.equal(afterSave.ctl.state().message.kind, 'stale', 'the read after a save found the page out of date');
  assert.equal(afterSave.ctl.state().message.reload, true);
});

test('the app\'s refusal of an item names it by its place and its name, in plain words (never the app\'s own text), keeps what was typed, and reads the list again', { ...T }, async () => {
  const s = standIn({ fail: () => refused(['series.1.durationSeconds', 'series.0.id']) });
  typeInto(s.ctl, 1, 'name', 'Second');
  await s.ctl.save();
  const { message, focus } = s.ctl.state();
  assert.equal(message.kind, 'refused');
  assert.equal(message.tone, 'error');
  assert.equal(message.text, 'Series 1 ("AI in Under a Minute"): Code: this value is not accepted. Series 2 ("Second"): Length in seconds: this value is not accepted.');
  assert.doesNotMatch(message.text, /Series 1: x/, 'the app\'s own sentence never reaches the screen');
  assert.deepEqual(focus, { uid: itemOf(s.ctl, 0).uid, field: 'id' });
  assert.equal(itemOf(s.ctl, 1).name, 'Second', 'what was typed stays');
  assert.equal(s.ctl.dirty(), true);
  assert.deepEqual(s.calls.map(([m]) => m), ['PUT', 'GET'], 'the list is read again');
  assert.doesNotMatch(message.text, /nothing was changed|not changed/i, 'a failure does not claim that nothing changed');
});

test('a refusal that names the size of the list says it in words; one that names nothing says the app did not accept it', { ...T }, async () => {
  const s = standIn({ fail: () => refused(['series']) });
  typeInto(s.ctl, 0, 'name', 'Changed');
  await s.ctl.save();
  assert.equal(s.ctl.state().message.text, S.said.refused, 'a list within the limits: the size is not blamed');
  const t = standIn({ fail: () => refused([]) });
  typeInto(t.ctl, 0, 'name', 'Changed');
  await t.ctl.save();
  assert.equal(t.ctl.state().message.text, S.said.refused);
});

test('"laptop only" limits the page to words and says it; a stale page says reload; neither claims anything about the list', { ...T }, async () => {
  const s = standIn({ fail: () => coded('laptop_only') });
  typeInto(s.ctl, 0, 'name', 'Changed');
  await s.ctl.save();
  assert.deepEqual(s.phoneCalls, ['phone'], 'the page is told');
  assert.equal(s.ctl.state().message.text, 'Change this at the laptop.');
  assert.equal(s.ctl.state().message.retry, false);
  const t = standIn({ fail: () => coded('csrf') });
  typeInto(t.ctl, 0, 'name', 'Changed');
  await t.ctl.save();
  assert.equal(t.ctl.state().message.kind, 'stale');
  assert.equal(t.ctl.state().message.reload, true);
  assert.equal(t.ctl.state().message.text, 'This page is out of date. Reload it, then try again.');
  const u = standIn({ fail: () => coded('bad_origin') });
  typeInto(u.ctl, 0, 'name', 'Changed');
  await u.ctl.save();
  assert.equal(u.ctl.state().message.kind, 'stale');
  for (const x of [s, t, u]) assert.doesNotMatch(x.ctl.state().message.text, /secret|token|C:/);
});

test('an answer that is lost: if the list read back is the one sent it says "it looks saved"; if not, it says what the app shows; if the read fails too, it says the state is not known', { ...T }, async () => {
  const lost = standIn({ fail: () => coded('offline') });
  lost.app.series = SAVED(); // the app did not keep it
  typeInto(lost.ctl, 0, 'name', 'Changed');
  await lost.ctl.save();
  assert.equal(lost.ctl.state().message.kind, 'offline');
  assert.equal(lost.ctl.state().message.text, 'The app did not answer. The list shown is what the app reports now.');
  assert.equal(lost.ctl.dirty(), true, 'what was typed stays');
  // the app applied it but the answer was lost
  const kept = standIn({ fail: (body) => { kept.app.series = structuredClone(body.series); return coded('offline'); } });
  typeInto(kept.ctl, 0, 'name', 'Changed');
  await kept.ctl.save();
  assert.equal(kept.ctl.state().message.kind, 'savedMaybe');
  assert.equal(kept.ctl.state().message.tone, 'info');
  assert.equal(kept.ctl.dirty(), false);
  // the read fails as well
  const blind = standIn({ fail: () => { blind.flags.readFail = true; return coded('offline'); } });
  typeInto(blind.ctl, 0, 'name', 'Changed');
  await blind.ctl.save();
  assert.equal(blind.ctl.state().message.kind, 'unread');
  assert.equal(blind.ctl.state().message.retry, true);
  assert.equal(blind.ctl.dirty(), true);
  // an error of the app that is not a refusal of an item
  const other = standIn({ fail: () => coded('internal', 500) });
  typeInto(other.ctl, 0, 'name', 'Changed');
  await other.ctl.save();
  assert.equal(other.ctl.state().message.kind, 'other');
  assert.equal(other.ctl.state().message.retry, false);
});

test('an answer of "done" with a list read back that is NOT the one sent says so, keeps what was typed, and shows what the app has', { ...T }, async () => {
  const s = standIn({ keep: (sent) => sent.slice(1) });
  typeInto(s.ctl, 0, 'name', 'Changed');
  await s.ctl.save();
  const state = s.ctl.state();
  assert.equal(state.message.kind, 'notKept');
  assert.equal(state.message.tone, 'error');
  assert.equal(state.saved.length, SAVED().length - 1, 'the saved list is the one the app shows now');
  assert.equal(itemOf(s.ctl, 0).name, 'Changed', 'what was typed stays');
  assert.equal(s.ctl.dirty(), true);
});

test('a phone sends nothing and changes nothing: every press says "Change this at the laptop."', { ...T }, async () => {
  const s = standIn({ phone: true });
  const draft = s.ctl.state().draft;
  s.ctl.edit(itemOf(s.ctl, 0).uid, 'name', 'Changed');
  s.ctl.add();
  s.ctl.askRemove(itemOf(s.ctl, 0).uid);
  s.ctl.confirmRemove();
  s.ctl.revert();
  await s.ctl.save();
  assert.deepEqual(s.calls, []);
  assert.equal(s.ctl.state().draft, draft);
  assert.equal(s.ctl.state().message.text, 'Change this at the laptop.');
  assert.equal(s.ctl.dirty(), false);
});

test('leaving the page: a late answer changes nothing and tells no one (no listener is called, the state stays as it was)', { ...T }, async () => {
  let release;
  const hold = { promise: new Promise((r) => { release = r; }) };
  const s = standIn({ hold });
  typeInto(s.ctl, 0, 'name', 'Changed');
  const saving = s.ctl.save();
  await flush();
  const noticed = s.seen.length;
  const state = s.ctl.state();
  s.ctl.destroy();
  release();
  await saving;
  assert.equal(s.seen.length, noticed);
  assert.equal(s.ctl.state(), state);
  assert.deepEqual(s.calls.map(([m]) => m), ['PUT'], 'no read after the page was left');
  s.ctl.add();
  await s.ctl.save();
  assert.equal(s.calls.length, 1, 'a destroyed controller sends nothing');
});

test('the newest read wins: an older, slower answer to a read is dropped', { ...T }, async () => {
  const waits = [];
  const answers = [[{ id: 'old-one', name: 'Old one', pillar: 'news', format: '', durationSeconds: 40, needsDemo: false }], SAVED()];
  const request = () => new Promise((resolve) => { const n = waits.length; waits.push(() => resolve({ settings: { series: answers[n] } })); });
  const ctl = createSeriesController({ request, initial: null });
  const a = ctl.load();
  const b = ctl.load();
  waits[1]();
  await b;
  waits[0]();
  await a;
  assert.equal(ctl.state().saved.length, SAVED().length);
  assert.equal(ctl.state().draft[0].id, SAVED()[0].id);
});

test('"Try again" reading a list while there are unsaved edits keeps those edits (it only reads)', { ...T }, async () => {
  const s = standIn();
  typeInto(s.ctl, 0, 'name', 'Typed');
  await s.ctl.load();
  assert.equal(itemOf(s.ctl, 0).name, 'Typed');
  assert.equal(s.ctl.dirty(), true);
  assert.deepEqual(s.calls.map(([m]) => m), ['GET']);
});
