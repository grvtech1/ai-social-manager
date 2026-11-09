// The screen confirmation through the HTTP route: GET /api/content/:id gives the flagged screens as evidence (where each plays,
// what the scan found, a picture for a still) bound to the render and the finding; POST approve takes { privacy } next to
// { accept }; malicious bodies are refused; after approving, the video says the screens were checked. No ffmpeg, no browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';

const TASTE = { id: 'series.length', status: 'fail', label: 'Length keeps the series promise', group: 'Craft', detail: '32.2s for "AI in 30 Seconds" (≤ 30s).' };
const HARD = { id: 'facts.pack', status: 'fail', label: 'Only fact-pack facts', group: 'Accuracy', detail: 's2: "550" is in no confirmed fact' };

async function serve(t, db, settings) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: null });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      req.viaPhone = req.headers['x-test-phone'] === '1';
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (method, p, body, headers = {}) => {
    const res = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    return { status: res.status, data: json?.data, error: json?.error };
  };
}

function screenAsset(db, contentId, kind, name) {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}-${name}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  db.run("INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, content_id, original_name, privacy_checked, created_at) VALUES (?, ?, ?, 'sha', 'user_upload', 'owned', ?, ?, 0, ?)", id, kind, file, contentId, name, nowIso());
  return id;
}

async function video(t, { also = [] } = {}) {
  const db = freshDb('privacy-api');
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Screens API', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const rec = screenAsset(db, item.id, 'screen_recording', 'scene2-screen.mp4');
  const shot = screenAsset(db, item.id, 'screenshot', 'scene3-screen.png');
  const media = (assetId) => ({ type: 'media', assetId, label: 'Real screen recording' });
  const ver = addVersion(db, item.id, { ...base, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, visual: media(rec) } : i === 2 ? { ...s, visual: media(shot) } : s)) }, { createdBy: 'template' });
  const P = { id: 'privacy.media', status: 'fail', label: 'Screens show no private information', group: 'Privacy', detail: 'Not yet privacy-checked: scene2-screen.mp4, scene3-screen.png.', fix: 'Look at each one.' };
  const { renderId } = await fakeRenderAndQc(db, item.id, ver.id, { qcResult: 'fail', checks: [P, ...also] });
  const timings = { scenes: ver.package.scenes.map((s, i) => ({ sceneId: s.id, start: i * 4, end: i * 4 + 4 })) };
  const assets = [{ kind: 'screen_recording', name: 'scene2-screen.mp4', assetId: rec }, { kind: 'screenshot', name: 'scene3-screen.png', assetId: shot }];
  db.run('UPDATE renders SET timings_json = ?, assets_json = ? WHERE id = ?', JSON.stringify(timings), JSON.stringify(assets), renderId);
  return { db, item, ver, renderId, rec, shot, call: await serve(t, db, settings) };
}

const bodyOf = (d) => ({ renderId: d.qcAccept.renderId, finding: d.qcAccept.privacy.finding, groups: d.qcAccept.privacy.groups.map((g) => g.key) });

test('GET: the flagged screens as evidence (kind, moments, scan words, a picture only for a still), bound to the render and finding', async (t) => {
  const { item, renderId, rec, shot, call } = await video(t);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  assert.equal(d.qcAccept.renderId, renderId);
  assert.match(d.qcAccept.privacy.finding, /^[0-9a-f]{16}$/);
  const [a, b] = d.qcAccept.privacy.groups;
  assert.deepEqual([a.key, b.key], [rec, shot]);
  assert.deepEqual(a.moments, [{ start: 4, end: 8 }]);
  assert.equal(a.kind, 'screen recording');
  assert.equal(a.url, null, 'no picture for a recording: the moments play in the player');
  assert.match(b.url, /^\/files\//);
  assert.equal(b.path, undefined, 'no file path leaves the server');
  assert.ok(d.qcAccept.hard.some((h) => h.id === 'privacy.media'));
  assert.deepEqual(d.qcAccept.screens, { checked: null, stale: null });
});

test('POST approve with the screen confirmation: approved; then GET says the screens were checked by him', async (t) => {
  const { db, item, ver, call } = await video(t);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const r = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: ['disclosure.ai'], privacy: bodyOf(d) }, { 'x-test-phone': '1' });
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const after = (await call('GET', `/api/content/${item.id}`)).data;
  assert.equal(after.item.state, 'approved');
  assert.ok(after.qcAccept.screens.checked.at);
  assert.equal(JSON.parse(db.get("SELECT details_json FROM audit_log WHERE action = 'qc.privacy_confirm'").details_json).device, 'phone', 'the phone follows the approve rule');
});

test('POST approve: malicious and stale screen bodies are refused and nothing is approved', async (t) => {
  const { db, item, ver, call } = await video(t);
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const good = bodyOf(d);
  const cases = [
    [{ ...good, groups: ['ast_unknown'] }, 409],
    [{ ...good, groups: [good.groups[0]] }, 422],
    [{ ...good, renderId: 'rnd_other_video' }, 409],
    [{ ...good, finding: 'ffffffffffffffff' }, 409],
    [{ ...good, id: 'facts.pack' }, 422],
    [{ ...good, groups: 'all' }, 422],
    [[good], 422],
    ['yes', 422],
  ];
  for (const [privacy, want] of cases) {
    const r = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: ['disclosure.ai'], privacy });
    assert.equal(r.status, want, `${JSON.stringify(privacy).slice(0, 120)} -> ${r.status} ${JSON.stringify(r.error)}`);
  }
  assert.equal(db.get("SELECT COUNT(*) AS n FROM approvals WHERE decision = 'approved'").n, 0);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'qc.privacy_confirm'").n, 0);
});

test('POST approve: the screen confirmation never clears another hard check, and the tick never clears the screens', async (t) => {
  const { item, ver, call } = await video(t, { also: [HARD, TASTE] });
  const d = (await call('GET', `/api/content/${item.id}`)).data;
  const tick = { renderId: d.qcAccept.renderId, checks: d.qcAccept.acceptable };
  const both = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: ['disclosure.ai'], privacy: bodyOf(d), accept: tick });
  assert.equal(both.status, 409);
  assert.match(both.error.message, /facts\.pack/);
  assert.doesNotMatch(both.error.message, /privacy\.media|series\.length/);
  const tickOnly = await call('POST', `/api/content/${item.id}/approve`, { versionId: ver.id, acknowledged: ['disclosure.ai'], accept: { ...tick, checks: [...tick.checks, { id: 'privacy.media', finding: d.qcAccept.privacy.finding }] } });
  assert.equal(tickOnly.status, 422, 'privacy.media named in the tick');
});
