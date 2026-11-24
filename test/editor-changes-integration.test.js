// R5 P5b: the Changes log inside the real editor workspace (#/editor/<id>), talking to the REAL editor routes (history list, the
// step diff of the P1 engine, undo, redo) on a fresh test database. No app server, no live data, no network, no AI. Checks that
// the log shows what the draft really holds, that "Go back before this" brings back the exact earlier project, that the step on
// screen follows, that the step ticks read the whole batch, and that none of it makes a version, render, approval or job.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-changes-integration.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, ok } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { commandEditorDraft, commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { currentVersion } from '../src/content/store.js';
import { EDITOR_CHANGES as C } from '../public/js/strings.js';
import { counts, jobFixture } from './edit-propose-job-helpers.js';
import { boot, closeAfter, hooks, skip } from './editor-suggest-browser-helpers.js';

closeAfter(test.after);

const HEAD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head>';
const PAGE = `${HEAD}<body><main id="view"></main><div id="toasts"></div><script type="module" src="/workspace.js"></script></body></html>`;
// like render(): the load also reads the draft, so the step ticks have its history
const SCRIPT = `
import { api, state } from '/js/lib.js';
import { mountWorkspace } from '/js/views/editor-workspace.js';
const real = window.fetch.bind(window);
window.__calls = [];
window.fetch = (url, o = {}) => { window.__calls.push({ method: o.method ?? 'GET', url: String(url), body: o.body ? JSON.parse(o.body) : null }); return real(url, o); };
const f = await api('GET', '/api/fixture');
state.settings = f.settings;
const id = f.detail.item.id;
window.__ws = await mountWorkspace(document.getElementById('view'), { id, load: async () => ({ d: (await api('GET', '/api/fixture')).detail, jobs: [], draft: await api('GET', '/api/content/' + id + '/editor').catch(() => null) }) });
window.__ready = true;
`;

function serve(f) {
  const router = createRouter();
  const getSettings = () => f.settings;
  registerEditor(router, { db: f.db, getSettings });
  registerEditorResources(router, { db: f.db });
  const detail = () => ({
    item: f.db.get('SELECT * FROM content_items WHERE id=?', f.contentId), version: currentVersion(f.db, f.contentId),
    versions: f.db.all('SELECT * FROM content_versions WHERE content_id=? ORDER BY version_no DESC', f.contentId), render: null, urls: { video: '/v.mp4' },
  });
  router.get('/api/fixture', (req, res) => ok(res, { detail: detail(), settings: f.settings }));
  router.get('/api/content/:id/preview', (req, res) => ok(res, { preview: null, job: null }));
  router.get('/api/content/:id/hooks', (req, res) => ok(res, []));
  hooks.router = router;
  hooks.pages['/workspace.html'] = ['text/html', PAGE];
  hooks.pages['/workspace.js'] = ['text/javascript', SCRIPT];
}

