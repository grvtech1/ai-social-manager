// purity: every visual state is a function of t. No Date, Math.random, performance.now, timers, rAF, CSS animation or transition in the
// runner page code, its stylesheet, or any scene (engine fixtures + the reel scene folders listed in PURITY_DIRS, default: the Bijli scenes).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HERE } from './helpers.mjs';
import { PAGE_DIR, WORK } from '../../src/reels/engine/lib/paths.mjs';

const BAD = [[/\bDate\b/, 'Date'], [/Math\s*\.\s*random/, 'Math.random'], [/performance\s*\.\s*now/, 'performance.now'], [/requestAnimationFrame/, 'requestAnimationFrame'],
  [/\bsetTimeout\b/, 'setTimeout'], [/\bsetInterval\b/, 'setInterval'], [/@keyframes/, '@keyframes'], [/animation\s*:/i, 'CSS animation'], [/animation-name/i, 'CSS animation'],
  [/transition\s*:/i, 'CSS transition'], [/transition-(property|duration)/i, 'CSS transition'], [/\.animate\s*\(/, 'Web Animations'], [/new\s+Animation\b/, 'Web Animations']];
const stripBlock = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const stripLine = (s) => s.replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

function files(dir, re) { return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => re.test(f)).map((f) => path.join(dir, f)) : []; }
const dirs = (process.env.PURITY_DIRS ? process.env.PURITY_DIRS.split(';') : [path.join(WORK, 'reels/ai-bijli/scenes')]).concat(path.join(HERE, 'fixtures/scenes'));
const targets = [...files(PAGE_DIR, /\.(js|css|html)$/), ...dirs.flatMap((d) => files(d, /\.js$/))];

function code(f) {
  const raw = fs.readFileSync(f, 'utf8');
  if (f.endsWith('.css')) return stripBlock(raw);
  if (f.endsWith('.html')) return raw.replace(/<!--[\s\S]*?-->/g, '');
  return stripLine(stripBlock(raw));
}

test('there is code to check', () => assert.ok(targets.length >= 12, `only ${targets.length} files`));

for (const f of targets) {
  test(`pure: ${path.relative(path.join(HERE, '..', '..', 'src', 'reels', 'engine'), f).replace(/\\/g, '/')}`, () => {
    const src = code(f);
    for (const [re, name] of BAD) assert.ok(!re.test(src), `${name} found (${re})`);
  });
}
