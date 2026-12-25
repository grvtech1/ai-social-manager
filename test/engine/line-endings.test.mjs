// line-endings.test.mjs - the runner folder is copied byte for byte into the app repo, so a checkout must give LF everywhere: .gitattributes pins runner/ to eol=lf,
// and no text file of the runner (outside out/ and node_modules/) holds a CR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { RUNNER } from '../../src/reels/engine/lib/paths.mjs';

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (['out', 'node_modules'].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));

test('every text file of the runner has LF line ends (no CR)', () => {
  const bad = walk(RUNNER).filter((f) => /\.(m?js|json|md|css|html|py|txt|sh)$/.test(f) && fs.readFileSync(f).includes(13)).map((f) => path.relative(RUNNER, f));
  assert.deepEqual(bad, []);
});

test('.gitattributes sets eol=lf for runner/ (git checkout-attr), where git and the repo are present', (t) => {
  const r = spawnSync('git', ['check-attr', 'eol', '--', 'runner/lib/paths.mjs', 'runner/README.md', 'runner/test/fixtures/shot/app.spec.json'], { cwd: path.join(RUNNER, '..'), encoding: 'utf8' });
  if (r.status !== 0) return t.skip('not a git checkout');
  assert.deepEqual(r.stdout.trim().split(/\r?\n/).map((l) => l.split(': ').slice(1).join(': ')), ['eol: lf', 'eol: lf', 'eol: lf']);
});
