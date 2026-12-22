// App v5 (UI3 Settings B3 fix round): the Series list card's calls to the existing API (GET /api/settings to read, PUT /api/settings with { series } to save).
// No new endpoint and no new request shape. The Settings screen's request wrapper keeps ONLY the places the app names for the series list (strings such as
// "series.2.durationSeconds"), never the app's words about them. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plainRequests } from '../public/v5/features/settings/settings.api.js';
import { readSettingsSeries, sendSeries } from '../public/v5/features/settings/series.api.js';
import { requestOf } from '../public/v5/features/settings/series.model.js';

const refused = (details, message = 'Settings are invalid') => Object.assign(new Error(message), { code: 'validation_failed', status: 422, details });
const failing = (err) => plainRequests(async () => { throw err; });
const caught = async (fn) => { try { await fn(); } catch (err) { return err; } return null; };

test('a refusal of the series list carries the places it names (paths only) and nothing of the app\'s own words about them', async () => {
  const err = await caught(() => failing(refused([
    { path: 'series.2.durationSeconds', message: 'Invalid input: expected int, received number' },
    { path: 'series.0.id', message: 'Invalid string: must match pattern /^[a-z0-9-]{2,40}$/' },
    { path: 'series', message: 'Too big: expected array to have <=20 items' },
    { path: 'backup.keep', message: 'Too big: expected number to be <=60' },
    { path: 7, message: 'x' }, null, 'series.1.name',
  ]))('PUT', '/api/settings', { series: [] }));
  assert.equal(err.code, 'validation_failed');
  assert.equal(err.status, 422);
  assert.deepEqual(err.problems, ['series.2.durationSeconds', 'series.0.id', 'series']);
  assert.equal(Object.hasOwn(err, 'details'), false, 'the app\'s own details do not come through');
  assert.doesNotMatch(JSON.stringify(err.problems), /expected|pattern|Invalid/);
});

test('only a refusal that says "validation_failed" carries places; every other failure carries none', async () => {
  for (const err of [
    Object.assign(new Error('x'), { code: 'laptop_only', status: 403, details: [{ path: 'series.0.id' }] }),
    Object.assign(new Error('x'), { code: 'csrf', status: 403, details: [{ path: 'series.0.id' }] }),
    Object.assign(new Error('x'), { code: 'offline' }),
    refused('not a list'), refused(undefined),
  ]) {
    const out = await caught(() => failing(err)('PUT', '/api/settings', {}));
    assert.ok(out, 'it fails');
    assert.equal(Object.hasOwn(out, 'problems'), false, String(out.code));
  }
  const empty = await caught(() => failing(refused([{ path: 'backup.keep', message: 'Too big: expected number to be <=60' }]))('PUT', '/api/settings', {}));
  assert.deepEqual(empty.problems, [], 'a refusal about another setting names no series place');
});

test('the older words of a refusal are kept as they were (a refusal of one setting still names the setting)', async () => {
  const err = await caught(() => failing(refused([{ path: 'production.tighten.maxPause', message: 'Too big: expected number to be <=2' }]))('PUT', '/api/settings', {}));
  assert.equal(err.message, 'Longest pause kept (seconds): use a number of 2 or less.');
  assert.equal(err.path, 'production.tighten.maxPause');
});

test('reading the list is one GET of the settings and keeps only `settings.series`; saving sends exactly the request the model built, and no request when there is none', async () => {
  const calls = [];
  const request = async (method, path, body) => { calls.push([method, path, body]); return method === 'GET' ? { settings: { series: ['a'], backup: { keep: 1 } }, brandMemory: {} } : { ok: true }; };
  assert.deepEqual(await readSettingsSeries(request), ['a']);
  assert.deepEqual(calls, [['GET', '/api/settings', undefined]]);
  const req = requestOf([{ id: 'ab', name: 'ab', pillar: 'news', format: '', durationSeconds: 40, needsDemo: true }]);
  await sendSeries(request, req);
  assert.deepEqual(calls.at(-1), ['PUT', '/api/settings', { series: [{ id: 'ab', name: 'ab', pillar: 'news', format: '', durationSeconds: 40, needsDemo: true }] }]);
  assert.equal(await sendSeries(request, null), null);
  assert.equal(calls.length, 2, 'a missing request sends nothing');
  assert.equal(await readSettingsSeries(async () => null), undefined, 'a missing answer reads as nothing');
  assert.equal(await readSettingsSeries(async () => ({ settings: null })), undefined);
});
