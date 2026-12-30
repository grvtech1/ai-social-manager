// R5 P5a: the Suggest edits panel inside the real editor workspace (#/editor/<id>), talking to the REAL editor and suggestion
// routes on a fresh test database (a fake free-AI answer, no network, no app server, no live data). Checks that the panel
// shows only when the feature is on, that asking queues one job and nothing else, that "Use selected" writes one batch into
// the draft as the AI author, and that no version, render, approval or other job is made by any of it.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-suggest-integration.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, ok } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';
import { registerEditorPropose } from '../src/web/api-editor-propose.js';
import { currentVersion } from '../src/content/store.js';
import { claimNext, complete } from '../src/jobs/queue.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { REFUSAL } from '../src/content/edit-propose/policy.js';
import { EDITOR_SUGGEST as S } from '../public/js/strings.js';
import { GOOD, answer, counts, jobFixture, mockAi, noGeminiKey, runArgs, storeProposal } from './edit-propose-job-helpers.js';
import { boot, closeAfter, hooks, skip } from './editor-suggest-browser-helpers.js';

closeAfter(test.after);

const HEAD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="csrf-token" content="fixture"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/editor.css"><link rel="stylesheet" href="/css/editor-workspace.css"></head>';
const PAGE = `${HEAD}<body><main id="view"></main><div id="toasts"></div><script type="module" src="/workspace.js"></script></body></html>`;
const SCRIPT = `
import { api, state } from '/js/lib.js';
import { mountWorkspace } from '/js/views/editor-workspace.js';
const real = window.fetch.bind(window);
window.__calls = [];
window.fetch = (url, o = {}) => { window.__calls.push({ method: o.method ?? 'GET', url: String(url), body: o.body ? JSON.parse(o.body) : null }); return real(url, o); };
const f = await api('GET', '/api/fixture');
state.settings = f.settings;
window.__ws = await mountWorkspace(document.getElementById('view'), { id: f.detail.item.id, load: async () => ({ d: (await api('GET', '/api/fixture')).detail, jobs: [] }) });
window.__ready = true;
`;

