// Instagram sign-in dead-end fix (fix/ig-connect-https branch).
// Three layers: API endpoint returns signInPossible; model uses it to pick the primary action;
// render shows the note when sign-in cannot work.
// No browser needed: logic + markup only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { accountCard } from '../public/v2/features/settings/accounts.model.js';
import { STRINGS } from '../public/v2/strings/en.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';

// The view module imports core/dom.js which reads `document` once at load time.
globalThis.document = { querySelector: () => null };
const { accountsHtml } = await import('../public/v2/features/settings/accounts.view.js');

const A = STRINGS.settingsA.accounts;
const str = (x) => String(x);

// Minimal res mock: captures the JSON body written by ok().
function fakeRes() {
  const r = { status: null, raw: null };
  r.writeHead = (s) => { r.status = s; };
  r.end = (data) => { r.raw = JSON.parse(data); };
  r.data = () => r.raw?.data;
  return r;
}

// ---- API layer ----------------------------------------------------------------

test('GET /api/accounts: instagram has signInPossible=false when the redirect URI is http', () => {
  const db = freshDb();
  const s = settingsFor(db);
  const router = createRouter();
  registerGrowth(router, { db, secrets: new Map(), getSettings: () => s, port: 3000 });
  const { handler } = router.match('GET', '/api/accounts');
  const res = fakeRes();
  handler({}, res, {});
  assert.equal(res.status, 200);
  const ig = res.data().instagram;
  assert.equal(ig.signInPossible, false, 'http redirect → signInPossible must be false');
  db.close();
});

test('GET /api/accounts: youtube has no signInPossible field (loopback http is accepted by Google, unchanged)', () => {
  const db = freshDb();
  const s = settingsFor(db);
  const router = createRouter();
  registerGrowth(router, { db, secrets: new Map(), getSettings: () => s, port: 3000 });
  const { handler } = router.match('GET', '/api/accounts');
  const res = fakeRes();
  handler({}, res, {});
  assert.equal(typeof res.data().youtube.signInPossible, 'undefined', 'youtube must not carry signInPossible');
  db.close();
});

// ---- Model layer ---------------------------------------------------------------

test('accountCard: instagram with signInPossible=false → paste-token is first and primary, connect is secondary', () => {
  const c = accountCard('instagram', { status: 'disconnected', appConfigured: true, signInPossible: false });
  assert.equal(c.actions[0].action, 'token', 'paste-token must be first');
  assert.equal(c.actions[0].variant, 'neo', 'paste-token must be primary (neo)');
  assert.equal(c.actions[1].action, 'connect', 'connect must be second');
  assert.notEqual(c.actions[1].variant, 'neo', 'connect must not be primary when sign-in is blocked');
});

test('accountCard: instagram with signInPossible=false → signInNote explains the https requirement', () => {
  const c = accountCard('instagram', { status: 'disconnected', appConfigured: true, signInPossible: false });
  assert.ok(c.signInNote, 'signInNote must be set when signInPossible is false');
  assert.match(c.signInNote, /https/i, 'note must mention https');
  assert.match(c.signInNote, /localhost/i, 'note must mention localhost');
});

test('accountCard: instagram with signInPossible=true → connect is first and primary, no signInNote', () => {
  const c = accountCard('instagram', { status: 'disconnected', appConfigured: true, signInPossible: true });
  assert.equal(c.actions[0].action, 'connect', 'connect must be first when sign-in is possible');
  assert.equal(c.actions[0].variant, 'neo', 'connect must be primary (neo)');
  assert.equal(c.actions[1].action, 'token', 'paste-token must be second');
  assert.equal(c.signInNote, null, 'signInNote must be null when sign-in is possible');
});

test('accountCard: instagram with signInPossible undefined → existing behavior: connect first (backward compat)', () => {
  const c = accountCard('instagram', { status: 'disconnected', appConfigured: true });
  assert.equal(c.actions[0].action, 'connect', 'undefined signInPossible keeps existing order');
  assert.equal(c.actions[0].variant, 'neo');
  assert.equal(c.signInNote, null);
});

test('accountCard: instagram connected with signInPossible=false → no signInNote (already connected, no dead end)', () => {
  const c = accountCard('instagram', { status: 'connected', appConfigured: true, signInPossible: false });
  assert.equal(c.signInNote, null, 'connected account does not need the redirect note');
});

// ---- Render layer --------------------------------------------------------------

const BASE_ACCTS = {
  mode: 'publish_approved',
  youtube: { status: 'disconnected', clientConfigured: false },
  facebook: { status: 'disconnected', appConfigured: false },
};

test('accountsHtml: instagram with signInPossible=false → paste-token button has btn-neo class, note is shown', () => {
  const accts = { ...BASE_ACCTS, instagram: { status: 'disconnected', appConfigured: true, signInPossible: false } };
  const out = str(accountsHtml({ accounts: accts, settings: { brand: {}, production: {} }, phone: null }, {}));
  // Extract just the Instagram card region (between its id and the facebook card's id).
  const igStart = out.indexOf('id="acct-instagram"');
  const fbStart = out.indexOf('id="acct-facebook"');
  assert.ok(igStart >= 0, 'instagram card is present');
  const igCard = igStart >= 0 && fbStart > igStart ? out.slice(igStart, fbStart) : out.slice(igStart);
  // paste-token button must carry btn-neo
  assert.match(igCard, /class="btn btn-neo"[^>]*data-action="acct-token"|data-action="acct-token"/, 'token button found');
  assert.match(igCard, /btn-neo[^>]*data-action="acct-token"|data-action="acct-token"[^>]*btn-neo/, 'token button is primary');
  // the note must appear
  assert.match(igCard, /localhost/i, 'note mentions localhost');
  assert.match(igCard, /https/i, 'note mentions https');
});

test('accountsHtml: instagram with signInPossible=true → connect button has btn-neo class, no http note', () => {
  const accts = { ...BASE_ACCTS, instagram: { status: 'disconnected', appConfigured: true, signInPossible: true } };
  const out = str(accountsHtml({ accounts: accts, settings: { brand: {}, production: {} }, phone: null }, {}));
  const igStart = out.indexOf('id="acct-instagram"');
  const fbStart = out.indexOf('id="acct-facebook"');
  const igCard = igStart >= 0 && fbStart > igStart ? out.slice(igStart, fbStart) : out.slice(igStart);
  assert.match(igCard, /btn-neo[^>]*data-action="acct-connect"|data-action="acct-connect"[^>]*btn-neo/, 'connect is primary when sign-in is possible');
});
