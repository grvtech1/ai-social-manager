// A change he left in Edit without "Next: Check" is not in the video he approves: the approval asks once, on every way in (Check, the older looks,
// the phone's chat, the auto-publish rules), and the list says it. Made-up video, no network.
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { paths } from '../src/config.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion, getItem, listContent } from '../src/content/store.js';
import { editsWaiting, waitingEdit } from '../src/content/waiting-edit.js';
import { maybeAutoApprove } from '../src/jobs/handlers.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { registerContent } from '../src/web/api-content.js';
import { registerEditor } from '../src/web/api-editor.js';
import { listExtras } from '../src/web/content-list.js';
import { createRouter } from '../src/web/http.js';
import { fixture } from './edit-history-helpers.js';
import { callRoute } from './plan-hold-helpers.js';

const ASKS = 'Your last changes in Edit are not in this video. Approve it as it is?';
const MUSIC = { type: 'music.set', volumeDb: -12 };
const SIZE = { type: 'captions.set', fontSize: 50 };
const CHECKS = [{ id: 'claims.sourced', status: 'pass', label: 'x', group: 'g', detail: '' }, { id: 'disclosure.ai', status: 'manual', label: 'x', group: 'g', detail: '' }];

/** A made video, waiting for his OK. chat: one the chat on his phone may approve (nothing in it that only he can judge). */
async function made({ chat = false } = {}) {
  const f = fixture();
  if (chat) { const { takePlan: _t, presenter: _p, ...pkg } = f.version.package; f.version = addVersion(f.db, f.item.id, pkg, { createdBy: 'test' }); }
  await fakeRenderAndQc(f.db, f.item.id, f.version.id, { qcResult: 'pass', checks: CHECKS });
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => settingsFor(f.db), secrets: { has: () => false }, log: { warn() {} } };
  for (const register of [registerContent, registerEditor]) register(router, ctx);
  const call = (method, tail, body) => callRoute(router, method, `/api/content/${f.item.id}${tail}`, body);
  const data = async (...args) => { const got = await call(...args); assert.equal(got.status, 200, got.error?.message); return got.data; };
  const change = async (command) => data('POST', '/editor/command', { rev: (await data('GET', '/editor')).rev, command });
  const approve = async (more = {}) => {
    const { version, render, qc } = await data('GET', '');
    return call('POST', '/approve', { versionId: version.id, renderId: render.id, qcId: qc.id, acknowledged: qc.checks.filter((c) => c.status === 'manual').map((c) => c.id), ...more });
  };
  const approvals = () => f.db.get('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', f.item.id).n;
  const row = () => listExtras(f.db, listContent(f.db), paths.data).find((i) => i.id === f.item.id);
  return { ...f, id: f.item.id, call, data, change, approve, approvals, row, state: () => getItem(f.db, f.item.id).state };
}

test('a change of his that waits: the approval asks, sends nothing, and takes his answer for exactly that draft', async () => {
  const t = await made();
  const draft = await t.change(MUSIC);
  assert.deepEqual((await t.data('GET', '')).editWaits, { rev: draft.rev });
  const asked = await t.approve();
  assert.deepEqual([asked.status, asked.error.code, asked.error.message], [409, 'edit_waiting', ASKS]);
  assert.deepEqual([t.state(), t.approvals()], ['review_required', 0], 'nothing is approved');
  const later = await t.change(SIZE);
  assert.equal((await t.approve({ withoutEdits: draft.rev })).error.code, 'edit_waiting', 'he changed one more thing after he was asked');
  assert.equal((await t.approve({ withoutEdits: true })).error.code, 'edit_waiting', 'only the draft he was asked about counts');
  assert.equal((await t.approve({ withoutEdits: later.rev })).status, 200);
  assert.deepEqual([t.state(), t.approvals()], ['approved', 1]);
  assert.deepEqual((await t.data('GET', '/editor')).project.package.editSettings.music.volumeDb, -12, 'his changes stay in Edit');
});

test('no question: Edit was never opened, was only opened, a change was taken back, or the change went into the made version', async () => {
  const never = await made();
  assert.equal((await never.data('GET', '')).editWaits, null);
  assert.equal((await never.approve()).status, 200);

  const opened = await made();
  await opened.data('GET', '/editor');
  assert.equal((await opened.approve()).status, 200);

  const back = await made();
  const draft = await back.change(MUSIC);
  await back.data('POST', '/editor/undo', { rev: draft.rev });
  assert.equal(waitingEdit(back.db, back.id), null);
  assert.equal((await back.approve()).status, 200);

  const inIt = await made();
  await inIt.data('POST', '/editor/apply', { rev: (await inIt.change(MUSIC)).rev, make: 'full' });
  inIt.db.run("UPDATE jobs SET status = 'succeeded'");
  await fakeRenderAndQc(inIt.db, inIt.id, currentVersion(inIt.db, inIt.id).id, { qcResult: 'pass', checks: CHECKS });
  assert.equal((await inIt.data('GET', '')).editWaits, null);
  assert.equal((await inIt.approve()).status, 200);
});

test('a draft behind a version of another screen: his own change waits, a draft without one does not', async () => {
  const t = await made();
  const newer = () => { const { package: pkg } = currentVersion(t.db, t.id); addVersion(t.db, t.id, { ...pkg, cardStyle: pkg.cardStyle === 'pink' ? 'blue' : 'pink' }, { createdBy: 'owner' }); };
  await t.data('GET', '/editor');
  newer();
  assert.equal(waitingEdit(t.db, t.id), null, 'it follows silently');
  await t.change(MUSIC);
  newer();
  assert.ok(waitingEdit(t.db, t.id), 'his change is not in the newer version');
  t.db.run("UPDATE edit_drafts SET project_json = '{'");
  assert.equal(waitingEdit(t.db, t.id), null, 'a draft that cannot be read holds nothing');
});

