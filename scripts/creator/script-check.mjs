// Check a Hinglish script before he records it: the same voice checks the app's QC runs on a
// package (unfinished lines, set formulas, same-length lines), for a plain script file.
//   node scripts/creator/script-check.mjs <script.md|txt>
// Each "## " heading is one script. Its numbered lines ("1. …") are the narration; a file with
// no numbered lines uses every plain line. "/" pause marks and *stress* marks are ignored.
// Exit code 1 when any script has a finding (advice: he decides, by ear).
import fs from 'node:fs';
import { aiTells } from '../../src/qc/human-writing.js';
import { rhythm, unfinishedLines } from '../../src/qc/spoken.js';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/creator/script-check.mjs <script.md|txt>');
  process.exit(2);
}
const clean = (l) => l.replace(/\s\/{1,2}\s/g, ' ').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
const sections = fs.readFileSync(file, 'utf8').split(/^## /m).map((s, i) => {
  const [first, ...rest] = s.split('\n');
  const body = i === 0 ? s.split('\n') : rest;
  const numbered = body.filter((l) => /^\s*\d+\.\s+\S/.test(l)).map((l) => l.replace(/^\s*\d+\.\s+/, ''));
  const plain = body.filter((l) => l.trim() && !/^\s*([#>|*-]|\d+\.)/.test(l));
  return { title: i === 0 ? '(top)' : first.trim(), lines: (numbered.length ? numbered : i === 0 ? [] : plain).map(clean).filter(Boolean) };
}).filter((s) => s.lines.length);

// news-radar fix (25 Oct): a plain file (no ## headings, no numbered lines) used to silently exit 0
// because the top section always got empty lines (i === 0 ? [] : plain). Guard added here so the
// script never quietly "passes" a file it never actually checked.
if (!sections.length) {
  process.stderr.write(
    'script-check: no checkable sections found.\n' +
    '  Add numbered lines (1. …) or ## headings with text so the script can be checked.\n' +
    '  A plain file with no numbered lines cannot be verified.\n'
  );
  process.exit(1);
}

let findings = 0;
for (const { title, lines } of sections) {
  const pkg = { language: 'hinglish', scenes: [{ narration: lines.join(' ') }] };
  const unfinished = unfinishedLines(pkg);
  const tells = aiTells(lines.map((l) => ['narration', l]), [], { hinglish: true });
  const r = rhythm(pkg);
  const flat = r.n >= 8 && r.cv < 0.3;
  findings += unfinished.length + tells.length + (flat ? 1 : 0);
  console.log(`\n## ${title}  (${r.n} sentences, ${r.min}–${r.max} words, spread ${r.cv.toFixed(2)}${flat ? ' ← too even, sounds read' : ''})`);
  for (const u of unfinished) console.log(`  unfinished: "${u.sentence}" ${u.reason}`);
  for (const t of tells) console.log(`  formula:    "${t.phrase}" → ${t.instead}`);
  if (!unfinished.length && !tells.length && !flat) console.log('  ok');
}
console.log(`\n${findings ? `${findings} finding(s). Rewrite, then read it aloud once.` : 'No findings. Still read it aloud once: only he can hear if it sounds like him.'}`);
process.exit(findings ? 1 : 0);
