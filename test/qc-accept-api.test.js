// QC single tick, through the HTTP route: GET /api/content/:id says what the tick may accept and what is hard; POST
// /api/content/:id/approve takes { accept } next to the old { overrides }; malicious bodies are refused; the guard in
// front of every write (laptop session or paired phone, Origin, CSRF) is the only way in. No ffmpeg, no browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, fail, send, createGuard } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';

const TASTE = { id: 'series.length', status: 'fail', label: 'Length keeps the series promise', group: 'Craft', detail: '32.2s for "AI in 30 Seconds" (≤ 30s).', fix: 'Tighten the script.' };
const TASTE2 = { id: 'hook.matches', status: 'fail', label: 'Hook opens the video', group: 'Craft', detail: 'Scene 1 narration does not start with the recommended hook.' };
const HARD = { id: 'facts.pack', status: 'fail', label: 'Only fact-pack facts', group: 'Accuracy', detail: 's2: "550" is in no confirmed fact', fix: 'Say it without that number, or cut the line.' };
const MANUAL = { id: 'disclosure.ai', status: 'manual', label: 'AI disclosure', group: 'Platform', detail: 'Check settings' };

async function serve(t, db, settings) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: null });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      req.viaPhone = req.headers['x-test-phone'] === '1'; // what createGuard decided (tested on its own below)
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    return { status: res.status, data: json?.data, error: json?.error };
  };
  return call;
}

async function video(t, checks) {
  const db = freshDb('qc-accept-api');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'API tick', series: 'ai-in-30', pillar: 'tutorial' });
  const ver = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, ver.id, { qcResult: checks.some((c) => c.status === 'fail') ? 'fail' : 'warn', checks });
  const call = await serve(t, db, settings);
  return { db, item, ver, renderId, call };
}

const tickOf = (d) => ({ renderId: d.qcAccept.renderId, checks: d.qcAccept.acceptable });

test('GET /api/content/:id: qcAccept lists the taste fails with findings, the hard fails with a plain reason, the render and version', async (t) => {
  const { item, ver, renderId, call } = await video(t, [TASTE, HARD, MANUAL]);
  const { status, data } = await call('GET', `/api/content/${item.id}`);
  assert.equal(status, 200);
  assert.equal(data.qcAccept.renderId, renderId);
  assert.equal(data.qcAccept.versionId, ver.id);
  assert.deepEqual(data.qcAccept.acceptable.map((c) => c.id), ['series.length']);
  assert.match(data.qcAccept.acceptable[0].finding, /^[0-9a-f]{16}$/);
  assert.deepEqual(data.qcAccept.hard.map((c) => c.id), ['facts.pack']);
  assert.match(data.qcAccept.hard[0].why, /Honesty/);
  assert.equal(data.qcAccept.accepted, null);
  assert.equal(data.qcAccept.stale, null);
  assert.ok(!JSON.stringify(data.qcAccept).includes('reason'), 'no reason text in the tick view');
});

test('POST approve with the tick: approved, then GET says "accepted by you" with the time and the checks', async (t) => {
  const { db, item, ver, call } = await video(t, [TASTE, TASTE2, MANUAL]);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const r = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: ['disclosure.ai'], accept: tickOf(d) });
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.data.decision, 'approved');
  const after = (await call('GET', `/api/content/${item.id}`)).data;
  assert.equal(after.item.state, 'approved');
  assert.equal(after.reviewRequired, false);
  assert.deepEqual(after.qcAccept.accepted.checks.map((c) => c.id), ['series.length', 'hook.matches']);
  assert.equal(after.qcAccept.accepted.checks[0].label, 'Length keeps the series promise');
  assert.ok(after.qcAccept.accepted.at);
  assert.equal(after.qcAccept.stale, null);
  const audit = JSON.parse(db.get("SELECT details_json FROM audit_log WHERE action = 'qc.accept'").details_json);
  assert.equal(audit.device, 'laptop');
  assert.match(JSON.parse(db.get('SELECT overrides_json FROM approvals').overrides_json)[0].reason, /\(\d{1,2} \w{3} \d{4}, \d{2}:\d{2}\)$/, 'dated in his time zone');
});

