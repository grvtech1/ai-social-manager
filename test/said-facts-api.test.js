// GET and POST /api/content/:id/said-facts (src/web/api-said-facts.js): one press reads one page with the guarded reader,
// each fact is on a page or it is not, nothing about the video changes. The network is a stand-in: no test reaches it.
import fs from 'node:fs';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { registerSaidFacts } from '../src/web/api-said-facts.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { transport } from '../src/research/fetch.js';
import { parseJson } from '../src/core/util.js';
import { PAGE_HTML, PAGE_TEXT, recordingVideo } from './said-facts-seed.mjs';

// public literal addresses: no name is looked up, and the fetch itself is a stand-in
const PAGE = 'https://93.184.216.34/lumo';
const OTHER = 'https://93.184.216.34/lumo-price';

function api(db) {
  const routes = {};
  registerSaidFacts({ get: (p, h) => { routes.get = h; }, post: (p, h) => { routes.post = h; } }, { db });
  const call = async (handler, req, id) => {
    let body = '';
    await handler(req, { writeHead: () => {}, setHeader: () => {}, end: (text) => { body = String(text); } }, { id }, new URL(`http://app.test/api/content/${id}/said-facts`));
    return JSON.parse(body).data;
  };
  return {
    get: (id) => call(routes.get, { headers: {} }, id),
    post: (id, url) => call(routes.post, Object.assign(Readable.from([Buffer.from(JSON.stringify({ url }))]), { headers: { 'content-type': 'application/json' } }), id),
  };
}
const serve = (t, pages) => t.mock.method(transport, 'get', async (url) => {
  const hit = pages[String(url)];
  if (hit instanceof Error) throw hit;
  return hit instanceof Response ? hit : new Response(hit ?? 'nothing here', { status: hit ? 200 : 404 });
});
const states = (out) => out.facts.map((f) => `${f.said}: ${f.state}`);
const count = (db, table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
const page = (body) => `<html><head><title>Lumo prices</title></head><body><main>${body}</main></body></html>`;

test('before any press each fact is there with his sentence and nothing is claimed about it', async () => {
  const db = freshDb();
  const { id } = recordingVideo(db);
  const out = await api(db).get(id);
  assert.deepEqual(states(out), ['19 जुलाई: ', '20 डॉलर: ', '50 लाख: ', '28 September: ']);
  assert.equal(out.facts[1].sentence, 'इसका प्लान 20 डॉलर का है।');
  assert.equal(out.page, null);
  assert.equal(out.offer, null);
});

test('one press reads one page and says for each fact whether that page has it, with its sentence', async (t) => {
  const db = freshDb();
  const { id, versionId } = recordingVideo(db);
  const net = serve(t, { [PAGE]: PAGE_HTML });
  const out = await api(db).post(id, PAGE);
  assert.equal(net.mock.callCount(), 1);
  assert.deepEqual(states(out), ['19 जुलाई: on', '20 डॉलर: on', '50 लाख: on', '28 September: not']);
  assert.equal(out.facts[1].quote, 'The plan costs $20 a month.');
  assert.deepEqual(out.facts[1].page, { url: PAGE, title: 'Lumo ships a new model' });
  assert.deepEqual(out.page, { url: PAGE, title: 'Lumo ships a new model' });
  assert.equal(out.problem, undefined);

  const saved = db.all('SELECT * FROM evidence');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].url, PAGE);
  assert.match(saved[0].excerpt, /\$20 a month/);
  const audit = db.get("SELECT * FROM audit_log WHERE action = 'facts.page'");
  assert.equal(audit.target, id);
  assert.equal(parseJson(audit.details_json).versionId, versionId);
  assert.equal(parseJson(audit.details_json).evidenceId, saved[0].id);
});

test('no new version is made and the approval stays', async (t) => {
  const db = freshDb();
  const { id, versionId } = recordingVideo(db);
  const { renderId } = await fakeRenderAndQc(db, id, versionId);
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at) VALUES ('apr_1', ?, ?, ?, 'h', 'v', 'approved', 'owner', datetime('now'))", id, versionId, renderId);
  db.run("UPDATE content_items SET state = 'approved', approved_version_id = ? WHERE id = ?", versionId, id);
  const before = db.get('SELECT state, current_version_id, approved_version_id FROM content_items WHERE id = ?', id);
  serve(t, { [PAGE]: PAGE_HTML });
  await api(db).post(id, PAGE);
  assert.equal(count(db, 'content_versions'), 1);
  assert.deepEqual(db.get('SELECT state, current_version_id, approved_version_id FROM content_items WHERE id = ?', id), before);
  assert.equal(db.get('SELECT revoked_at FROM approvals WHERE id = ?', 'apr_1').revoked_at, null);
});

test('the warning of the report turns into a pass only when each fact is on a page, over as many pages as he pastes', async (t) => {
  const db = freshDb();
  const { id, versionId } = recordingVideo(db);
  await fakeRenderAndQc(db, id, versionId, { checks: [{ id: 'facts.page', status: 'warn', group: 'Accuracy', label: 'x', detail: '' }, { id: 'disclosure.ai', status: 'pass', group: 'g', label: 'x', detail: '' }] });
  const report = () => db.get('SELECT id, result, checks_json FROM qc_reports WHERE content_id = ?', id);
  const facts = () => parseJson(report().checks_json).find((c) => c.id === 'facts.page');
  const first = report().id;
  serve(t, { [PAGE]: PAGE_HTML, [OTHER]: page('<p>It is free for everyone from 28 September.</p>') });
  const calls = api(db);

  const one = await calls.post(id, PAGE);
  assert.equal(one.changed, false);
  assert.equal(facts().status, 'warn');
  assert.match(facts().detail, /not on a page you checked/);

  const two = await calls.post(id, OTHER);
  assert.deepEqual(states(two), ['19 जुलाई: on', '20 डॉलर: on', '50 लाख: on', '28 September: on']);
  assert.equal(two.facts[1].page.url, PAGE, 'found on the first page, and still so');
  assert.equal(two.changed, true);
  assert.equal(facts().status, 'pass');
  assert.equal(report().id, first, 'the same report: what he ticked stays');
  assert.equal(report().result, 'pass');
});

