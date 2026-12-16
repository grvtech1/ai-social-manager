import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../public');
const allowed = ['videos/review-counts.js', 'stats/best-of.js', 'videos/approve.model.js'].map(f => 'v2/features/' + f);
const imports = /\b(?:import\s*(?:\(\s*)?|from\s*)['"]([^'"]+)['"]/g;

// These two imports predate Results. Pin the exact binding and owner, never a general exception.
const existing = new Map([
  ['v5/features/home/board.model.js', "import { stage as stageOf, newestFirst } from '../../../v2/shared/status-model.js';"],
  ['v5/features/post/post.data.js', "import { currentApproval } from '../../../v2/features/videos/publishing.model.js';"],
]);

function inspect(file, follow) {
  const src = fs.readFileSync(path.join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.doesNotMatch(src.replace(imports, ''), /\b(?:document|window)\b/, file);
  for (const [, spec] of src.matchAll(imports)) {
    const target = path.posix.resolve('/' + path.posix.dirname(file), spec).slice(1);
    assert.doesNotMatch(target, /(?:^|\/)(?:ui\/|core\/(?:dom|store)(?:\.js|$))/, file);
    if (file.startsWith('v5/') && target.startsWith('v2/') && !allowed.includes(target)) {
      const prior = existing.get(file);
      assert.ok(prior?.includes("'" + spec + "'") && src.split(/\r?\n/).includes(prior) &&
        src.split(spec).length === 2, file + ' -> ' + target);
    }
    if (follow) inspect(target, false);
  }
}

test('v5 models and data modules and their direct imports stay independent of browser state', () => {
  const files = fs.readdirSync(path.join(root, 'v5'), { recursive: true });
  for (const file of files.filter(f => /\.(?:model|data)\.js$/.test(f))) inspect('v5/' + file.replaceAll('\\', '/'), true);
});