test('POST approve with the tick from the paired phone: allowed, recorded as the phone', async (t) => {
  const { db, item, ver, call } = await video(t, [TASTE]);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const r = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: [], accept: tickOf(d) }, { 'x-test-phone': '1' });
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(JSON.parse(db.get("SELECT details_json FROM audit_log WHERE action = 'qc.accept'").details_json).device, 'phone');
});

test('POST approve binds manual checks to the render and QC report the browser showed', async (t) => {
  const { db, item, ver, call } = await video(t, [MANUAL]);
  const url = `/api/content/${item.id}`;
  const shown = (await call('GET', url)).data;
  const reviewed = { versionId: ver.id, renderId: shown.render.id, qcId: shown.qc.id, acknowledged: [MANUAL.id] };
  db.run(`INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at)
    SELECT 'qc_again', content_id, version_id, render_id, result, checks_json, created_at FROM qc_reports WHERE id = ?`, shown.qc.id);
  const staleChecks = await call('POST', `${url}/approve`, reviewed);
  assert.equal(staleChecks.status, 409);
  assert.match(staleChecks.error.message, /Quality checks ran again/);

  await fakeRenderAndQc(db, item.id, ver.id, { qcResult: 'warn', checks: [MANUAL] });
  const staleRender = await call('POST', `${url}/approve`, { ...reviewed, qcId: 'qc_again' });
  assert.equal(staleRender.status, 409);
  assert.match(staleRender.error.message, /newer render/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals').n, 0);

  const fresh = (await call('GET', url)).data;
  const approved = await call('POST', `${url}/approve`, { ...reviewed, renderId: fresh.render.id, qcId: fresh.qc.id });
  assert.equal(approved.status, 200, JSON.stringify(approved.error));
  assert.equal(approved.data.render_id, fresh.render.id);
});

test('POST approve: malicious and broken bodies are refused and nothing is approved', async (t) => {
  const { db, item, ver, call } = await video(t, [TASTE, MANUAL]);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const good = tickOf(d);
  const bodies = [
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: 'yes' }, 422],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: [good] }, 422],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: { renderId: good.renderId } }, 422],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: { ...good, checks: [{ id: 'series.length', finding: 12 }] } }, 422],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: { ...good, checks: [{ id: 'nope.unknown', finding: 'abc' }, ...good.checks] } }, 409],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: { ...good, renderId: 'rnd_someone_else' } }, 409],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: { ...good, checks: [{ id: 'series.length', finding: '0000000000000000' }] } }, 409],
    [{ versionId: 'ver_other', acknowledged: ['disclosure.ai'], accept: good }, 409],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], accept: { ...good, checks: [{ ...good.checks[0], id: { toString: 'x' } }] } }, 422],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], overrides: [{ id: 'series.length', reason: 'ok', accepted: true }] }, 422],
    // security review M1: a typed body is held to the render and the finding it names, and to the original checks
    [{ versionId: ver.id, renderId: 'rnd_old', acknowledged: ['disclosure.ai'], overrides: [{ id: 'series.length', reason: 'Two seconds over is fine', finding: good.checks[0].finding }] }, 409],
    // round 3: the binding is required; a bare typed reason is refused
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], overrides: [{ id: 'series.length', reason: 'Two seconds over is fine' }] }, 422],
    [{ versionId: ver.id, renderId: good.renderId, acknowledged: ['disclosure.ai'], overrides: [{ id: 'series.length', reason: 'Two seconds over is fine' }] }, 422],
    [{ versionId: ver.id, renderId: good.renderId, acknowledged: ['disclosure.ai'], overrides: [{ id: 'series.length', reason: 'Two seconds over is fine', finding: '0000000000000000' }] }, 409],
    [{ versionId: ver.id, acknowledged: ['disclosure.ai'], overrides: Array.from({ length: 11 }, () => ({ id: 'series.length', reason: 'Two seconds over is fine' })) }, 422],
  ];
  for (const [body, want] of bodies) {
    const r = await call('POST', `/api/content/${item.id}/approve`, body);
    assert.equal(r.status, want, `${JSON.stringify(body).slice(0, 140)} -> ${r.status} ${JSON.stringify(r.error)}`);
  }
  assert.equal(db.get("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved'").n, 0);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'qc.accept'").n, 0);
});