test('the list says it for a video that waits for his check, and not for one he approved', async () => {
  const t = await made();
  assert.equal(t.row().editWaits, false);
  const draft = await t.change(MUSIC);
  assert.equal(t.row().editWaits, true);
  await t.approve({ withoutEdits: draft.rev });
  assert.equal(t.row().editWaits, false);
  assert.ok((await t.data('GET', '')).editWaits, 'Check still knows it');
});

test('the auto-publish rules never approve over a change of his', async () => {
  const t = await made();
  await t.change(MUSIC);
  const settings = settingsFor(t.db, { publishing: { mode: 'auto', auto: { enabled: true, allowedSeries: ['ai-in-30'], preAcknowledged: ['disclosure.ai'], minEvidenceScore: 0 } } });
  const done = await maybeAutoApprove({ db: t.db, settings, contentId: t.id, log: () => {} });
  assert.equal(done.autoApproved, false);
  assert.ok(done.reasons.some((r) => r.includes('last changes in Edit')), done.reasons.join(' | '));
  assert.equal(t.approvals(), 0);
});

test('Approve in the chat on his phone answers with the sentence, approves nothing and keeps its buttons', async () => {
  const t = await made({ chat: true });
  const said = [];
  const bot = { call: async (method, params = {}) => { said.push({ method, ...params }); return method === 'getMe' ? { username: 'made_up_bot' } : { message_id: said.length }; } };
  const chat = createTelegramService({ db: t.db, secrets: { has: () => true, get: async () => '123456:ABC' }, getSettings: () => settingsFor(t.db), log: { info() {}, warn() {}, error() {} }, client: bot });
  const { pairing } = await chat.pair();
  await chat.handleUpdate({ update_id: 1, message: { chat: { id: 111, type: 'private' }, text: `/start ${pairing.code}` } });
  const qc = t.db.get('SELECT id FROM qc_reports WHERE content_id = ?', t.id);
  t.db.run("INSERT INTO telegram_actions (token, action, content_id, version_id, qc_id, created_at) VALUES ('madeuptoken01', 'approve', ?, ?, ?, ?)", t.id, t.version.id, qc.id, new Date().toISOString());
  const press = () => chat.handleUpdate({ callback_query: { id: 'cb', data: 'a:madeuptoken01', message: { message_id: 5, chat: { id: 111 } } } });
  const draft = await t.change(MUSIC);
  await press();
  const answer = said.findLast((c) => c.method === 'answerCallbackQuery').text;
  assert.match(answer, /^Your last changes on "Captions and sound" are not in this video\./);
  assert.ok(answer.length <= 200, 'the chat cuts a longer answer');
  assert.deepEqual([t.state(), t.approvals()], ['review_required', 0]);
  await t.data('POST', '/editor/undo', { rev: draft.rev });
  await press();
  assert.equal(t.state(), 'approved', 'the same button works once nothing waits');
});

test('a finished file made outside the app holds no change of his from Edit: nothing asks, and nothing offers to make it again', async () => {
  const f = fixture();
  commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, MUSIC);
  assert.ok(waitingEdit(f.db, f.item.id));
  const reel = addVersion(f.db, f.item.id, currentVersion(f.db, f.item.id).package, { createdBy: 'import' });
  await fakeRenderAndQc(f.db, f.item.id, reel.id, { qcResult: 'pass', checks: CHECKS });
  f.db.run('UPDATE renders SET timings_json = ? WHERE version_id = ?', JSON.stringify({ imported: { by: 'import' } }), reel.id);
  assert.equal(waitingEdit(f.db, f.item.id), null);
  assert.equal(editsWaiting(f.db).has(f.item.id), false);
});

test('the list reads a draft once for each state of it, and says a change that was taken back', async () => {
  const t = await made();
  await t.change(MUSIC);
  const read = [];
  const db = new Proxy(t.db, { get: (target, name) => (name === 'get' ? (sql, ...args) => { read.push(sql); return target.get(sql, ...args); } : typeof target[name] === 'function' ? target[name].bind(target) : target[name]) });
  const drafts = () => read.splice(0).filter((sql) => sql.includes('project_json')).length;
  assert.equal(editsWaiting(db).get(t.id), 'edit');
  assert.equal(drafts(), 1);
  assert.equal(editsWaiting(db).get(t.id), 'edit');
  assert.equal(drafts(), 0, 'nothing changed, so nothing is read');
  await t.data('POST', '/editor/reset', { rev: (await t.data('GET', '/editor')).rev });
  assert.equal(editsWaiting(db).has(t.id), false);
});

test('a video with the voice of the app is changed on "Captions and sound": the question, the list and the rules name that page', async () => {
  const t = await made({ chat: true }); // no takes, no recording
  const draft = await t.change(MUSIC);
  assert.deepEqual((await t.data('GET', '')).editWaits, { rev: draft.rev, sound: true });
  assert.deepEqual([t.row().editWaits, t.row().soundWaits], [true, true]);
  const no = await t.approve();
  assert.equal(no.error.message, 'Your last changes on "Captions and sound" are not in this video. Approve it as it is?');
  assert.equal(t.approvals(), 0);
  const his = await made();
  await his.change(MUSIC);
  assert.deepEqual([his.row().editWaits, his.row().soundWaits], [true, false]);
});