/** Real routes over the fixture's database; the workspace page is served next to the app's public files. */
function serve(f, secrets = f.secrets) {
  const router = createRouter();
  const getSettings = () => f.settings;
  registerEditor(router, { db: f.db, getSettings });
  registerEditorResources(router, { db: f.db });
  registerEditorPropose(router, { db: f.db, secrets, getSettings });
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

async function openWorkspace(f, width = 1440, secrets = f.secrets) {
  serve(f, secrets);
  const t = await boot();
  await t.goto('/workspace.html', { width });
  await t.waitFor('window.__ready === true', 20000);
  return t;
}
const suggestCalls = (t) => t.evalJs('window.__calls.filter((c) => c.url.includes("/editor/proposal") || c.url.includes("/editor/propose")).map((c) => c.method + " " + c.url.split("/editor/")[1])');
const text = (sel) => `(document.querySelector('${sel}')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;
const quiet = (c) => ({ versions: c.versions, renders: c.renders, otherJobs: c.otherJobs, approvals: c.approvals, state: c.state, current: c.current, approved: c.approved });

test('flag off: the workspace opens with no suggestions panel at all and asks the server nothing about suggestions', { skip }, async () => {
  const f = jobFixture({ proposals: false });
  const t = await openWorkspace(f);
  await t.waitFor('document.querySelector(".ew-panel")');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(await t.evalJs('document.querySelectorAll("[data-ew-suggest], .ew-suggest, #sg-title, [data-sg-request]").length'), 0);
  assert.deepEqual(await suggestCalls(t), [], 'no probe, so no 404 in the console');
});

test('flag on, a stored suggestion: three cards, tick two, Use selected writes one AI batch into the draft and nothing else', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  await storeProposal(f, [GOOD.pace, GOOD.music, GOOD.caption]);
  const t = await openWorkspace(f);
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  assert.equal(await t.evalJs('[...document.querySelectorAll("[data-sg-pick]")].some((c) => c.checked)'), false);
  const paceCard = await t.evalJs(text('[data-sg-card="0"]'));
  // with the server diff (GET /proposal after feat/r5-p3-harden) the card shows the pace before and after; without it, the command sentence
  assert.match(paceCard, /Pace(: 1\.00x to 1\.03x| becomes 1\.03x)/, 'the card says what the pace change is');
  assert.doesNotMatch(paceCard, /not set|Video:/, 'no render means no video length line, and never "not set to not set"');
  const before = counts(f.db, f.contentId);
  await t.evalJs('document.querySelector("[data-sg-card=\\"0\\"] [data-sg-pick]").click(); document.querySelector("[data-sg-card=\\"1\\"] [data-sg-pick]").click(); document.querySelector("[data-sg-use]").click()');
  await t.waitFor(`${text('[data-sg-status]')} === ${JSON.stringify(S.appliedMessage)}`);
  const after = counts(f.db, f.contentId);
  assert.deepEqual(quiet(after), quiet(before), 'no version, render, approval or job was made');
  assert.equal(after.rev.rev, before.rev.rev + 1, 'one batch is one step');
  const log = JSON.parse(f.db.get('SELECT commands_json FROM edit_drafts WHERE content_id = ?', f.contentId).commands_json);
  assert.equal(log.length, 1);
  assert.equal(log[0].by, 'ai');
  assert.deepEqual(log[0].batch.commands.map((c) => c.type), ['pace.set', 'music.set']);
  await t.waitFor(`${text('.ew-draft')}.includes("Unsaved")`);
  assert.equal(await t.evalJs('document.activeElement === document.querySelector("[data-sg-request]")'), true);
  const calls = await suggestCalls(t);
  assert.ok(calls.includes('POST proposal/accept'));
  const posted = await t.evalJs('window.__calls.filter((c) => c.method === "POST" && c.url.includes("/editor/proposal/accept")).map((c) => c.body.pick)');
  assert.deepEqual(posted, [[0, 1]], 'exactly the two ticked cards were sent, once');
  assert.equal(await t.evalJs('window.__calls.filter((c) => /regenerate|render|apply|approve|publish/.test(c.url)).length'), 0, 'the panel never reaches render, apply, approval or publish');
});

test('flag on: asking queues exactly one suggestion job, then the answer appears by itself', { skip, timeout: 60000 }, async () => {
  const f = jobFixture({ proposals: true });
  const before = counts(f.db, f.contentId);
  const t = await openWorkspace(f, 390);
  await t.waitFor('!document.querySelector("[data-ew-suggest]").hidden');
  await t.evalJs('document.querySelector("[data-sg-request]").value = "make the first part a bit faster"; document.querySelector("[data-sg-ask]").click()');
  await t.waitFor(`${text('[data-sg-status]')}.includes(${JSON.stringify(S.asking)})`);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.edit_propose'").n, 1);
  assert.deepEqual(quiet(counts(f.db, f.contentId)), quiet(before), 'asking makes no version, render or other job');
  const job = claimNext(f.db, 'test-worker', 60_000);
  const { request } = job.payload;
  assert.equal(request, 'make the first part a bit faster');
  complete(f.db, job.id, await proposeEdits(runArgs(f, mockAi(answer(GOOD.pace)), { jobId: job.id, request })));
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 1', 12000);
  assert.equal(await t.evalJs(text('[data-sg-status]')), '1 change suggested');
  assert.equal(await t.evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways scroll at 390');
});

test('no free key: Ask says what is missing and sends nothing', { skip }, async () => {
  const f = jobFixture({ proposals: true });
  const t = await openWorkspace(f, 1440, noGeminiKey);
  await t.waitFor('!document.querySelector("[data-ew-suggest]").hidden');
  await t.evalJs('document.querySelector("[data-sg-request]").value = "cut the slips"; document.querySelector("[data-sg-ask]").click()');
  await t.waitFor('document.querySelector("[data-sg-alert]").textContent.length > 0');
  assert.equal(await t.evalJs(text('[data-sg-alert]')), S.errors.suggest_no_ai);
  assert.equal((await suggestCalls(t)).filter((c) => c.startsWith('POST')).length, 0);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.edit_propose'").n, 0);
});

test('a Stage or 3D version cannot get suggestions: the server reason is shown as the answer to Ask', { skip }, async () => {
  const f = jobFixture({ proposals: true, createdBy: 'import' });
  const t = await openWorkspace(f);
  await t.waitFor('!document.querySelector("[data-ew-suggest]").hidden');
  await t.evalJs('document.querySelector("[data-sg-request]").value = "cut the slips"; document.querySelector("[data-sg-ask]").click()');
  await t.waitFor('document.querySelector("[data-sg-alert]").textContent.length > 0');
  assert.equal(await t.evalJs(text('[data-sg-alert]')), REFUSAL.baked);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.edit_propose'").n, 0);
});