test('POST approve: a hard blocker cannot be ticked away; the 409 says what to fix', async (t) => {
  const { db, item, ver, call } = await video(t, [TASTE, HARD]);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const r = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: [], accept: tickOf(d) });
  assert.equal(r.status, 409);
  assert.match(r.error.message, /facts\.pack/);
  const smuggled = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: [], accept: { ...tickOf(d), checks: [...d.qcAccept.acceptable, { id: 'facts.pack', finding: 'abcdabcdabcdabcd' }] } });
  assert.equal(smuggled.status, 422, 'a hard check named in the tick');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved'").n, 0);
});

test('a typed-reason body that names its render and finding still approves', async (t) => {
  const { item, ver, call } = await video(t, [TASTE]);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const r = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, renderId: d.qcAccept.renderId, acknowledged: [], overrides: [{ id: 'series.length', reason: 'Two seconds over is fine', finding: d.qcAccept.acceptable[0].finding }] });
  assert.equal(r.status, 200, JSON.stringify(r.error));
});

test('stale after a change: a re-render after his tick-approval shows stale (not accepted) and blocks the gates', async (t) => {
  const { db, item, ver, call } = await video(t, [TASTE]);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  assert.equal((await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: [], accept: tickOf(d) })).status, 200);
  // A new render of the same version (and its report) after the approval.
  await fakeRenderAndQc(db, item.id, ver.id, { qcResult: 'fail', checks: [TASTE] });
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", item.id);
  const after = (await call('GET', `/api/content/${item.id}`)).data;
  assert.equal(after.reviewRequired, true, 'the export and publish gates refuse this render');
  assert.equal(after.qcAccept.accepted, null);
  assert.equal(after.qcAccept.stale.count, 1);
  assert.ok(after.qcAccept.stale.at);
});

test('the guard in front of the approve route: no session 401, bad CSRF 403, bad origin 403; the paired phone passes (it may approve)', () => {
  const phone = { host: () => 'laptop.tail1.ts.net', check: (token) => (token === 'good-phone-key' ? { id: 'ph_1' } : null) };
  const guard = createGuard({ port: 8794, csrfToken: 'tok', sessionKey: 'sess', phone });
  const path = '/api/content/cnt_1/approve';
  const req = (headers) => ({ method: 'POST', headers: { host: '127.0.0.1:8794', ...headers } });
  const code = (fn) => { try { fn(); return 'ok'; } catch (err) { return `${err.status} ${err.code}`; } };
  assert.equal(code(() => guard(req({ 'x-csrf-token': 'tok' }), path)), '401 unauthenticated');
  assert.equal(code(() => guard(req({ cookie: 'asm_session=sess' }), path)), '403 csrf');
  assert.equal(code(() => guard(req({ cookie: 'asm_session=sess', 'x-csrf-token': 'tok', origin: 'https://evil.example' }), path)), '403 bad_origin');
  assert.equal(code(() => guard(req({ cookie: 'asm_session=sess', 'x-csrf-token': 'tok', origin: 'http://127.0.0.1:8794' }), path)), 'ok');
  const phoneReq = (headers) => ({ method: 'POST', headers: { host: 'laptop.tail1.ts.net', origin: 'https://laptop.tail1.ts.net', 'x-csrf-token': 'tok', ...headers } });
  assert.equal(code(() => guard(phoneReq({}), path)), '401 phone_unpaired');
  assert.equal(code(() => guard(phoneReq({ cookie: 'asm_phone=good-phone-key' }), path)), 'ok');
  assert.equal(guard(phoneReq({ cookie: 'asm_phone=good-phone-key' }), path).viaPhone, true);
  assert.equal(code(() => guard(phoneReq({ cookie: 'asm_phone=good-phone-key', 'tailscale-funnel-request': '1' }), path)), '403 bad_host', 'the public internet never');
});

test('final review L2: a body that leaves out a manual check he did not tick is refused (422), nothing approved', async (t) => {
  const { db, item, ver, call } = await video(t, [MANUAL]);
  const r = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: [] });
  assert.equal(r.status, 422, JSON.stringify(r.error));
  assert.match(r.error.message, /acknowledged/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved'").n, 0);
});
