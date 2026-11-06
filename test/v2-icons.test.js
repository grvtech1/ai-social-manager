// R4-V2 wave 2: every icon the v2 code asks for has a <symbol id="i-<name>"> in the inline sprite of public/v2/index.html.
// A name without a symbol draws nothing (an empty box where the icon should be), so this is a test, not a review item.
// The names are read from the source as text: icon('x'), icon(a ? 'x' : 'y'), icon: 'x', the glyph tables of the tag primitives
// (['t-review', 'eye', ...]), PLATFORM_ICON and a literal "#i-x". A name chosen at run time from a variable cannot be read this way:
// those variables are all filled from the tables above. Dependency-free: node built-ins only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const V2 = path.join(import.meta.dirname, '..', 'public', 'v2');
const walkJs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkJs(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const NAME = '([a-z][a-z0-9-]*)';

/** Every icon name the JavaScript of public/v2 can draw, with the file that names it. */
function usedIcons() {
  const used = new Map();
  const add = (name, file) => { if (!used.has(name)) used.set(name, []); used.get(name).push(path.relative(V2, file).replaceAll('\\', '/')); };
  for (const file of walkJs(V2)) {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    for (const m of src.matchAll(new RegExp(`\\bicon\\(\\s*(['"])${NAME}\\1`, 'g'))) add(m[2], file);
    for (const m of src.matchAll(new RegExp(`\\bicon\\([^()]*?\\?\\s*(['"])${NAME}\\1\\s*:\\s*(['"])${NAME}\\3`, 'g'))) { add(m[2], file); add(m[4], file); }
    for (const m of src.matchAll(new RegExp(`\\bicon:\\s*(['"])${NAME}\\1`, 'g'))) add(m[2], file);
    for (const m of src.matchAll(new RegExp(`\\[\\s*'t-[a-z]+'\\s*,\\s*'${NAME}'`, 'g'))) add(m[1], file);
    for (const m of src.matchAll(/PLATFORM_ICON\s*=\s*Object\.freeze\(\{([^}]*)\}/g)) for (const v of m[1].matchAll(new RegExp(`:\\s*'${NAME}'`, 'g'))) add(v[1], file);
    for (const m of src.matchAll(new RegExp(`#i-${NAME}(?![\\w$-])`, 'g'))) add(m[1], file);
  }
  return used;
}

const sprite = fs.readFileSync(path.join(V2, 'index.html'), 'utf8');
const symbols = [...sprite.matchAll(/<symbol id="i-([\w-]+)"([^>]*)>([\s\S]*?)<\/symbol>/g)].map((m) => ({ name: m[1], attrs: m[2], body: m[3] }));

test('the extractor finds the icons the new pages use (a guard on this test itself)', () => {
  const used = usedIcons();
  const asked = ['today', 'film', 'bulb', 'inbox', 'cal', 'image', 'chart', 'bolt', 'gear', 'more', // the shell
    'search', 'chev-l', 'chev-r', 'pen', 'hand', 'clock', 'check', 'alert', 'x', 'send', 'plus', 'copy', 'refresh', 'eye', 'offline', 'yt', 'ig', 'fb', // the wave 2 pages
    'camera', 'stop', 'pause', 'play']; // the stage tags, the problems band and the voice sample button
  for (const name of asked) assert.ok(used.has(name), `${name} is named somewhere in public/v2`);
  assert.ok(used.size >= asked.length);
});

test('every icon name used in public/v2 has a symbol in the sprite of index.html', () => {
  const have = new Set(symbols.map((s) => s.name));
  const missing = [...usedIcons()].filter(([name]) => !have.has(name)).map(([name, files]) => `${name} (${[...new Set(files)].join(', ')})`);
  assert.deepEqual(missing, []);
});

test('the sprite: the 10 shell symbols keep their ids, no id appears twice, every symbol is a 24 x 24 viewBox', () => {
  const names = symbols.map((s) => s.name);
  for (const keep of ['today', 'film', 'bulb', 'inbox', 'cal', 'image', 'chart', 'bolt', 'gear', 'more']) assert.ok(names.includes(keep), `${keep} was not renamed`);
  assert.equal(new Set(names).size, names.length, 'each id once');
  for (const s of symbols) assert.match(s.attrs, /viewBox="0 0 24 24"/, s.name);
});

test('the sprite: icons use the text colour only (currentColor or none), never a colour, a style or an id of their own', () => {
  for (const s of symbols) {
    const all = `${s.attrs} ${s.body}`;
    assert.doesNotMatch(all, /\sstyle\s*=/, `${s.name}: no inline style`);
    assert.doesNotMatch(all, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, `${s.name}: no colour literal`);
    for (const m of all.matchAll(/\b(fill|stroke)="([^"]*)"/g)) assert.ok(['none', 'currentColor'].includes(m[2]), `${s.name}: ${m[1]}="${m[2]}"`);
    assert.doesNotMatch(s.body, /\sid=/, `${s.name}: no inner ids`);
  }
});

// A path that does not parse draws nothing and nobody sees why. Each command must get a whole number of its argument groups.
const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
function pathProblem(d) {
  if (!/^[Mm]/.test(d)) return 'does not start with M';
  if (/[^MmLlHhVvCcSsQqTtAaZz0-9\s,.-]/.test(d)) return 'has a character that is not path data';
  for (const m of d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
    const need = ARGS[m[1].toUpperCase()];
    const numbers = m[2].match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
    const rest = m[2].replace(/-?(?:\d+\.?\d*|\.\d+)/g, '').replace(/[\s,]/g, '');
    if (rest) return `${m[1]} has stray text "${rest}"`;
    if (need === 0 ? numbers.length : numbers.length === 0 || numbers.length % need) return `${m[1]} has ${numbers.length} numbers, needs groups of ${need}`;
  }
  return '';
}

test('the sprite: every <path d="..."> is well formed path data', () => {
  let paths = 0;
  for (const s of symbols) {
    for (const m of s.body.matchAll(/<path\s+d="([^"]*)"/g)) {
      paths += 1;
      assert.equal(pathProblem(m[1]), '', `${s.name}: ${m[1]}`);
    }
  }
  assert.ok(paths >= 30, `checked ${paths} paths`);
});

test('pathProblem itself: it catches a bad command, a missing number and a stray letter', () => {
  assert.equal(pathProblem('M12 2v2M4.9 4.9l1.4 1.4'), '');
  assert.equal(pathProblem('M5 12.5 4.5 4.5L19 7.5'), '', 'extra pairs after M are lines');
  assert.match(pathProblem('L1 1'), /start with M/);
  assert.match(pathProblem('M1 1 2'), /needs groups of 2/);
  assert.match(pathProblem('M1 1h'), /needs groups of 1/);
  assert.match(pathProblem('M1 1a1 1 0 0 0 1'), /needs groups of 7/);
  assert.match(pathProblem('M1 1 x'), /not path data/);
});
