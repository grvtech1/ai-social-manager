// Checks .claude/skills (and optional .agents/skills mirror) for frontmatter, stale references,
// Hinglish address consistency, and verified repo file paths cited inside skill instructions.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PATH_RE = /`((?:src|public|scripts|config|docs)\/[A-Za-z0-9_.\-/]+\.[A-Za-z0-9]+)`/g;

export function parseFrontmatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    out[key] = val;
  }
  return out;
}

export function validateSkillsDir(root = DEFAULT_ROOT, { skillsRel = '.claude/skills' } = {}) {
  const dir = path.join(root, skillsRel);
  if (!fs.existsSync(dir)) return [`Missing skills directory: ${skillsRel}`];
  const errors = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
  if (!entries.length) errors.push(`No skill folders found in ${skillsRel}`);

  for (const entry of entries) {
    const rel = `${skillsRel}/${entry.name}/SKILL.md`;
    const file = path.join(dir, entry.name, 'SKILL.md');
    if (!fs.existsSync(file)) { errors.push(`${rel}: missing SKILL.md`); continue; }
    const text = fs.readFileSync(file, 'utf8');
    const fm = parseFrontmatter(text);
    if (!fm) errors.push(`${rel}: missing YAML frontmatter`);
    else {
      if (fm.name !== entry.name) errors.push(`${rel}: frontmatter name "${fm.name ?? ''}" must match folder "${entry.name}"`);
      if (!fm.description || fm.description.length < 10) errors.push(`${rel}: frontmatter description is missing or too short`);
    }
    if (/\.Codex\/skills/i.test(text)) errors.push(`${rel}: contains stale .Codex/skills path`);
    if (/\bAGENTS\.md\b/.test(text) && !/\bCLAUDE\.md\b/.test(text)) {
      errors.push(`${rel}: references AGENTS.md without unified CLAUDE.md policy`);
    }
    if (entry.name === 'hinglish-script' && /"Tum\b|Tum bhi/i.test(text)) {
      errors.push(`${rel}: contains contradicted second-person "Tum" prompt instead of "aap"`);
    }
    for (const match of text.matchAll(PATH_RE)) {
      const target = match[1];
      if (!fs.existsSync(path.join(root, target))) {
        errors.push(`${rel}: cited file does not exist: ${target}`);
      }
    }
  }
  return errors;
}

export function diffMirror(root = DEFAULT_ROOT, { leftRel = '.claude/skills', rightRel = '.agents/skills' } = {}) {
  const left = path.join(root, leftRel);
  const right = path.join(root, rightRel);
  if (!fs.existsSync(left) || !fs.existsSync(right)) return [];
  const walk = (base) => {
    const out = new Map();
    const visit = (cur) => {
      for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, e.name);
        if (e.isDirectory()) visit(full);
        else out.set(path.relative(base, full).replace(/\\/g, '/'), fs.readFileSync(full, 'utf8'));
      }
    };
    visit(base);
    return out;
  };
  const a = walk(left);
  const b = walk(right);
  const diffs = [];
  for (const [k, v] of a) {
    if (!b.has(k)) diffs.push(`Missing in ${rightRel}: ${k}`);
    else if (b.get(k) !== v) diffs.push(`Out of sync (${leftRel} vs ${rightRel}): ${k}`);
  }
  for (const k of b.keys()) {
    if (!a.has(k)) diffs.push(`Extra file in ${rightRel}: ${k}`);
  }
  return diffs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = new Set(process.argv.slice(2));
  const root = process.cwd();
  const errors = validateSkillsDir(root);
  if (args.has('--sync-agents')) {
    const repoRoot = fs.existsSync(path.join(root, '.agents', 'skills')) ? root : path.resolve(root, '..', '..');
    const right = path.join(repoRoot, '.agents', 'skills');
    if (fs.existsSync(right)) {
      for (const d of diffMirror(root, { leftRel: '.claude/skills', rightRel: path.relative(root, right) || '.agents/skills' })) {
        errors.push(d);
      }
    }
  }
  if (errors.length) {
    for (const e of errors) console.error(e);
    process.exit(1);
  }
  const count = fs.readdirSync(path.join(root, '.claude', 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).length;
  console.log(`Skills OK (${count} skills verified).`);
}
