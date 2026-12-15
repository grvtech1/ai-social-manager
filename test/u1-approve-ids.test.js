// S0 (W3.2): the classic app (u1) names the render and the quality report he looked at when he approves, like u2 does,
// so a re-render between his tick and his click is answered 409. Source check, in the style of approve-reason.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';

test('u1 studio approve POST sends renderId and qcId', () => {
  const src = fs.readFileSync(path.join(paths.root, 'public', 'js', 'views', 'studio.js'), 'utf8');
  const line = src.split('\n').find((l) => /api\('POST', `\/api\/content\/\$\{d\.item\.id\}\/approve`/.test(l));
  assert.ok(line, 'the approve POST line exists');
  assert.match(line, /renderId: d\.render\?\.id/);
  assert.match(line, /qcId: d\.qc\?\.id/);
});
