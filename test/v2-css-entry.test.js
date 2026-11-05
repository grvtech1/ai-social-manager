// R4-V2 F3: public/v2/css/v2.css is the one entry F2 links. It declares the layer order first, imports the v1 sheets into the
// legacy layer and every v2 sheet into its layer, and no v2 sheet is left out. Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, CSS_DIR, cssFiles, stripComments } from './v2-css-util.mjs';

const entry = stripComments(fs.readFileSync(path.join(CSS_DIR, 'v2.css'), 'utf8'));
const statements = entry.split(';').map((s) => s.trim()).filter(Boolean);
const imports = statements.filter((s) => s.startsWith('@import')).map((s) => {
  const m = s.match(/^@import\s+url\(\s*['"]?([^'")]+)['"]?\s*\)(?:\s+layer\(([\w-]+)\))?$/);
  return m ? { url: m[1], layer: m[2] ?? null, raw: s } : { raw: s };
});

test('the first statement declares the layer order', () => {
  assert.equal(statements[0], '@layer reset, tokens, legacy, bridge, base, components, layout, features, looks, utilities');
});

test('all @import rules come before anything else and are well formed', () => {
  assert.ok(imports.length >= 9);
  for (const i of imports) assert.ok(i.url, `unparsable import: ${i.raw}`);
  assert.ok(statements.slice(1).every((s) => s.startsWith('@import')), 'v2.css holds only the layer line and @import rules');
});

test('the three v1 sheets that legacy routes need are imported into the legacy layer, and they exist', () => {
  for (const name of ['app.css', 'editor.css', 'editor-workspace.css']) {
    const i = imports.find((x) => x.url === `/css/${name}`);
    assert.ok(i, `${name} is imported`);
    assert.equal(i.layer, 'legacy');
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'css', name)), `${name} exists in public/css`);
  }
});

test('every v2 sheet is imported once, into the layer of its job, and nothing imported is missing', () => {
  const LAYER = { 'reset.css': 'reset', 'tokens.css': 'tokens', 'bridge.css': 'bridge', 'base.css': 'base', 'layout.css': 'layout', 'utilities.css': 'utilities', 'looks/reelpop.css': 'looks' };
  // the folder names the layer; a sheet in no known place has no expected layer (undefined), so the assertion below fails
  const expectedLayer = (name) => LAYER[name] ?? { components: 'components', features: 'features', looks: 'looks' }[name.split('/')[0]];
  const local = imports.filter((i) => !i.url.startsWith('/'));
  const files = cssFiles().map((f) => f.file).filter((f) => f !== 'v2.css');
  const wanted = files.filter((f) => f !== 'fonts.css');
  assert.deepEqual(local.map((i) => i.url.replace(/^\.\//, '')).sort(), files.sort(), 'v2.css imports each v2 sheet exactly once');
  for (const i of local) {
    const name = i.url.replace(/^\.\//, '');
    assert.ok(fs.existsSync(path.join(CSS_DIR, name)), `${name} exists`);
    if (name === 'fonts.css') assert.equal(i.layer, null, '@font-face rules sit outside the layers');
    else assert.equal(i.layer, expectedLayer(name), `${name} must be imported with layer(${expectedLayer(name)}); an unlayered or unknown import beats every layered rule`);
  }
  assert.ok(wanted.length >= 7);
});
