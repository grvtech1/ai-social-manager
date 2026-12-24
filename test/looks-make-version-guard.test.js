// P01 A2: a change from the Make screen is made only on the script version that screen showed. Line revs alone do not say
// that: a new version can keep every line's rev. GET Make names the version; Mix, One look, Remake and Next: Check send it back
// and a page that is older (or does not send it) gets a 409 Reload with nothing written: no version, job, pick or approval change.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { addVersion, currentVersion } from '../src/content/store.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { paths } from '../src/config.js';
import { applyLooksToVideo } from '../src/looks/apply-service.js';
import { remakeShot } from '../src/looks/remake-service.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { quiet } from './p1b-fixtures.js';
import { OK_CHECKS, SIGNAL_DEPS, SPLIT, approvalState, setupScript } from './looks-make-helpers.js';

async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.viaPhone = false;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

/** A scripted video whose every line is a Text card (ready at once), so a fresh Next: Check would go through. */
function setup() {
  const f = setupScript({ presenter: SPLIT });
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  registerShotsMake(router, ctx, registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS }));
  const id = f.item.id;
  const entries = f.pkg.scenes.map((s) => ({ lineId: s.id, look: 'text', reason: '', textHash: lineHash(s.narration), words: wordsOf(s.narration), rev: 0 }));
  applyPlan(f.db, { contentId: id, versionId: f.version.id, entries, source: 'owner', actor: 'owner', replaceOwner: true });
  const read = async () => (await call(router, 'GET', `/api/content/${id}/make`)).body.data;
  const revsOf = (data) => Object.fromEntries(data.lines.map((l) => [l.lineId, l.rev]));
  return {
    ...f, id, router, read, revsOf,
    apply: (body) => call(router, 'POST', `/api/content/${id}/looks/apply`, body),
    mix: (body) => call(router, 'POST', `/api/content/${id}/looks/mix`, body),
    remake: (lineId, body) => call(router, 'POST', `/api/content/${id}/shots/${lineId}/remake`, body),
    /** A new version of the script with the very same lines (as a voice pin or a caption edit makes): no line rev moves. */
    sameLinesVersion: () => addVersion(f.db, id, currentVersion(f.db, id).package, { createdBy: 'test', note: 'Same lines' }),
    rows: () => JSON.stringify(listRows(f.db, id)),
    picks: () => f.db.get('SELECT COUNT(*) AS n FROM ai_picks WHERE content_id = ?', id).n,
    shotJobs: () => f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'shot.render'").n,
  };
}

/** Everything a refusal must leave alone: approvals, posts, versions, jobs, look rows and picks. */
const snapshot = (f) => JSON.stringify({ a: approvalState(f.db, f.id), rows: f.rows(), picks: f.picks() });

/** An old tab: the screen was read, then a new version came with the same line revs. */
async function oldTab(f) {
  const seen = await f.read();
  const versionId = f.version.id;
  f.sameLinesVersion();
  assert.notEqual(currentVersion(f.db, f.id).id, versionId);
  assert.deepEqual(f.revsOf(await f.read()), f.revsOf(seen), 'precondition: the new version keeps every line rev');
  return { revs: f.revsOf(seen), versionId };
}

const refused = async (f, send, status, code) => {
  const before = snapshot(f);
  const reply = await send();
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.body.ok, false);
  if (code) assert.equal(reply.body.error.code, code, JSON.stringify(reply.body.error));
  assert.equal(snapshot(f), before, 'a refusal writes nothing');
  return reply.body.error;
};

test('GET Make names the script version the screen shows', async () => {
  const f = setup();
  assert.equal((await f.read()).versionId, f.version.id);
  f.sameLinesVersion();
  assert.equal((await f.read()).versionId, currentVersion(f.db, f.id).id);
});

test('Next: Check from the screen it shows: 202, one new version and one render', async () => {
  const f = setup();
  const data = await f.read();
  const versions = f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.id).n;
  const reply = await f.apply({ revs: f.revsOf(data), versionId: data.versionId });
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.id).n, versions + 1);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1);
});

