// The hook reading numbers live in one non-web module that the hooks route and the Script screen's service both use.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HOOK_READ } from '../src/content/hook-timing.js';

const source = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');

test('HOOK_READ: 2.6 words a second, a warning above 3 seconds, frozen', () => {
  assert.deepEqual({ ...HOOK_READ }, { wordsPerSecond: 2.6, warnSeconds: 3 });
  assert.ok(Object.isFrozen(HOOK_READ));
});

test('the hooks route and the looks service import it from content/, and the looks service imports nothing from the route', () => {
  assert.match(source('web/api-hooks.js'), /from '\.\.\/content\/hook-timing\.js'/);
  assert.match(source('looks/service.js'), /from '\.\.\/content\/hook-timing\.js'/);
  assert.doesNotMatch(source('looks/service.js'), /web\/api-hooks/);
  assert.doesNotMatch(source('web/api-hooks.js'), /export const HOOK_READ/);
});
