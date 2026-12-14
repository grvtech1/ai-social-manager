// W0.4 security review (part 2) LOW items: outside text from Meta and network errors is cut short and masked; a null body is a 400.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { metaFields, failureDetails } from '../src/publishing/meta-details.js';
import { instagramCheck } from '../src/publishing/instagram-check.js';
import { registerCatchUp } from '../src/web/api-catch-up.js';

test('Meta type and fbtrace_id are cut to a short length (no remote text kept in full)', () => {
  const long = 'x'.repeat(5000);
  const f = metaFields({ code: 190, error_subcode: 463, type: long, fbtrace_id: long });
  assert.ok(f.graphType.length <= 64, `type ${f.graphType.length}`);
  assert.ok(f.graphTrace.length <= 64, `trace ${f.graphTrace.length}`);
  const err = Object.assign(new Error('x'), { details: { graphCode: 190, graphType: long, graphTrace: long } });
  const d = failureDetails(err);
  assert.ok(d.meta.type.length <= 64 && d.meta.trace.length <= 64);
});

test('the token check reason never carries a web address with its query (a token in the URL is not shown)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const secrets = { getJson: async () => ({ access_token: 'tok-SECRET-123' }) };
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('bad https://g.io/?access_token=tok-SECRET-123'); });
  const r = await instagramCheck({ db, secrets, settings });
  assert.equal(r.checked, false);
  assert.doesNotMatch(r.reason, /tok-SECRET|access_token/);
});

test('POST catch-up with a null JSON body is a clear 4xx, not a 500', async () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const routes = {};
  const router = Object.fromEntries(['get', 'post'].map((m) => [m, (p, h) => { routes[`${m} ${p}`] = h; }]));
  registerCatchUp(router, { db, getSettings: () => settings });
  const req = Readable.from([Buffer.from('null')]);
  await assert.rejects(routes['post /api/posts/:id/catch-up'](req, { writeHead() {}, end() {} }, { id: 'p1' }), (e) => e.status >= 400 && e.status < 500);
});
