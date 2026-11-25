import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSkillsDir } from '../scripts/check-skills.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('all skills in .claude/skills have valid frontmatter, current policy refs, and real file paths', () => {
  const errors = validateSkillsDir(ROOT);
  assert.deepEqual(errors, []);
});
