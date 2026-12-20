import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffMirror, validateSkillsDir } from '../scripts/check-skills.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('all skills in .claude/skills have valid frontmatter, current policy refs, and real file paths', () => {
  const errors = validateSkillsDir(ROOT);
  assert.deepEqual(errors, []);
});

// P10 E4 (plan 3.5). A scratch repo made by the test itself: no real skill folder is touched.
const skillText = (name) => `---\nname: ${name}\ndescription: A synthetic skill used only by this test.\n---\n\n# ${name}\n\nSee CLAUDE.md.\n`;
function scratchRepo(names) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-sync-'));
  for (const rel of ['.claude/skills', '.agents/skills']) {
    for (const name of names) {
      fs.mkdirSync(path.join(root, rel, name), { recursive: true });
      fs.writeFileSync(path.join(root, rel, name, 'SKILL.md'), skillText(name));
    }
  }
  return root;
}
const withRepo = (names, fn) => {
  const root = scratchRepo(names);
  try { return fn(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
};
/** What a restore manifest promises: every skill it names is a folder with its SKILL.md. */
const missingFromManifest = (root, manifest) => manifest.entries.map((e) => e.name).filter((name) => !fs.existsSync(path.join(root, '.claude/skills', name, 'SKILL.md')));

test('the .agents/skills mirror is equal to .claude/skills (nothing to compare when the mirror is absent)', () => {
  assert.deepEqual(diffMirror(ROOT), []);
});

test('diffMirror: equal mirrors say nothing; a changed, missing or extra file is named', () => {
  withRepo(['alpha', 'beta'], (root) => {
    assert.deepEqual(diffMirror(root), []);
    fs.appendFileSync(path.join(root, '.agents/skills/alpha/SKILL.md'), 'drift\n');
    fs.rmSync(path.join(root, '.agents/skills/beta'), { recursive: true });
    fs.mkdirSync(path.join(root, '.agents/skills/gamma'));
    fs.writeFileSync(path.join(root, '.agents/skills/gamma/SKILL.md'), skillText('gamma'));
    assert.deepEqual(diffMirror(root).sort(), [
      'Extra file in .agents/skills: gamma/SKILL.md',
      'Missing in .agents/skills: beta/SKILL.md',
      'Out of sync (.claude/skills vs .agents/skills): alpha/SKILL.md',
    ]);
  });
});

test('a restore manifest: every skill it names exists with a valid SKILL.md; a missing one is found', () => {
  withRepo(['alpha', 'beta'], (root) => {
    assert.deepEqual(validateSkillsDir(root), []);
    assert.deepEqual(missingFromManifest(root, { entries: [{ name: 'alpha' }, { name: 'beta' }] }), []);
    assert.deepEqual(missingFromManifest(root, { entries: [{ name: 'alpha' }, { name: 'delta' }] }), ['delta']);
  });
});
