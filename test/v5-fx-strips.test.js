// Every effect of the library has its small picture, a light WebP the app serves itself.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { stripOf } from '../public/v5/features/edit/fx.panel.view.js';

test('every recipe has its strip', () => {
  for (const id of Object.keys(RECIPES)) {
    const file = new URL(`../public${stripOf(id)}`, import.meta.url);
    assert.ok(fs.existsSync(file), `no strip for ${id}: node scripts/gen-fx-strips.mjs`);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', id);
    assert.ok(bytes.length < 40_000, `${id}: ${bytes.length} bytes`);
  }
});