async function openWorkspace(f, width = 1440) {
  serve(f);
  const t = await boot();
  await t.goto('/workspace.html', { width });
  await t.waitFor('window.__ready === true', 20000);
  return t;
}
const text = (sel) => `(document.querySelector('${sel}')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;
const projectOf = (f) => JSON.parse(f.db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', f.contentId).project_json);
const quiet = (c) => ({ versions: c.versions, renders: c.renders, otherJobs: c.otherJobs, approvals: c.approvals, state: c.state, current: c.current, approved: c.approved });

/** step A by hand (captions size), step B an AI batch of two commands with a why; returns the project after each. */
function twoSteps(f) {
  const original = projectOf(f);
  commandEditorDraft(f.db, f.contentId, getEditorDraft(f.db, f.contentId).rev, { type: 'captions.set', fontSize: 70 });
  const afterA = projectOf(f);
  commandsEditorDraft(f.db, f.contentId, { commands: [{ type: 'pace.set', speed: 1.03 }, { type: 'music.set', volumeDb: -30 }], by: 'ai', why: 'A little faster, and the music is too loud', expectedRev: getEditorDraft(f.db, f.contentId).rev });
  return { original, afterA, afterB: projectOf(f) };
}

test('the log shows the real history: newest first, the AI batch with its why, old-style rows as yours; opening a row reads the real diff', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  twoSteps(f);
  const t = await openWorkspace(f);
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 2');
  assert.equal(await t.evalJs(text('.chg-title')), 'Changes (2)');
  const ai = await t.evalJs(text('[data-chg-row="1"]'));
  assert.match(ai, new RegExp(`2 changes: ${C.actions['pace.set']}, ${C.actions['music.set']}`));
  assert.match(ai, /AI suggestion/);
  assert.match(ai, /Why:.*A little faster, and the music is too loud/);
  assert.match(await t.evalJs(text('[data-chg-row="0"]')), new RegExp(`${C.actions['captions.set']}.*You`));
  const before = await t.evalJs('window.__calls.length');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"1\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-1 .chg-item")');
  const detail = await t.evalJs(text('#chg-detail-1'));
  assert.match(detail, /Pace: 1\.00x to 1\.03x/, 'the real P1 diff of the batch');
  assert.match(detail, /Music level/);
  const reads = (await t.evalJs('window.__calls')).slice(before).filter((c) => c.url.includes('/editor/history/'));
  assert.equal(reads.length, 1);
  assert.match(reads[0].url, /\/editor\/history\/1\?rev=\d+$/);
});

test('Go back before the AI batch brings back the exact earlier project; Redo brings the batch back; the step on screen follows; nothing else is made', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  const { afterA, afterB } = twoSteps(f);
  const before = counts(f.db, f.contentId);
  const t = await openWorkspace(f);
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 2');
  const rev = getEditorDraft(f.db, f.contentId).rev;
  await t.waitFor(`${text('.edit-toolbar')}.includes("revision ${rev}")`);
  await t.evalJs('document.querySelector("[data-chg-back=\\"1\\"]").click()');
  await t.waitFor(`${text('[data-chg-status]')} === ${JSON.stringify(C.wentBack)}`);
  assert.deepEqual(projectOf(f), afterA, 'exactly the project before the AI batch');
  assert.equal(getEditorDraft(f.db, f.contentId).rev, rev + 1, 'one undo step: the batch is one step');
  assert.equal(await t.evalJs('document.querySelector("[data-chg-row=\\"1\\"]").dataset.applied'), 'false');
  await t.waitFor(`${text('.edit-toolbar')}.includes("revision ${rev + 1}")`);
  await t.evalJs('document.querySelector("[data-chg-redo]").click()');
  await t.waitFor(`${text('[data-chg-status]')} === ${JSON.stringify(C.redone)}`);
  assert.deepEqual(projectOf(f), afterB);
  await t.waitFor(`${text('.edit-toolbar')}.includes("revision ${rev + 2}")`);
  assert.deepEqual(quiet(counts(f.db, f.contentId)), quiet(before), 'no version, render, approval or job');
});

test('Go back before step 1 undoes both steps with real revisions, back to the opening project', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  const { original } = twoSteps(f);
  const t = await openWorkspace(f);
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 2');
  await t.evalJs('document.querySelector("[data-chg-back=\\"0\\"]").click()');
  await t.waitFor(`${text('[data-chg-status]')} === ${JSON.stringify(C.wentBack)}`);
  assert.deepEqual(projectOf(f), original);
  const undos = (await t.evalJs('window.__calls')).filter((c) => c.url.endsWith('/editor/undo'));
  assert.equal(undos.length, 2);
  assert.equal(undos[1].body.rev, undos[0].body.rev + 1, 'each call carries the rev the last answer gave');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-chg-back]").length'), 0);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-redo]").disabled'), false);
});

test('a second window changed the draft meanwhile: Go back stops at the conflict and shows the truth (real 409)', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  twoSteps(f);
  const t = await openWorkspace(f);
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 2');
  commandEditorDraft(f.db, f.contentId, getEditorDraft(f.db, f.contentId).rev, { type: 'captions.set', fontSize: 66 }); // another window
  await t.evalJs('document.querySelector("[data-chg-back=\\"0\\"]").click()');
  await t.waitFor(`${text('[data-chg-alert]')}.length > 0`);
  assert.match(await t.evalJs(text('[data-chg-alert]')), new RegExp(`^Stopped after 0 of 2 steps\\. ${C.conflict}`));
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  assert.equal(await t.evalJs(text('.chg-title')), 'Changes (3)', 'the list was read again');
});

test('the step ticks read the whole batch: a batch that holds captions.set ticks Captions; the active step never shows a tick', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  commandsEditorDraft(f.db, f.contentId, { commands: [{ type: 'pace.set', speed: 1.03 }, { type: 'captions.set', fontSize: 70 }], by: 'ai', why: 'x', expectedRev: getEditorDraft(f.db, f.contentId).rev });
  const t = await openWorkspace(f);
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 1');
  assert.equal(await t.evalJs('document.querySelector("#ew-tab-captions").classList.contains("done")'), true);
  assert.equal(await t.evalJs('document.querySelector("#ew-tab-captions .ew-num").textContent'), '✓');
  assert.equal(await t.evalJs('document.querySelector("#ew-tab-hook").classList.contains("done")'), false);
});

const editorReads = (t) => t.evalJs('window.__calls.filter((c) => c.method === "GET" && /\\/editor$/.test(c.url)).length');

test('flag on, a fresh draft with no steps: the empty log shows, and nothing in the page asks for anything but reads', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  const t = await openWorkspace(f);
  await t.waitFor('!document.querySelector("[data-ew-changes]").hidden');
  assert.equal(await t.evalJs(text('.chg-empty')), C.empty);
  // an empty error line must not look like an error to other code (studio-word-trim waits for ".alert.danger")
  assert.equal(await t.evalJs('document.querySelectorAll(".chg-alert.alert, .chg-alert.danger").length'), 0);
  assert.equal(await t.evalJs('window.__calls.filter((c) => c.method !== "GET").length'), 0);
});

test('flag off: the editor draws no Changes log and no suggestions, and makes no request for them (the page is as before R5)', { skip }, async () => {
  const off = await openWorkspace(jobFixture({ proposals: false }));
  await off.waitFor('document.querySelector(".ew-panel")');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(await off.evalJs('document.querySelectorAll("[data-ew-changes], [data-ew-suggest], .ew-changes, .ew-suggest, #chg-title, #sg-title").length'), 0, 'nothing new in the DOM');
  assert.equal(await off.evalJs('document.querySelectorAll("[data-chg-redo], [data-chg-back], [data-sg-request]").length'), 0, 'no Redo, no Go back, no box');
  assert.equal(await off.evalJs('document.querySelector(".ew-main").children.length'), 1, 'the step panel is the only block in the main column');
  assert.equal(await off.evalJs('window.__calls.filter((c) => /\\/editor\\/(proposal|propose|history)/.test(c.url)).length'), 0, 'no suggestion or history request');
  const readsOff = await editorReads(off);
  const on = await openWorkspace(jobFixture({ proposals: true }));
  await on.waitFor('document.querySelector("[data-chg-body]")');
  assert.equal(await editorReads(on), readsOff + 1, 'flag on adds exactly the log\'s own read of the draft; flag off adds none');
});

test('flag off: the owner\'s own Undo and Redo of the editor still work', { skip }, async () => {
  const f = jobFixture({ proposals: false });
  const original = projectOf(f);
  commandEditorDraft(f.db, f.contentId, getEditorDraft(f.db, f.contentId).rev, { type: 'captions.set', fontSize: 70 });
  const afterA = projectOf(f);
  const rev = getEditorDraft(f.db, f.contentId).rev;
  const t = await openWorkspace(f);
  await t.waitFor(`${text('.edit-toolbar')}.includes("revision ${rev}")`);
  await t.waitFor('document.querySelector("[data-undo]") && !document.querySelector("[data-undo]").disabled');
  await t.evalJs('document.querySelector("[data-undo]").click()');
  await t.waitFor(`${text('.edit-toolbar')}.includes("revision ${rev + 1}")`);
  assert.deepEqual(projectOf(f), original);
  await t.waitFor('document.querySelector("[data-redo]") && !document.querySelector("[data-redo]").disabled');
  await t.evalJs('document.querySelector("[data-redo]").click()');
  await t.waitFor(`${text('.edit-toolbar')}.includes("revision ${rev + 2}")`);
  assert.deepEqual(projectOf(f), afterA);
});
