// The "is the reel engine set up on this PC" check behind GET /api/engine-reels/status (src/reels/engine-setup.js).
// Pure and dependency-free: the file test is a parameter, so nothing here touches the disk. Run:
// node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/engine-reels-setup.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_NEEDS, engineDiscover, missingEngineTools } from '../src/reels/engine-setup.js';

const named = Object.freeze({ chromeExe: 'D:\\t\\chrome.exe', puppeteerDir: 'D:\\t\\pup', py: 'D:\\t\\python.exe', rhubarb: 'D:\\t\\rhubarb.exe', museDir: 'D:\\t\\rig', museRig: 'D:\\t\\muse-rig.js' });
const everything = () => true;
const nothing = () => false;

test('everything named and present: nothing is missing', () => {
  assert.deepEqual(missingEngineTools(named, everything), []);
});

test('a program that is named but not on this PC is missing, in the fixed order, by plain id', () => {
  assert.deepEqual(missingEngineTools(named, nothing), ['chrome', 'puppeteer', 'python', 'rhubarb', 'rig']);
  assert.deepEqual(missingEngineTools(named, (p) => !p.endsWith('rhubarb.exe') && !p.endsWith('chrome.exe')), ['chrome', 'rhubarb']);
});

test('Chrome and puppeteer that are not named are found by the engine itself, so they are not flagged; the others must be named', () => {
  const bare = { chromeExe: '', puppeteerDir: '', py: '', rhubarb: '', museDir: '', museRig: '' };
  assert.deepEqual(missingEngineTools(bare, everything), ['python', 'rhubarb', 'rig']);
  assert.deepEqual(missingEngineTools({}, everything), ['python', 'rhubarb', 'rig'], 'a config with no fields behaves as nothing named');
});

test('the presenter rig needs its folder AND its script (muse-rig.js): a folder without the script is missing', () => {
  assert.deepEqual(missingEngineTools(named, (p) => !p.endsWith('muse-rig.js')), ['rig']);
  assert.deepEqual(missingEngineTools(named, (p) => !p.endsWith('\\rig')), ['rig']);
  assert.deepEqual(missingEngineTools({ ...named, museRig: '' }, everything), ['rig'], 'the app derives the script from the folder; none derived means not set up');
});

test('the answer is ids only (never a path of this PC), is a new array every time and leaves the config alone', () => {
  const config = Object.freeze({ ...named });
  const a = missingEngineTools(config, nothing);
  const b = missingEngineTools(config, nothing);
  assert.notEqual(a, b);
  assert.ok(a.every((id) => /^[a-z]+$/.test(id)), a.join(','));
  assert.doesNotMatch(JSON.stringify(a), /[A-Za-z]:[\\/]/);
  assert.deepEqual(config, named);
});

test('the list of needs is frozen and every id has its config fields', () => {
  assert.ok(Object.isFrozen(ENGINE_NEEDS));
  assert.deepEqual(ENGINE_NEEDS.map((n) => n.id), ['chrome', 'puppeteer', 'python', 'rhubarb', 'rig']);
  assert.ok(ENGINE_NEEDS.every((n) => Array.isArray(n.fields) && n.fields.length > 0 && n.fields.every((f) => typeof f === 'string')));
});

test('a test that throws counts as "not there" (a drive that is gone must not break the status)', () => {
  const boom = () => { throw new Error('EACCES'); };
  assert.deepEqual(missingEngineTools(named, boom), ['chrome', 'puppeteer', 'python', 'rhubarb', 'rig']);
});

test('Chrome and puppeteer that are not named are asked of the engine search: not found means missing, found means fine, no search means not guessed', () => {
  const bare = { chromeExe: '', puppeteerDir: '', py: 'D:\t\python.exe', rhubarb: 'D:\t\rhubarb.exe', museDir: 'D:\t\rig', museRig: 'D:\t\muse-rig.js' };
  assert.deepEqual(missingEngineTools(bare, everything, { chrome: () => null, puppeteer: () => ({ modules: 'x' }) }), ['chrome']);
  assert.deepEqual(missingEngineTools(bare, everything, { chrome: () => null, puppeteer: () => null }), ['chrome', 'puppeteer']);
  assert.deepEqual(missingEngineTools(bare, everything, { chrome: () => ({ exe: 'x' }), puppeteer: () => ({ modules: 'x' }) }), []);
  assert.deepEqual(missingEngineTools(bare, everything, null), []);
  assert.deepEqual(missingEngineTools(bare, everything, { chrome: () => { throw new Error('boom'); }, puppeteer: () => ({ modules: 'x' }) }), ['chrome'], 'a search that throws is "not found", never an error of the status');
});

test('a named program wins over the search: the search is not asked', () => {
  let asked = 0;
  const spy = { chrome: () => { asked += 1; return null; }, puppeteer: () => { asked += 1; return null; } };
  assert.deepEqual(missingEngineTools(named, everything, spy), []);
  assert.equal(asked, 0);
});

test('the engine search loads once, and a load that fails gives null (the app never stops over it)', async () => {
  let loads = 0;
  const a = await engineDiscover(() => { loads += 1; return Promise.reject(new Error('settings file broken')); });
  assert.equal(a, null);
  assert.equal(await engineDiscover(() => { loads += 1; return Promise.resolve({}); }), null, 'the first answer is kept');
  assert.equal(loads, 1);
});