test('an address the app already has is used again, and a page it had only a title of gets its text', async (t) => {
  const db = freshDb();
  const { id } = recordingVideo(db);
  const item = { url: PAGE, title: 'Lumo', publisher: 'Example', trust_tier: 'reputable' };
  const known = insertEvidence(db, item, heuristicExtract(item));
  serve(t, { [PAGE]: PAGE_HTML });
  const calls = api(db);
  await calls.post(id, PAGE);
  await calls.post(id, PAGE);
  assert.equal(count(db, 'evidence'), 1);
  assert.match(db.get('SELECT excerpt FROM evidence WHERE id = ?', known.id).excerpt, /\$20 a month/);
});

test('an address of this computer or the home network is refused, also after a redirect', async (t) => {
  const db = freshDb();
  const { id } = recordingVideo(db);
  const net = serve(t, { [PAGE]: new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } }) });
  const calls = api(db);
  for (const url of ['http://127.0.0.1/x', 'http://192.168.1.1/', 'http://[::1]/', 'http://localhost/admin', 'http://93.184.216.34:8787/api']) {
    assert.equal((await calls.post(id, url)).problem, 'private', url);
  }
  assert.equal(net.mock.callCount(), 0, 'nothing is asked of them');
  assert.equal((await calls.post(id, PAGE)).problem, 'private', 'a public page that sends on to this computer');
  assert.equal(net.mock.callCount(), 1);
  assert.equal(count(db, 'evidence'), 0);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'facts.page'").n, 0);
});

test('a page that blocks, is gone, is a PDF or a picture, or cannot be reached says so and saves nothing', async (t) => {
  const db = freshDb();
  const { id } = recordingVideo(db);
  const pages = {
    'https://93.184.216.34/blocked': new Response('no', { status: 403 }),
    'https://93.184.216.34/gone': new Response('<p>not found</p>', { status: 404 }),
    'https://93.184.216.34/paper.pdf': '%PDF-1.7 1 0 obj << >>',
    'https://93.184.216.34/shot.png': new Response('PNG 19 July 20 $20 5 million 28 September', { status: 200, headers: { 'content-type': 'image/png' } }),
    'https://93.184.216.34/down': new Error('socket hang up'),
  };
  serve(t, pages);
  const calls = api(db);
  for (const url of Object.keys(pages)) assert.equal((await calls.post(id, url)).problem, 'unread', url);
  assert.equal(count(db, 'evidence'), 0);
  assert.deepEqual(states(await calls.get(id)), ['19 जुलाई: ', '20 डॉलर: ', '50 लाख: ', '28 September: ']);
});

test('words that are no web address are asked for again, and nothing is read', async (t) => {
  const db = freshDb();
  const { id } = recordingVideo(db);
  const net = serve(t, {});
  const calls = api(db);
  for (const url of ['', 'the lumo news page', 'file:///etc/passwd', 'ftp://example.com/x']) assert.equal((await calls.post(id, url)).problem, 'address', url);
  assert.equal(net.mock.callCount(), 0);
});

test('a long link is read whole: the field takes as many letters as the app does', async (t) => {
  const db = freshDb();
  const { id } = recordingVideo(db);
  const long = `${PAGE}?ref=${'a'.repeat(1900)}`;
  serve(t, { [long]: PAGE_HTML });
  assert.equal((await api(db).post(id, long)).page.url, long);
  const field = fs.readFileSync(new URL('../public/v5/features/review/facts.view.js', import.meta.url), 'utf8');
  assert.match(field, /inputmode="url" maxlength="2000"/);
});

test('a page read lately with 2 or more of his facts is offered until one is checked', async (t) => {
  const db = freshDb();
  const { id } = recordingVideo(db);
  const keep = (url, excerpt, retrievedAt) => {
    const item = { url, title: `Page ${url.at(-1)}`, publisher: 'Example', trust_tier: 'reputable', excerpt, content_hash: 'h', retrieved_at: retrievedAt };
    insertEvidence(db, item, heuristicExtract(item));
  };
  const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
  keep('https://example.com/1', 'The plan costs $20 a month.', daysAgo(1));
  keep('https://example.com/2', PAGE_TEXT, daysAgo(70));
  assert.equal((await api(db).get(id)).offer, null, 'one fact only, or read too long ago');
  keep('https://example.com/3', 'Released on July 19. The plan costs $20.', daysAgo(5));
  keep(PAGE, PAGE_TEXT, daysAgo(9));
  assert.deepEqual((await api(db).get(id)).offer, { url: PAGE, title: 'Page o' }, 'the page with the most of them');
  serve(t, { [PAGE]: PAGE_HTML });
  assert.equal((await api(db).post(id, PAGE)).offer, null);
});

test('a video made from a script has no facts of this kind', async () => {
  const db = freshDb();
  const pkg = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const item = createContentItem(db, { title: pkg.topic.title, series: pkg.topic.series, pillar: pkg.topic.pillar, language: 'hinglish' });
  addVersion(db, item.id, pkg, { createdBy: 'import' });
  assert.deepEqual(await api(db).get(item.id), { facts: [], page: null, offer: null });
  await assert.rejects(api(db).post(item.id, PAGE), /not made from your recording/);
});
