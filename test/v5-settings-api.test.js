// App v5 (UI3 parity, slice A): the Settings screen's two calls. The answer is read into { settings, memory, problems } (a damaged answer
// is empty, never a crash), and a refusal comes back in plain words with its code and status kept. No network: the request function is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, plainRequests } from '../public/v5/features/settings/settings.api.js';
import { settings as W } from '../public/v5/strings/en.settings.js';

test('loadSettings asks GET /api/settings once and keeps the settings, the brand memory, the reset list and the name of a paused main AI', async () => {
  const calls = [];
  const api = async (method, path) => { calls.push([method, path]); return { settings: { brand: { name: 'Demo' } }, brandMemory: { notes: 'n' }, problems: [{ path: 'brand.name' }], defaults: { x: 1 }, ops: { y: 2 }, pricing: {}, aiPause: { model: 'demo-model', reason: 'a long text of the app that is not kept' } }; };
  const got = await loadSettings(api);
  assert.deepEqual(calls, [['GET', '/api/settings']]);
  assert.deepEqual(got, { settings: { brand: { name: 'Demo' } }, memory: { notes: 'n' }, problems: [{ path: 'brand.name' }], aiPause: { model: 'demo-model' } });
  assert.ok(Object.isFrozen(got));
  assert.deepEqual(Object.keys(got), ['settings', 'memory', 'problems', 'aiPause'], 'nothing else of the answer is kept');
});

test('loadSettings: a damaged answer is empty values, and a failed call throws for the page to say so', async () => {
  for (const odd of [null, undefined, {}, { settings: null, brandMemory: null, problems: 'x' }]) {
    assert.deepEqual({ ...(await loadSettings(async () => odd)) }, { settings: {}, memory: {}, problems: [], aiPause: null }, JSON.stringify(odd));
    assert.equal((await loadSettings(async () => ({ aiPause: odd }))).aiPause, null, 'a damaged pause is none');
  }
  await assert.rejects(loadSettings(async () => { throw new Error('offline'); }), /offline/);
});

test('plainRequests passes an answer through and sends the same method, path and body', async () => {
  const seen = [];
  const request = plainRequests(async (...args) => { seen.push(args); return { ok: 1 }; });
  assert.deepEqual(await request('PUT', '/api/settings', { a: 1 }), { ok: 1 });
  assert.deepEqual(seen, [['PUT', '/api/settings', { a: 1 }]]);
});

test('plainRequests: the phone and local-only refusals become plain sentences, with the code and status kept', async () => {
  const refuse = (code, message) => plainRequests(async () => { throw Object.assign(new Error(message), { code, status: 403 }); });
  await assert.rejects(refuse('laptop_only', 'Do this on the laptop.')('PUT', '/api/settings', {}), (err) => err.message === W.refusal.laptop && err.code === 'laptop_only' && err.status === 403);
  await assert.rejects(refuse('local_only', 'piperExe can only be set on this PC, in data\\local-tools.json')('PUT', '/api/settings', {}), (err) => err.message === W.refusal.local && !/json|\\/.test(err.message));
  await assert.rejects(refuse('invalid', 'Brand name is too long')('PUT', '/api/settings', {}), (err) => err.message === 'Brand name is too long.' && err.code === 'invalid');
});

test('B-2: a 422 for one field comes back naming the field and its rule, with the path to focus on the error', async () => {
  const details = [{ path: 'production.tighten.maxPause', message: 'Too big: expected number to be <=2' }];
  const request = plainRequests(async () => { throw Object.assign(new Error('Settings are invalid'), { code: 'validation_failed', status: 422, details }); });
  await assert.rejects(request('PUT', '/api/settings', {}), (err) => err.message === 'Longest pause kept (seconds): use a number of 2 or less.'
    && err.path === 'production.tighten.maxPause' && err.code === 'validation_failed' && err.status === 422);
});

test('B-5: a stale page comes back as "out of date", never with the word CSRF', async () => {
  const request = plainRequests(async () => { throw Object.assign(new Error('Missing or invalid CSRF token — reload the page'), { code: 'csrf', status: 403 }); });
  await assert.rejects(request('PUT', '/api/settings', {}), (err) => err.message === W.refusal.stale && !/csrf/i.test(err.message) && err.code === 'csrf');
});

test('a refusal with no field to name has no path, and a timeout keeps its code for the page\'s own words', async () => {
  const request = plainRequests(async () => { throw Object.assign(new Error('The request took too long.'), { code: 'timeout' }); });
  await assert.rejects(request('GET', '/api/settings'), (err) => err.code === 'timeout' && err.path === null && /too long/.test(err.message));
});

test('C1: only the Pages of a "choose a Page" answer come through from its details; any other refusal keeps no details', async () => {
  const pages = [{ id: '1', name: 'One', canPost: true }];
  const choose = plainRequests(async () => { throw Object.assign(new Error('Pick a Page'), { code: 'choose_page', status: 409, details: { pages, token: 'fake-token-not-real', other: 1 } }); });
  await assert.rejects(choose('POST', '/api/accounts/facebook/token', {}), (err) => err.code === 'choose_page' && err.status === 409 && JSON.stringify(err.details) === JSON.stringify({ pages }));
  const other = plainRequests(async () => { throw Object.assign(new Error('No'), { code: 'invalid', status: 400, details: { pages, token: 'fake-token-not-real' } }); });
  await assert.rejects(other('POST', '/api/accounts/facebook/token', {}), (err) => err.code === 'invalid' && err.details === undefined);
  const odd = plainRequests(async () => { throw Object.assign(new Error('Pick a Page'), { code: 'choose_page', status: 409, details: { pages: 'x' } }); });
  await assert.rejects(odd('POST', '/api/accounts/facebook/token', {}), (err) => err.details === undefined);
});

test('a 422 about the Series list passes on only the places it names (series, series.N.field); other places, other codes and odd entries pass on nothing', async () => {
  const details = [{ path: 'series.0.id', message: 'app words' }, { path: 'series', message: 'app words' }, { path: 'backup.keep', message: 'app words' }, { path: 'ai.local.baseUrl' }, { path: 7 }, null, 'series.1.name'];
  const refuse = (code, d) => plainRequests(async () => { throw Object.assign(new Error('app words'), { code, status: 422, details: d }); });
  await assert.rejects(refuse('validation_failed', details)('PUT', '/api/settings', {}), (err) => JSON.stringify(err.problems) === JSON.stringify(['series.0.id', 'series']) && err.details === undefined);
  await assert.rejects(refuse('invalid', details)('PUT', '/api/settings', {}), (err) => err.problems === undefined && err.details === undefined);
  await assert.rejects(refuse('validation_failed', 'series.0.id')('PUT', '/api/settings', {}), (err) => err.problems === undefined);
  await assert.rejects(refuse('validation_failed', [{ path: 'backup.keep' }])('PUT', '/api/settings', {}), (err) => JSON.stringify(err.problems) === '[]');
});
