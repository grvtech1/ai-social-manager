// templates-v13.test.mjs - section 9.2 #2 / P2.5-P2.6 moved to authoring: hero3d, savecard, cursordemo, loopend scaffold into a reel, parse, stay pure in t,
// import only existing page modules (engine/*; loopend also beat 0's scene), never overwrite a scene, and a fixture reel built from them lints clean under
// v1 AND lint-v2 (profile v2). They change no page file: the shared page digest and the window keys of the other beats stay the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { TEMPLATES, TEMPLATE_DIR, templateSource, applyTemplate } from '../../src/reels/engine/lib/templates.mjs';
import { specifiers } from '../../src/reels/engine/lib/importgraph.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { lintV2 } from '../../src/reels/engine/lib/lint-v2.mjs';
import { windowKeys, sharedInputs } from '../../src/reels/engine/lib/segkey.mjs';
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { demoCopy, run, tool } from './helpers/v13.mjs';

const NEW = ['hero3d', 'savecard', 'cursordemo', 'loopend'];
// the purity patterns of test/purity.test.mjs (copied: that file registers its own tests)
const BAD = [[/\bDate\b/, 'Date'], [/Math\s*\.\s*random/, 'Math.random'], [/performance\s*\.\s*now/, 'performance.now'], [/requestAnimationFrame/, 'requestAnimationFrame'],
  [/\bsetTimeout\b/, 'setTimeout'], [/\bsetInterval\b/, 'setInterval'], [/@keyframes/, '@keyframes'], [/animation\s*:/i, 'CSS animation'], [/animation-name/i, 'CSS animation'],
  [/transition\s*:/i, 'CSS transition'], [/transition-(property|duration)/i, 'CSS transition'], [/\.animate\s*\(/, 'Web Animations'], [/new\s+Animation\b/, 'Web Animations']];
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const PAGE_MODULES = new Set(fs.readdirSync(PAGE_DIR).filter((f) => f.endsWith('.js')).map((f) => `engine/${f}`));

for (const name of NEW) {
  test(`template ${name}: parses, is pure in t, imports only existing page modules`, () => {
    const file = path.join(TEMPLATE_DIR, `${name}.js`), src = fs.readFileSync(file, 'utf8');
    const chk = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(chk.status, 0, chk.stderr);
    for (const [re, what] of BAD) assert.ok(!re.test(code(src)), `${what} in ${name}.js`);
    for (const s of specifiers(src)) assert.ok(PAGE_MODULES.has(s) || (name === 'loopend' && s === './__LOOP_TO__.js'), `${name} imports ${s}`);
    assert.match(src, /export default \{\s*\n\s*id: '[a-z0-9]+'/);
    assert.match(src, /async build\(stage, ctx\)/);
  });
}

test('loopend uses the page cam() (v1.3b: imported, not mirrored) and mirrors the rest of the motion floor exactly: a page change there must update the template', async () => {
  const page = fs.readFileSync(path.join(PAGE_DIR, 'motion.js'), 'utf8'), tpl = fs.readFileSync(path.join(TEMPLATE_DIR, 'loopend.js'), 'utf8');
  assert.match(page, /^export const cam = \(t\) => \(\{/m, 'page/motion.js exports cam()');
  assert.match(tpl, /^import \{ DEPTH, cam \} from 'engine\/motion\.js';$/m, 'loopend imports cam from the page');
  assert.ok(!/Math\.sin\(\(2 \* Math\.PI \* t\) \/ 7\.3/.test(tpl), 'loopend no longer carries its own copy of the cam formula');
  const { cam } = await import(pathToFileURL(path.join(PAGE_DIR, 'motion.js')).href);
  assert.deepEqual(cam(0), { x: Math.sin(0.6), y: Math.sin(2.1) });
  // the floor formulas the template mirrors, as they read in the page today
  for (const s of ['2.5 * Math.sin((2 * Math.PI * t) / 2.6 + it.phase)', '0.5 * Math.sin((2 * Math.PI * t) / 3.4 + it.phase * 1.3)', '(((t / 1.7) + f.phase) % 1 + 1) % 1', '-340 + u2 * 1600',
    '0.055 + 0.03 * Math.sin((2 * Math.PI * t) / 4.1)', 'hash01(i + 11) * 6.283', 'phase: hash01(items.length + 3)', "if (/\\bcursor\\b/.test(c)) return null;", 'return { depth: DEPTH.mid, float: 0 };']) assert.ok(page.includes(s), `page/motion.js changed: ${s}`);
  for (const [k, v] of [['PAR_PX', '9'], ['SWAY_X', '4'], ['SWAY_Y', '3'], ['PUSH', '0.012']]) { assert.match(page, new RegExp(`${k} = ${v.replace('.', '\\.')}\\b`)); assert.match(tpl, new RegExp(`${k} = ${v.replace('.', '\\.')}\\b`)); }
});

test('templateSource fills the beat id (and loopend\'s target); bad names are refused', () => {
  assert.deepEqual([...TEMPLATES], ['scene', 'hero3d', 'savecard', 'cursordemo', 'loopend', 'repair3d']);   // P06 C2: repair3d added (a stated contract change)
  assert.match(templateSource('hero3d', { beatId: 'hook-01' }), /id: 'hook-01'/);
  assert.match(templateSource('scene', { beatId: 'b9' }), /id: 'b9'/);
  const loop = templateSource('loopend', { beatId: 'end', loopTo: 'hook-01' });
  assert.match(loop, /import first from '\.\/hook-01\.js'/); assert.doesNotMatch(loop, /__LOOP_TO__/);
  assert.throws(() => templateSource('nope', { beatId: 'x' }), /unknown template/);
  assert.throws(() => templateSource('hero3d', { beatId: '../x' }), /safe name/);
  assert.throws(() => templateSource('loopend', { beatId: 'end' }), /loopTo/);
  assert.throws(() => templateSource('loopend', { beatId: 'end', loopTo: '../../x' }), /loopTo/);
  assert.throws(() => templateSource('loopend', { beatId: 'end', loopTo: 'end' }), /itself/);
});

/** the demo reel rebuilt from the templates: b1 hero3d (dark, hero, promise said by 1.5 s, an event at 0.3 s), b2 cursordemo (proof), b7 savecard, b8 loopend */
function templatedReel(t) {
  const spec = demoCopy(t, (raw) => {
    raw.lint = { promise: 'beta' };
    raw.beats[0] = { ...raw.beats[0], scene: 'b1', theme: 'dark', hero: true, events: [0.3, 0.75], params: { hero: 'AI' } };
    raw.beats[1] = { ...raw.beats[1], scene: 'b2', theme: 'dark', proof: true, params: { url: 'app.local', click: [520, 300] } };
    raw.beats[6] = { ...raw.beats[6], scene: 'b7', params: { title: 'yaad rakho', rows: ['pehla point', 'doosra point', 'teesra point'] } };
    raw.beats[7] = { ...raw.beats[7], scene: 'b8', theme: 'dark', params: { loop: { hero: 'AI' } } };
    raw.scenes = { ...raw.scenes, b1: 'scenes/b1.js', b2: 'scenes/b2.js', b7: 'scenes/b7.js', b8: 'scenes/b8.js' };
  });
  const dir = path.dirname(spec);
  for (const [beatId, name, loopTo] of [['b1', 'hero3d'], ['b2', 'cursordemo'], ['b7', 'savecard'], ['b8', 'loopend', 'b1']]) assert.equal(applyTemplate(dir, { name, beatId, loopTo }).written, true);
  return spec;
}

test('scaffold: each template lands as scenes/<beat>.js and is never overwritten', (t) => {
  const spec = templatedReel(t), dir = path.dirname(spec), f = path.join(dir, 'scenes/b1.js');
  const before = fs.readFileSync(f, 'utf8');
  fs.appendFileSync(f, '// edited by the author\n');
  assert.equal(applyTemplate(dir, { name: 'hero3d', beatId: 'b1' }).written, false);
  assert.ok(fs.readFileSync(f, 'utf8').startsWith(before) && fs.readFileSync(f, 'utf8').endsWith('// edited by the author\n'));
  assert.match(fs.readFileSync(path.join(dir, 'scenes/b8.js'), 'utf8'), /import first from '\.\/b1\.js'/);
});

test('a reel built from the templates lints clean: v1 lint 0 errors, lint-v2 profile v2: every hook rule passes', (t) => {
  const S = loadSpec(templatedReel(t));
  const v1 = lintSpec(S);
  assert.deepEqual(v1.errors, []);
  const v2 = lintV2(S, { mode: 'v2' });
  assert.deepEqual(v2.errors, []);
  for (const r of v2.rows.filter((x) => x.group === 'hook')) assert.ok(r.ok, `${r.code} ${r.value}`);
  assert.ok(v2.rows.find((r) => r.code === 'RET-PROOF').ok);
});

test('no page change: the page digest is the same, the window keys accept the templated scenes (loopend\'s import is in the import graph)', (t) => {
  const page = sharedInputs().page;
  const S = loadSpec(templatedReel(t));
  const wins = windowKeys(S, { segS: 4 });
  assert.equal(sharedInputs().page, page);
  assert.equal(wins.length, 3);
  const b8 = path.join(S.dir, 'scenes/b8.js');
  fs.appendFileSync(path.join(S.dir, 'scenes/b1.js'), '\n// a change in beat 0\'s scene\n');
  const after = windowKeys(S, { segS: 4 });
  assert.notEqual(after[2].key, wins[2].key, 'the loop window (b8 imports b1) re-keys when b1 changes');
  assert.ok(fs.existsSync(b8));
});

test('use-template.mjs writes the scene and prints what to set; a second run keeps the file (exit 1)', async (t) => {
  const spec = demoCopy(t);
  const r = await run(tool('use-template.mjs'), [spec, 'b3', 'savecard']);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /written: .*b3\.js/); assert.match(r.out, /"scenes": \{ "b3": "scenes\/b3\.js" \}/);
  const again = await run(tool('use-template.mjs'), [spec, 'b3', 'savecard']);
  assert.equal(again.code, 1); assert.match(again.out, /kept/);
  const bad = await run(tool('use-template.mjs'), [spec, 'b8', 'loopend']);
  assert.equal(bad.code, 2); assert.match(bad.err, /loopTo/);
});
