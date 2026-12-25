// App v5 Calendar: the calls and what the buttons do, with a stand-in for the server. Nothing here publishes, approves or cancels; the plan changes
// only after a confirm, and only when the days are still the days he was shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { fillPlan, loadPlan, makeFromSlot, perDayOf, pickTopic, saveSlot } from '../public/v5/features/calendar/calendar.api.js';
import { cancelForm, make, openEdit, openTopic, saveEdit, saveTopic } from '../public/v5/features/calendar/slot.actions.js';
import { closeChange, confirmChange, openChange } from '../public/v5/features/calendar/change.actions.js';
import { planItem } from '../public/v5/features/calendar/plan.model.js';

const now = Date.parse('2026-12-23T10:00:00Z');
const slotRow = (id, date, over = {}) => ({ id, date, slot_index: 0, title: `Plan ${id}`, topic_id: 't1', content_id: null, status: 'planned', ...over });

/** A stand-in server: records every call; `answers` maps 'METHOD path' to a value or a function. */
function server(answers = {}) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`;
    const a = answers[key];
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a(body, path) : a;
  };
  return { api, calls };
}
/** A page stand-in: its own state, the same set()/ui() contract as the route. */
function page(api, extra = {}) {
  let ui = Object.freeze({ editing: '', picking: '', topics: null, values: null, problems: null, busy: '', formSay: '', slotSay: null, asking: false, change: null });
  const said = [];
  const ctx = {
    api, ui: () => ui, set: (patch) => { ui = Object.freeze({ ...ui, ...patch }); }, say: (t) => said.push(t), reload: async () => { ctx.reloads += 1; return true; }, reloads: 0,
    item: (id) => planItem(slotRow(id, '2026-12-25'), []), videos: () => [], facts: () => ({ now, tz: 'Asia/Kolkata', time: '18:30', perDay: 1 }), freshVideos: async () => ctx.videos(), ...extra,
  };
  return { ctx, said };
}

test('the calls: the existing routes, the plan with skipDates, nothing else', async () => {
  const s = server({ 'GET /api/calendar': [], 'GET /api/topics': [], 'PUT /api/calendar/s%201': {}, 'POST /api/calendar/s%201/produce': {}, 'POST /api/calendar/generate': { dates: [] } });
  await loadPlan(s.api, '2026-12-21', '2026-12-27');
  await pickTopic(s.api, 's 1', 't9');
  await saveSlot(s.api, 's 1', { title: 'x' });
  await makeFromSlot(s.api, 's 1');
  await fillPlan(s.api, { start: '2026-12-24', days: 30, overwrite: true, skipDates: ['2026-12-26'] });
  assert.deepEqual(s.calls.map((c) => `${c.method} ${c.path}`), [
    'GET /api/calendar?from=2026-12-21&to=2026-12-27', 'PUT /api/calendar/s%201', 'PUT /api/calendar/s%201', 'POST /api/calendar/s%201/produce', 'POST /api/calendar/generate',
  ]);
  assert.deepEqual(s.calls[1].body, { topic_id: 't9' });
  assert.deepEqual(s.calls[4].body, { startDate: '2026-12-24', days: 30, overwrite: true, skipDates: ['2026-12-26'], leaveDaysWithPosts: true });
  await assert.rejects(loadPlan(server({ 'GET /api/calendar': { no: 'list' } }).api, 'a', 'b'), /form the app does not know/);
  assert.equal(perDayOf({ production: { ideasPerDay: 3 } }), 3);
});

test('Make this video: one call on the plan, an answer in words, and the page reads again; a failure says why and keeps the plan as it was', async () => {
  const ok = server({ 'POST /api/calendar/s1/produce': { item: { id: 'v1' } } });
  const a = page(ok.api);
  await make(a.ctx, 's1');
  assert.deepEqual(ok.calls.map((c) => `${c.method} ${c.path}`), ['POST /api/calendar/s1/produce']);
  assert.match(a.ctx.ui().slotSay.text, /^Started "Plan s1"\./);
  assert.equal(a.ctx.ui().busy, '');
  assert.equal(a.ctx.reloads, 1);
  assert.equal(a.said.length, 1);

  const bad = server({ 'POST /api/calendar/s1/produce': new Error('The AI is not set up') });
  const b = page(bad.api);
  await make(b.ctx, 's1');
  assert.equal(b.ctx.ui().slotSay.bad, true);
  assert.match(b.ctx.ui().slotSay.text, /Could not make the video: The AI is not set up/);
  assert.equal(b.ctx.ui().busy, '');
});

test('Make this video does nothing for a plan that has no topic or already has a video', async () => {
  const s = server({});
  const a = page(s.api, { item: (id) => planItem(slotRow(id, '2026-12-25', { topic_id: null }), []) });
  await make(a.ctx, 's1');
  const b = page(s.api, { item: (id) => planItem(slotRow(id, '2026-12-25', { content_id: 'c', status: 'in_production' }), []) });
  await make(b.ctx, 's1');
  assert.equal(s.calls.length, 0);
});

test('Choose a topic: the list is read when it opens; picking sends the topic; nothing picked sends nothing', async () => {
  const s = server({ 'GET /api/topics': [{ id: 't1', title: 'One' }], 'PUT /api/calendar/s1': {} });
  const a = page(s.api);
  await openTopic(a.ctx, 's1');
  assert.deepEqual([a.ctx.ui().picking, a.ctx.ui().topics.state, a.ctx.ui().topics.list.length], ['s1', 'ready', 1]);
  await saveTopic(a.ctx, 's1', '');
  assert.equal(s.calls.filter((c) => c.method === 'PUT').length, 0);
  assert.match(a.ctx.ui().formSay, /Choose a topic/);
  await saveTopic(a.ctx, 's1', 't1');
  assert.deepEqual(s.calls.at(-1), { method: 'PUT', path: '/api/calendar/s1', body: { topic_id: 't1' } });
  assert.equal(a.ctx.ui().picking, '');
  assert.equal(a.ctx.reloads, 1);
  const failed = page(server({ 'GET /api/topics': new Error('offline') }).api);
  await openTopic(failed.ctx, 's1');
  assert.deepEqual([failed.ctx.ui().topics.state, failed.ctx.ui().topics.why], ['failed', 'offline']);
});

test('Edit: wrong fields send nothing and are named; a good form sends the five fields trimmed; a refused save keeps what he typed', async () => {
  const s = server({ 'PUT /api/calendar/s1': {} });
  const a = page(s.api);
  openEdit(a.ctx, 's1');
  assert.equal(a.ctx.ui().editing, 's1');
  assert.equal(await saveEdit(a.ctx, 's1', { title: '  ', hook: '', date: '2026-02-31', status: 'planned', notes: '' }), false);
  assert.deepEqual({ ...a.ctx.ui().problems }, { title: 'empty', date: 'bad' });
  assert.equal(s.calls.length, 0);
  assert.equal(await saveEdit(a.ctx, 's1', { title: ' New ', hook: ' H ', date: '2026-12-27', status: 'skipped', notes: ' n ' }), true);
  assert.deepEqual(s.calls[0].body, { title: 'New', hook: 'H', date: '2026-12-27', status: 'skipped', notes: 'n' });
  assert.equal(a.ctx.ui().editing, '');
  assert.equal(a.ctx.reloads, 1);
  const refused = page(server({ 'PUT /api/calendar/s1': new Error('Unknown calendar slot') }).api);
  const typed = { title: 'Mine', hook: '', date: '2026-12-27', status: 'planned', notes: '' };
  openEdit(refused.ctx, 's1');
  assert.equal(await saveEdit(refused.ctx, 's1', typed), false);
  assert.equal(refused.ctx.ui().editing, 's1', 'the form stays open');
  assert.deepEqual({ ...refused.ctx.ui().values }, typed);
  assert.match(refused.ctx.ui().formSay, /Could not save: Unknown calendar slot/);
  cancelForm(refused.ctx);
  assert.equal(refused.ctx.ui().editing, '');
});

const PLAN_ANSWER = (slots) => ({ 'GET /api/calendar': () => slots });

test('Fill empty days: pressing shows the days and sends nothing; confirming sends the days it showed and the days to leave alone', async () => {
  const videos = buildVideos({ items: [{ id: 'v', title: 'V', state: 'scheduled', updated_at: '2026-12-20', current_version_id: 'ver', coverUrl: '/x.png' }], posts: [{ id: 'p', content_id: 'v', platform: 'youtube', state: 'scheduled', version_id: 'ver', scheduled_at: '2026-12-26T13:00:00Z' }] });
  const s = server({ ...PLAN_ANSWER([slotRow('a', '2026-12-25')]), 'POST /api/calendar/generate': (body) => ({ dates: Array.from({ length: 28 }, (_, i) => `d${i}`), body }) });
  const a = page(s.api, { videos: () => videos });
  await openChange(a.ctx, 'fill');
  assert.equal(a.ctx.ui().change.phase, 'ready');
  assert.equal(a.ctx.ui().change.preview.count, 28);
  assert.equal(s.calls.some((c) => c.method === 'POST'), false, 'a press only shows the days');
  await confirmChange(a.ctx);
  const post = s.calls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body, { startDate: '2026-12-24', days: 30, overwrite: false, skipDates: ['2026-12-25', '2026-12-26'], leaveDaysWithPosts: true });
  assert.equal(a.ctx.ui().change.phase, 'done');
  assert.equal(a.ctx.ui().change.say, 'Planned 28 days.');
  assert.equal(a.ctx.reloads, 1);
});

test('Plan again sends overwrite; Cancel closes the list and sends nothing', async () => {
  const s = server({ ...PLAN_ANSWER([slotRow('a', '2026-12-25')]), 'POST /api/calendar/generate': { dates: Array.from({ length: 30 }, (_, i) => `d${i}`) } });
  const a = page(s.api);
  await openChange(a.ctx, 'again');
  closeChange(a.ctx);
  assert.equal(a.ctx.ui().change, null);
  assert.equal(s.calls.some((c) => c.method === 'POST'), false);
  await openChange(a.ctx, 'again');
  await confirmChange(a.ctx);
  assert.equal(s.calls.find((c) => c.method === 'POST').body.overwrite, true);
});

test('if the days changed while the list was open, nothing is sent and the new list is shown with a warning', async () => {
  let slots = [slotRow('a', '2026-12-25')];
  const s = server({ 'GET /api/calendar': () => slots, 'POST /api/calendar/generate': { dates: [] } });
  const a = page(s.api);
  await openChange(a.ctx, 'fill');
  slots = [slotRow('a', '2026-12-25'), slotRow('b', '2026-12-26')]; // another plan appeared meanwhile
  await confirmChange(a.ctx);
  assert.equal(s.calls.some((c) => c.method === 'POST'), false);
  assert.equal(a.ctx.ui().change.phase, 'ready');
  assert.equal(a.ctx.ui().change.bad, true);
  assert.match(a.ctx.ui().change.say, /Your days changed/);
  assert.equal(a.ctx.ui().change.preview.count, 28);
});

test('the planner answering with another number of days is said, not hidden; a failure keeps the list and says why', async () => {
  const fewer = server({ ...PLAN_ANSWER([]), 'POST /api/calendar/generate': { dates: ['x', 'y'] } });
  const a = page(fewer.api);
  await openChange(a.ctx, 'fill');
  await confirmChange(a.ctx);
  assert.match(a.ctx.ui().change.say, /planned 2 days, not the 30 shown/);
  const down = server({ ...PLAN_ANSWER([]), 'POST /api/calendar/generate': new Error('offline') });
  const b = page(down.api);
  await openChange(b.ctx, 'fill');
  await confirmChange(b.ctx);
  assert.equal(b.ctx.ui().change.phase, 'ready');
  assert.match(b.ctx.ui().change.say, /Could not plan: offline/);
  const unread = page(server({ 'GET /api/calendar': new Error('no plan') }).api);
  await openChange(unread.ctx, 'fill');
  assert.deepEqual([unread.ctx.ui().change.phase, unread.ctx.ui().change.why], ['failed', 'no plan']);
});

test('the Calendar never calls anything that publishes, approves or cancels, and no file is over 400 lines', () => {
  const dir = new URL('../public/v5/features/calendar/', import.meta.url);
  for (const name of fs.readdirSync(dir)) {
    const text = fs.readFileSync(new URL(name, dir), 'utf8');
    assert.ok(text.split('\n').length <= 400, `${name} is under 400 lines`);
    assert.doesNotMatch(text, /\/publish|\/approve|\/cancel|\/post-now|\/accounts|style=/i, name);
  }
  const css = fs.readFileSync(new URL('../public/v5/css/calendar.css', import.meta.url), 'utf8');
  assert.ok(css.split('\n').length <= 400);
});

/** A server whose answer to the first GET of the plan can be held back, to act while a press is still waiting. */
function held() {
  let release; const gate = new Promise((r) => { release = r; });
  let gets = 0;
  const s = server({ 'GET /api/calendar': async () => { gets += 1; if (gets === 2) await gate; return []; }, 'POST /api/calendar/generate': { dates: Array.from({ length: 30 }, (_, i) => `d${i}`) } });
  return { ...s, release: () => release() };
}

test('Cancel (or the same button again) while the days are checked again stops the plan: nothing is sent', async () => {
  const s = held();
  const a = page(s.api);
  await openChange(a.ctx, 'fill');
  const pending = confirmChange(a.ctx);
  assert.equal(a.ctx.ui().change.phase, 'working');
  closeChange(a.ctx);
  s.release();
  await pending;
  assert.equal(s.calls.some((c) => c.method === 'POST'), false);
  assert.equal(a.ctx.ui().change, null, 'the panel stays closed');
  const b = held();
  const second = page(b.api);
  await openChange(second.ctx, 'fill');
  const again = confirmChange(second.ctx);
  second.ctx.set({ change: { mode: 'again', phase: 'ready', preview: second.ctx.ui().change.preview } }); // he switched to the other button
  b.release();
  await again;
  assert.equal(b.calls.some((c) => c.method === 'POST'), false);
  assert.equal(second.ctx.ui().change.mode, 'again');
});

test('once the request is on its way the panel says so and Cancel does nothing', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const s = server({ 'GET /api/calendar': [], 'POST /api/calendar/generate': async () => { await gate; return { dates: Array.from({ length: 30 }, (_, i) => `d${i}`) }; } });
  const a = page(s.api);
  await openChange(a.ctx, 'fill');
  const pending = confirmChange(a.ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(a.ctx.ui().change.phase, 'sending');
  closeChange(a.ctx);
  assert.equal(a.ctx.ui().change.phase, 'sending', 'it cannot be taken back');
  release();
  await pending;
  assert.equal(a.ctx.ui().change.phase, 'done');
});

test('a post scheduled in another tab is seen: the videos are read fresh just before the last check', async () => {
  const later = buildVideos({ items: [{ id: 'v', title: 'V', state: 'scheduled', updated_at: '2026-12-20', current_version_id: 'ver', coverUrl: '/x.png' }], posts: [{ id: 'p', content_id: 'v', platform: 'youtube', state: 'scheduled', version_id: 'ver', scheduled_at: '2026-12-27T13:00:00Z' }] });
  const s = server({ 'GET /api/calendar': [], 'POST /api/calendar/generate': { dates: [] } });
  let fresh = 0;
  const a = page(s.api, { videos: () => [], freshVideos: async () => { fresh += 1; return later; } });
  await openChange(a.ctx, 'fill');
  assert.equal(a.ctx.ui().change.preview.count, 30);
  await confirmChange(a.ctx);
  assert.equal(fresh, 1);
  assert.equal(s.calls.some((c) => c.method === 'POST'), false);
  assert.equal(a.ctx.ui().change.preview.count, 29);
  assert.match(a.ctx.ui().change.say, /Your days changed/);
});

test('the plan asks the server to leave days that have a post alone as well, whatever the list says', async () => {
  const s = server({ 'GET /api/calendar': [], 'POST /api/calendar/generate': { dates: Array.from({ length: 30 }, (_, i) => `d${i}`) } });
  const a = page(s.api);
  await openChange(a.ctx, 'fill');
  await confirmChange(a.ctx);
  assert.equal(s.calls.find((c) => c.method === 'POST').body.leaveDaysWithPosts, true);
});

test('a refresh that fails after the plan was made does not say the plan failed', async () => {
  const s = server({ 'GET /api/calendar': [], 'POST /api/calendar/generate': { dates: Array.from({ length: 30 }, (_, i) => `d${i}`) } });
  const a = page(s.api, { reload: async () => false });
  await openChange(a.ctx, 'fill');
  await confirmChange(a.ctx);
  assert.equal(a.ctx.ui().change.phase, 'done');
  assert.match(a.ctx.ui().change.say, /^Planned 30 days\./);
  assert.match(a.ctx.ui().change.say, /could not refresh/);
  assert.doesNotMatch(a.ctx.ui().change.say, /Could not plan/);
  const thrown = page(s.api, { reload: async () => { throw new Error('x'); } });
  await openChange(thrown.ctx, 'fill');
  await confirmChange(thrown.ctx);
  assert.equal(thrown.ctx.ui().change.phase, 'done');
  assert.doesNotMatch(thrown.ctx.ui().change.say, /Could not plan/);
});

test('a second press on Make this video while the first is at work sends nothing', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const s = server({ 'POST /api/calendar/s1/produce': async () => { await gate; return {}; } });
  const a = page(s.api);
  const first = make(a.ctx, 's1');
  await make(a.ctx, 's1');
  release();
  await first;
  assert.equal(s.calls.length, 1);
});

test('typed words in a plan form are kept as a draft, and a draft is known when it differs from the plan', async () => {
  const { isDirty, askLeave } = await import('../public/v5/features/calendar/draft.js');
  const p = planItem(slotRow('s1', '2026-12-25', { hook: 'h', notes: '' }), []);
  const same = { title: p.title, hook: 'h', date: '2026-12-25', status: 'planned', notes: '' };
  assert.equal(isDirty(p, same), false);
  assert.equal(isDirty(p, null), false);
  assert.equal(isDirty(p, { ...same, title: p.title + '!' }), true);
  assert.equal(isDirty(p, { ...same, notes: ' ' }), false, 'spaces alone are not a change');
  assert.equal(isDirty(null, { ...same, title: 'x' }), false, 'no row, no draft to keep');
  const q = askLeave();
  const again = q.ask();
  assert.equal(q.pending(), true);
  assert.equal(q.ask(), again, 'one question at a time');
  q.answer(true);
  assert.equal(await again, true);
  assert.equal(q.pending(), false);
  const no = q.ask();
  q.answer(false);
  assert.equal(await no, false);
});
