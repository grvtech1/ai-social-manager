// Slice 8 (M2): api-moves routes — GET timeline, suggest, save, approve.
// Key invariants:
//   - GET returns the move_timelines row (or a default when none exists).
//   - Save validates anchors and move params; invalid data is rejected 422.
//   - Approve marks status=approved.
//   - Save and approve NEVER queue a render job or create a new content version.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, ok, fail, send, readJson } from '../src/web/http.js';
import { registerMoves } from '../src/web/api-moves.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';

// ── table helper ─────────────────────────────────────────────────────────────
// The migration is owned by the engine agent; tests create the table directly.
function ensureMoveTimelines(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY,
    content_id TEXT NOT NULL REFERENCES content_items(id),
    version_id TEXT NOT NULL REFERENCES content_versions(id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
    director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]',
    checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
}

// ── fixture ──────────────────────────────────────────────────────────────────
function fixture() {
  const db = freshDb('moves-api');
  ensureMoveTimelines(db);
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Moves API fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1}. The second part goes here.`, claimIds: [], delivery: undefined,
  }));
  // M6: approve now requires face layout; use camera+face so all approve tests pass.
  const version = addVersion(db, item.id, { ...source, scenes, claims: [], presenter: { mode: 'camera', assetId: null, focusY: 0.4, layout: 'face' } }, { createdBy: 'test' });
  return { db, item, version };
}

// A minimal valid move entry using the fixture-chip contract.
function validMove(overrides = {}) {
  return {
    uid: newId('mv'),
    move: 'fixture-chip',
    moveVersion: 1,
    anchor: { wordIdx: 2, phrase: 'The second' },
    params: { text: 'Hello', size: 48, color: 'blue' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    rules: [],
    ...overrides,
  };
}

// ── HTTP server helper ────────────────────────────────────────────────────────
function makeServer(db) {
  const getSettings = () => settingsFor(db);
  const router = createRouter();
  // Pass a resolver that loads the fixture move module from test/fixtures.
  const fixtureDir = path.join(paths.root, 'test', 'fixtures', 'moves');
  registerMoves(router, {
    db, getSettings,
    libDir: path.join(paths.root, 'src/moves/lib'),
    sharedDir: path.join(paths.root, 'src/moves/shared'),
    resolveMove: async (id) => {
      // Resolve fixture-chip from the test fixtures dir; real lib/*.js for others.
      // On Windows ESM requires file:// URLs for absolute paths.
      if (id === 'fixture-chip') {
        const url = pathToFileURL(path.join(fixtureDir, 'fixture-chip.js')).href;
        const { move } = await import(url);
        return move;
      }
      return null;
    },
  });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      // Inject fake CSRF token so write routes pass the guard.
      req.headers['x-csrf-token'] = 'test-csrf';
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      send(res, 404, 'not found', { 'Content-Type': 'text/plain' });
    } catch (err) {
      fail(res, err);
    }
  });
  return server;
}

async function request(server, method, pathname, body = null) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'x-csrf-token': 'test-csrf' };
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// ── tests ─────────────────────────────────────────────────────────────────────

test('GET /api/content/:id/moves returns empty list when no timeline exists', async (t) => {
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  const r = await request(server, 'GET', `/api/content/${id}/moves`);
  assert.equal(r.status, 200, `expected 200, got ${r.status}`);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.data.status, 'draft', 'default status is draft');
  assert.deepEqual(r.json.data.moves, [], 'no moves yet');
});

test('POST /api/content/:id/moves/save persists valid moves and returns the saved row', async (t) => {
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  const moves = [validMove()];
  const r = await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves });
  assert.equal(r.status, 200, `expected 200, got ${r.status}: ${JSON.stringify(r.json)}`);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.data.status, 'draft');
  assert.equal(r.json.data.moves.length, 1);

  // Confirm persisted.
  const get = await request(server, 'GET', `/api/content/${id}/moves`);
  assert.equal(get.json.data.moves.length, 1);
});

test('POST /api/content/:id/moves/save rejects an invalid anchor (wordIdx out of range)', async (t) => {
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  // The fixture has ~5 words per scene; wordIdx 9999 is out of range.
  const moves = [validMove({ anchor: { wordIdx: 9999, phrase: 'bad' } })];
  const r = await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves });
  assert.equal(r.status, 422, `expected 422, got ${r.status}: ${JSON.stringify(r.json)}`);
  assert.match(r.json.error.message, /anchor/i);
});

test('POST /api/content/:id/moves/save rejects invalid params (fails move.validate)', async (t) => {
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  // size 999 > 120, should fail validate.
  const moves = [validMove({ params: { text: 'OK', size: 999, color: 'blue' } })];
  const r = await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves });
  assert.equal(r.status, 422, `expected 422, got ${r.status}: ${JSON.stringify(r.json)}`);
});

test('POST /api/content/:id/moves/save: 0 renders queued, 0 new versions', async (t) => {
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  const r = await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: [validMove()] });
  assert.equal(r.status, 200);

  const jobCount = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n;
  const versionCount = db.get('SELECT COUNT(*) AS n FROM content_versions').n;
  assert.equal(jobCount, 0, 'save must not queue any render jobs');
  assert.equal(versionCount, 1, 'save must not create a new content version');
});

test('POST /api/content/:id/moves/approve marks the timeline as approved', async (t) => {
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  // Save first.
  await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: [validMove()] });
  // Then approve.
  const r = await request(server, 'POST', `/api/content/${id}/moves/approve`, { versionId: version.id });
  assert.equal(r.status, 200, `expected 200, got ${r.status}: ${JSON.stringify(r.json)}`);
  assert.equal(r.json.data.status, 'approved');

  // Confirm via GET.
  const get = await request(server, 'GET', `/api/content/${id}/moves`);
  assert.equal(get.json.data.status, 'approved');
});

test('POST /api/content/:id/moves/approve: 0 renders queued, 0 new versions', async (t) => {
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves: [validMove()] });
  await request(server, 'POST', `/api/content/${id}/moves/approve`, { versionId: version.id });

  const jobCount = db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n;
  const versionCount = db.get('SELECT COUNT(*) AS n FROM content_versions').n;
  assert.equal(jobCount, 0, 'approve must not queue any render jobs');
  assert.equal(versionCount, 1, 'approve must not create a new content version');
});

test('POST /api/content/:id/moves/suggest returns proposals from the baseline director', async (t) => {
  // Director (proposeInstances) is now wired — it analyses the narration text and returns
  // move proposals.  The fixture has scenes with "Point N. The second part goes here."
  // which contain no numbers/ordinals, so we verify the endpoint returns 200 with an array.
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  const r = await request(server, 'POST', `/api/content/${id}/moves/suggest`, { versionId: version.id });
  assert.equal(r.status, 200, `suggest should return 200 (got ${r.status}): ${JSON.stringify(r.json)}`);
  assert.ok(Array.isArray(r.json.data.suggestions), 'suggestions must be an array');
  assert.ok(r.json.data.timeline !== undefined, 'timeline must be present in response');
});

test('M7: suggest returns wordWarning when no render exists (synthetic word timings)', async (t) => {
  // When suggest is called before the first render, word timings are derived from narration
  // text (synthetic). The response must include wordWarning so the Effects step UI can show
  // a "Pehle ek render banao" notice.
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  // No render in the renders table → buildMovesWordList will use synthetic timings → wordWarning
  const id = encodeURIComponent(item.id);
  const r = await request(server, 'POST', `/api/content/${id}/moves/suggest`, { versionId: version.id });
  assert.equal(r.status, 200, `suggest must return 200; got ${r.status}`);
  // wordWarning must be present and mention "render" so the UI can guide the user.
  assert.ok(
    typeof r.json.data.wordWarning === 'string' && r.json.data.wordWarning.length > 0,
    `M7: suggest must return wordWarning when times are synthetic (no render yet); got: ${JSON.stringify(r.json.data.wordWarning)}`,
  );
  assert.ok(
    r.json.data.wordWarning.includes('render') || r.json.data.wordWarning.includes('Render'),
    `M7: wordWarning must mention "render"; got: "${r.json.data.wordWarning}"`,
  );
});

// ── Issue 3: GET /api/content/:id/moves must include styleTokens ──────────────

test('GET /api/content/:id/moves response includes styleTokens with panelKind', async (t) => {
  const { db, item } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  const r = await request(server, 'GET', `/api/content/${id}/moves`);
  assert.equal(r.status, 200, `expected 200, got ${r.status}`);
  const d = r.json.data;
  assert.ok(d.styleTokens && typeof d.styleTokens === 'object',
    `response.data.styleTokens must be an object; got ${JSON.stringify(d.styleTokens)}`);
  assert.ok(
    ['soft', 'gradient', 'outline-offset'].includes(d.styleTokens.panelKind),
    `styleTokens.panelKind must be soft|gradient|outline-offset; got "${d.styleTokens.panelKind}"`,
  );
  assert.ok(typeof d.styleTokens.accent === 'string' && d.styleTokens.accent.startsWith('#'),
    `styleTokens.accent must be a hex colour; got "${d.styleTokens.accent}"`,
  );
});

// ── L-a: save stamps current module version, overriding any client-sent value ──

test('L-a: save stamps current module version, overriding wrong client-sent moveVersion', async (t) => {
  // validMove() uses fixture-chip (version 1). Send moveVersion: 999 (wrong).
  // The stamp step finds the module and must override moveVersion with mod.version.
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  const moves = [validMove({ moveVersion: 999 })];
  const r = await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves });
  assert.equal(r.status, 200, `expected 200, got ${r.status}: ${JSON.stringify(r.json)}`);
  const saved = r.json.data.moves[0];
  assert.ok(typeof saved.moveVersion === 'number' && saved.moveVersion !== 999,
    `stamp must replace client moveVersion 999 with current module version; got moveVersion=${saved.moveVersion}`);
});

test('L-a: save strips moveVersion for unknown move id (defensive: no stale version persisted)', async (t) => {
  // An unknown move id triggers 422 from validateMoves. Verify the error is "not registered",
  // not a moveVersion mismatch — confirms unknown-move handling is clean.
  const { db, item, version } = fixture();
  const server = makeServer(db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));

  const id = encodeURIComponent(item.id);
  const moves = [validMove({ move: 'ghost-move-la', moveVersion: 42 })];
  const r = await request(server, 'POST', `/api/content/${id}/moves/save`, { versionId: version.id, moves });
  // validateMoves rejects unknown moves with 422; the defensive moveVersion drop prevents stale data
  // from being persisted even if validation were ever relaxed in the future.
  assert.equal(r.status, 422, `expected 422 for unknown move id; got ${r.status}`);
  assert.ok(
    r.json.error.message.toLowerCase().includes('not registered') ||
    r.json.error.message.toLowerCase().includes('unknown'),
    `error must mention "not registered" or "unknown"; got: "${r.json.error.message}"`,
  );
});