test('Next: Check from a tab opened before a new version with the same line revs: 409 Reload, nothing written', async () => {
  const f = setup();
  const seen = await oldTab(f);
  const error = await refused(f, () => f.apply(seen), 409, 'conflict');
  assert.match(error.message, /Reload/);
});

test('Next: Check from an old tab sending today\'s body (revs only, no version): 409 Reload, nothing written', async () => {
  const f = setup();
  const { revs } = await oldTab(f);
  await refused(f, () => f.apply({ revs }), 409, 'conflict');
});

test('Mix from an old tab sending today\'s body (no version): 409, no look row and no pick written', async () => {
  const f = setup();
  const { revs } = await oldTab(f);
  await refused(f, () => f.mix({ mode: 'mix', revs }), 409, 'conflict');
});

test('Mix from an old tab: 409, no look row and no pick written', async () => {
  const f = setup();
  const seen = await oldTab(f);
  await refused(f, () => f.mix({ mode: 'mix', ...seen }), 409, 'conflict');
});

test('Mix with no revs at all is refused like One look (the screen always sends them)', async () => {
  const f = setup();
  const data = await f.read();
  await refused(f, () => f.mix({ mode: 'mix', versionId: data.versionId }), 422);
});

test('One look from an old tab: 409, his picks stay', async () => {
  const f = setup();
  const seen = await oldTab(f);
  await refused(f, () => f.mix({ mode: 'one', look: 'face', ...seen }), 409, 'conflict');
});

test('Make it again from an old tab or an older page: 409, no shot job queued', async () => {
  const f = setup();
  const seen = await oldTab(f);
  f.db.run("UPDATE line_looks SET look = 'screen' WHERE content_id = ? AND line_id = 's1'", f.id);
  assert.equal(f.shotJobs(), 0);
  await refused(f, () => f.remake('s1', { versionId: seen.versionId }), 409, 'conflict');
  await refused(f, () => f.remake('s1', {}), 409, 'conflict');
  assert.equal(f.shotJobs(), 0);
});

test('the version moves while Next: Check waits on its checks: 409, nothing written (the last write rechecks)', async () => {
  const f = setup();
  const data = await f.read();
  const before = snapshot(f);
  let moved = null;
  const beforeWrite = () => { moved = snapshot(f); f.sameLinesVersion(); };
  await assert.rejects(
    applyLooksToVideo({ db: f.db, settings: f.settings, secrets: { has: () => false }, log: quiet }, f.id,
      { revs: new Map(Object.entries(f.revsOf(data))), versionId: data.versionId ?? f.version.id },
      { checks: OK_CHECKS, deps: SIGNAL_DEPS, beforeWrite }),
    (err) => err.status === 409,
  );
  assert.equal(moved, before);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0, 'no render');
});

test('a double press of Next: Check leaves one logical change: one new version and one render', async () => {
  const f = setup();
  const data = await f.read();
  const body = { revs: f.revsOf(data), versionId: data.versionId };
  const versions = f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.id).n;
  const [a, b] = await Promise.all([f.apply(body), f.apply(body)]);
  assert.deepEqual([a.status, b.status].sort(), [202, 409]);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.id).n, versions + 1);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1);
});

test('the look moves while Make it again waits on its checks (another tab): 409, no shot made or queued for the old look', async () => {
  const f = setup();
  const { versionId } = await f.read();
  const before = snapshot(f);
  let moved = null;
  const deps = {
    ...SIGNAL_DEPS,
    engineMissing: async () => {
      f.db.run("UPDATE line_looks SET look = 'screen', rev = rev + 1 WHERE content_id = ? AND line_id = 's1'", f.id);
      moved = snapshot(f);
      return [];
    },
  };
  const ctx = { db: f.db, settings: f.settings, dataDir: paths.data, secrets: { has: () => false }, log: quiet };
  await assert.rejects(remakeShot(ctx, f.id, 's1', { versionId }, { checks: OK_CHECKS, deps }), (err) => err.status === 409);
  assert.notEqual(moved, null, 'the look moved during the checks');
  assert.notEqual(moved, before);
  assert.equal(snapshot(f), moved, 'nothing written after the move');
  assert.equal(f.shotJobs(), 0);
});
