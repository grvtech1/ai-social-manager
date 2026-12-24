// UI3 step 5b (F9): on Make the looks he can use come first; the ones that cannot be made wait in one quiet list that says each missing
// thing once, with a link to the place that fixes it. The server's own Fix lines (src/looks/availability.js) are used, not copies.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { looksAvailability } from '../src/looks/availability.js';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { optionsView } from '../public/v5/features/make/options.view.js';
import { looksBarView } from '../public/v5/features/make/looks-bar.view.js';
import { byReason, notReadyView } from '../public/v5/features/make/not-ready.view.js';
import { optionTiles, selectedLine } from '../public/v5/features/make/shot.model.js';
import { NOT_READY } from '../public/v5/strings/en.make-start.js';
import { linked } from '../public/v5/ui/text-links.js';
import { parseHash } from '../public/v2/core/route-parse.js';
import { resolveTarget } from '../public/v5/features/settings/settings.model.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (change = (m) => m, opts = {}) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts });
const parts = (markup) => { const [first, rest = ''] = String(markup).split('class="mk-notready"'); return { first, rest }; };
const keys = (markup, name = 'look') => [...markup.matchAll(new RegExp(`data-${name}="([^"]+)"`, 'g'))].map((m) => m[1]);
const LOW = { available: false, reason: 'The main drive is low.', fix: 'Free some space on the main drive.', waits: 'disk' };
const options = (state, id = 'l4') => optionsView(optionTiles(state, selectedLine(state, id)));

test('looks he can use come first; the others are off, in one list under them, and none is lost', () => {
  const { first, rest } = parts(options(make((m) => { m.availability.riso = { ...LOW }; return m; })));
  assert.deepEqual(keys(rest).sort(), ['clip', 'riso']);
  assert.deepEqual(keys(first), ['face', '3d', 'screen', 'text']);
  assert.doesNotMatch(first, /mk-off|disabled/, 'no fault is said between the looks he can choose');
  assert.equal([...rest.matchAll(/data-look="[^"]+"[^>]* disabled/g)].length, 2);
  assert.ok(rest.includes(NOT_READY.title));
});

test('one missing thing is said once, for every look that needs it', () => {
  const { rest } = parts(options(make((m) => { m.availability.riso = { ...LOW }; m.availability.clip = { ...LOW }; return m; })));
  assert.equal(rest.split(LOW.reason).length, 2);
  assert.equal(rest.split(LOW.fix).length, 2);
  const groups = byReason([{ k: 1, reason: 'a', fix: 'x' }, { k: 2, reason: 'b', fix: 'x' }, { k: 3, reason: 'a', fix: 'x' }]);
  assert.deepEqual(groups.map((g) => g.items.map((i) => i.k)), [[1, 3], [2]]);
});

test('the look the line uses now stays with the others even when it cannot be made, and says why there', () => {
  const { first, rest } = parts(options(make((m) => { m.availability['3d'] = { ...LOW }; return m; })));
  assert.ok(keys(first).includes('3d'));
  assert.ok(first.includes(LOW.reason));
  assert.ok(!keys(rest).includes('3d'));
});

test('a PC that was not checked: every look can still be pressed, and the reason is said once', () => {
  const { first, rest } = parts(options(make((m) => m, { preflight: null })));
  assert.equal(keys(first).length, 6);
  assert.equal(keys(rest).length, 0);
  assert.equal(rest.split('mk-off').length, 2);
});

test('nothing is missing: no list at all', () => {
  assert.equal(notReadyView([], () => ''), '');
  const all = make((m) => { for (const k of Object.keys(m.availability)) m.availability[k] = { available: true, reason: '', fix: '', waits: 'none' }; return m; });
  assert.doesNotMatch(String(options(all)), /mk-notready/);
});

test('"One look for all" follows the same order', () => {
  const { first, rest } = parts(looksBarView(make(), { oneOpen: true }));
  assert.deepEqual(keys(first, 'one'), ['face', '3d', 'screen', 'text', 'riso']);
  assert.deepEqual(keys(rest, 'one'), ['clip']);
  assert.match(rest, /data-one="clip" disabled/);
});

test('every Fix line of the server that sends him to Settings is a link to a place that exists', () => {
  const ready = [{ id: 'disk', ok: true, level: 'ok', message: '' }, { id: 'kaggle', ok: true, level: 'ok', message: '' }];
  const signals = { madeAs: 'face', hasFace: true, hasSource: true, hasBrowser: true, hinglish: true, engineMissing: ['rig'], risoPack: null, clipsToken: false, kaggleOver: false };
  const fixes = [false, true].flatMap((on) => Object.values(looksAvailability({ checks: ready, settings: { engineReels: { enabled: on }, risoReels: { enabled: on } }, signals })).map((a) => a.fix))
    .filter((fix) => fix.includes('Settings'));
  assert.equal(new Set(fixes).size, 5, 'the five set-up lines');
  for (const fix of fixes) {
    const href = /<a class="tlink" href="([^"]+)"/.exec(String(linked(fix)))?.[1];
    assert.ok(href, `a link in: ${fix}`);
    if (href.startsWith('/?ui=2')) continue; // the reel engine's check card is still in the older look
    const at = parseHash(href);
    assert.equal(at.name, 'settings');
    assert.ok(resolveTarget(at.rest, at.params).field, `${fix} opens its own field`);
  }
});
