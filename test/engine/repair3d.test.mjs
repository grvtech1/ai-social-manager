// repair3d.test.mjs - P06 C2 (plan section 4 "Tests FIRST (KIT)"), the PURE half, step S3: the pose and the geometry of one repair scene (a part slides down a guide onto
// a support and latches). Nothing here renders: no THREE, no browser, no ffmpeg. The scene, its 3 stills and the forward/reverse md5 are browser.repair.test.mjs (S5).
// Where the pure part lives: NAMED EXPORTS of templates/repair3d.js. A template is copied alone into the reel (templates.mjs templateSource/applyTemplate) and
// templates-v13.test.mjs:33 allows only engine/* imports, so a sibling helper file could not ship. Node cannot resolve 'engine/...', so loadTemplate() rewrites those
// import lines: engine/util.js becomes the real page/util.js (pure), any other engine module becomes a stub that throws if it is touched while the module loads.
// Conventions: scene units; gap = part underside - support top (> 0 above the support, 0 in contact, never < 0); the only "overshoot" is a small rebound upwards.
// Tags: [plan] = named in the plan's test line (section 4 C2); [derived] = from the plan's goal sentence or an interface the S5 scene needs (cut these first).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TEMPLATE_DIR, templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { specifiers } from '../../src/reels/engine/lib/importgraph.mjs';
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';

const FPS = 30, F = 1 / FPS, SEAT = 2.5;                 // 2.5 s = frame 75: on the frame grid
const EPS = 1e-6;                                        // "0 within epsilon"
const REBOUND_MAX = 0.05, REST_TOL = 1e-4;               // x part height: a restrained settle; "at rest" = within 0.01 % of it
const RUN = Array.from({ length: 8 * 120 + 1 }, (_, i) => SEAT - 4 + i / 120);   // 8 s around the contact, 120 samples per second
const P = { seatT: SEAT };
// the purity patterns of test/purity.test.mjs (copied, as templates-v13.test.mjs:21 does: that file registers its own tests)
const BAD = [[/\bDate\b/, 'Date'], [/Math\s*\.\s*random/, 'Math.random'], [/performance\s*\.\s*now/, 'performance.now'], [/requestAnimationFrame/, 'requestAnimationFrame'],
  [/\bsetTimeout\b/, 'setTimeout'], [/\bsetInterval\b/, 'setInterval'], [/@keyframes/, '@keyframes'], [/animation\s*:/i, 'CSS animation'], [/animation-name/i, 'CSS animation'],
  [/transition\s*:/i, 'CSS transition'], [/transition-(property|duration)/i, 'CSS transition'], [/\.animate\s*\(/, 'Web Animations'], [/new\s+Animation\b/, 'Web Animations'], [/\bTHREE\b/, 'THREE']];
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

// ---- loader: a template, in node, without a browser ----
const STUB = "const __stub = (m) => new Proxy({}, { get: (_, k) => (typeof k === 'symbol' ? undefined : () => { throw new Error(`engine/${m}: ${k} used while the module loads`); }) });\n";
const UTIL = pathToFileURL(path.join(PAGE_DIR, 'util.js')).href;
async function loadTemplate(name) {
  const src = fs.readFileSync(path.join(TEMPLATE_DIR, `${name}.js`), 'utf8');
  const body = src.replace(/^import\s+([^;]+?)\s+from\s+'engine\/([\w.-]+)';?[ \t]*\r?$/gm, (_, what, mod) => {
    assert.match(what, /^\{[^}]*\}$/, `${name}.js: engine/${mod}: this loader reads named imports only`);
    return mod === 'util.js' ? `import ${what} from '${UTIL}';` : `const ${what.replace(/\s+as\s+/g, ': ')} = __stub('${mod}');`;
  });
  const rest = [...body.matchAll(/^\s*import\s[^;]*?['"]([^'"]+)['"]/gm)].map((x) => x[1]).filter((s) => s !== UTIL);
  assert.deepEqual(rest, [], `${name}.js: imports this loader does not rewrite`);
  return import(`data:text/javascript;base64,${Buffer.from(STUB + body).toString('base64')}`);
}
let loaded;
const load = async () => {
  const m = await (loaded ??= loadTemplate('repair3d'));
  for (const k of ['pose', 'solids', 'contactFrame']) assert.equal(typeof m[k], 'function', `templates/repair3d.js must export ${k}()`);
  return m;
};

// ---- box helpers: a box is { min: [x, y, z], max: [x, y, z] } ----
const size = (b, i) => b.max[i] - b.min[i];
const overlap = (a, b, i) => Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]);      // > 0: the boxes share length along axis i
const intersects = (a, b) => [0, 1, 2].every((i) => overlap(a, b, i) > EPS);                   // sharing volume (touching faces is fine)
const sane = (b) => [0, 1, 2].every((i) => Number.isFinite(b?.min?.[i]) && Number.isFinite(b?.max?.[i]) && b.max[i] > b.min[i]);
const gapOf = (s) => s.slider.min[1] - s.support.max[1];

test('guard (green before and after): the loader reads a shipped template (hero3d) in node: default export intact, engine modules stubbed', async () => {
  const m = await loadTemplate('hero3d');
  assert.equal(m.default.id, 'hero3d');
  assert.equal(typeof m.default.build, 'function');
});

test('[plan] geometry: templates/repair3d.js exports pose(), solids(), contactFrame(); solids = part + support + two rails, all well-formed boxes at every sample of the run', async () => {
  const m = await load();
  for (const t of RUN) {
    const s = m.solids(t, P);
    assert.equal(s.rails.length, 2, `rails at t=${t}`);
    for (const b of [s.slider, s.support, ...s.rails]) assert.ok(sane(b), `box at t=${t}: ${JSON.stringify(b)}`);
  }
});

test('[plan] pose at seat-1 / seat / seat+1: gap open, gap 0 within epsilon, settled with bounded rebound (checked one frame and one second either side)', async () => {
  const m = await load(), H = size(m.solids(SEAT, P).slider, 1), g = (t) => m.pose(t, P).gap;
  assert.ok(g(SEAT - F) > 0, `one frame before: gap ${g(SEAT - F)}`);
  assert.ok(Math.abs(g(SEAT)) <= EPS, `at seatT: gap ${g(SEAT)}`);
  assert.ok(g(SEAT + F) >= -EPS && g(SEAT + F) <= REBOUND_MAX * H, `one frame after: gap ${g(SEAT + F)}`);
  assert.ok(g(SEAT - 1) >= 0.1 * H && g(SEAT - 1) > g(SEAT - F), `one second before: gap ${g(SEAT - 1)} (part height ${H}) must be clearly open`);
  assert.ok(Math.abs(g(SEAT + 1)) <= REST_TOL * H, `one second after: gap ${g(SEAT + 1)} must be settled`);
});

test('[plan] restrained settle over the whole run: never below the support, a gentle rebound of at most 5 % of the part height, no rise before contact', async () => {
  const m = await load(), H = size(m.solids(SEAT, P).slider, 1);
  let prev = Infinity;
  for (const t of RUN) {
    const v = m.pose(t, P).gap;
    assert.ok(v >= -EPS, `t=${t}: gap ${v} is inside the support`);
    if (t <= SEAT + 1e-9) { assert.ok(v <= prev + EPS, `t=${t}: the part rose before contact`); prev = v; } else assert.ok(v <= REBOUND_MAX * H, `t=${t}: rebound ${v} > ${REBOUND_MAX * H}`);
  }
});

test('[plan] no slider/rail intersection over the run, and the rails really guide: fixed, hugging the part (0 < clearance <= 25 % of its width), alongside it at contact', async () => {
  const m = await load(), fixed = m.solids(SEAT, P).rails;
  for (const t of RUN) {
    const s = m.solids(t, P), W = size(s.slider, 0), [left, right] = [...s.rails].sort((a, b) => a.min[0] - b.min[0]);
    for (const r of s.rails) assert.ok(!intersects(s.slider, r), `t=${t}: the part cuts a rail`);
    assert.deepEqual(s.rails, fixed, `t=${t}: the rails moved`);
    const cl = [s.slider.min[0] - left.max[0], right.min[0] - s.slider.max[0]];
    assert.ok(cl.every((c) => c > 0 && c <= 0.25 * W), `t=${t}: clearance ${cl} outside (0, ${0.25 * W}]`);
    for (const r of s.rails) assert.ok(overlap(s.slider, r, 2) > 0, `t=${t}: a rail is not at the part's depth, so "no intersection" would prove nothing`);
  }
  const s = m.solids(SEAT, P);
  for (const r of s.rails) assert.ok(overlap(s.slider, r, 1) >= 0.5 * size(s.slider, 1), 'at contact each rail runs alongside at least half the part');
});

test('[plan] pure function of t: forward order == reverse order == interleaved with another seat; every number finite', async () => {
  const m = await load(), ts = RUN.filter((_, i) => i % 4 === 0);
  const one = (t, seatT = SEAT) => ({ pose: m.pose(t, { seatT }), solids: m.solids(t, { seatT }) });
  const fwd = ts.map((t) => one(t));
  assert.deepEqual([...ts].reverse().map((t) => one(t)).reverse(), fwd, 'reverse order differs');
  assert.deepEqual(ts.map((t) => { one(t, SEAT + 7); return one(t); }), fwd, 'a call with another seatT changed a later answer');
  assert.ok(!JSON.stringify(fwd).includes('null'), 'a NaN or Infinity (JSON.stringify prints it as null)');
});

test('[plan] support touches the part at rest: underside on the support top, footprint fully carried, and it stays there', async () => {
  const m = await load(), s = m.solids(SEAT + 3, P), late = m.solids(SEAT + 100, P), H = size(s.slider, 1);
  assert.ok(Math.abs(gapOf(s)) <= REST_TOL * H, `rest gap ${gapOf(s)}`);
  for (const i of [0, 2]) assert.ok(s.support.min[i] <= s.slider.min[i] + EPS && s.support.max[i] >= s.slider.max[i] - EPS, `the support does not carry the footprint on axis ${i}`);
  assert.ok(Math.abs(gapOf(late)) <= REST_TOL * H && Math.abs(late.slider.min[1] - s.slider.min[1]) <= REST_TOL * H, 'the part drifts after it settled');
});

test('[derived] pose() and solids() tell one story: pose().gap is the gap of the solids', async () => {
  const m = await load();
  for (const t of RUN.filter((_, i) => i % 7 === 0)) assert.ok(Math.abs(m.pose(t, P).gap - gapOf(m.solids(t, P))) <= 1e-9, `t=${t}`);
});

test('[derived] visible support: reads as an object beyond the part (side margin 10 % of width, front lip 10 % of depth on the +z camera side, thickness 10 % of height)', async () => {
  const m = await load(), s = m.solids(SEAT + 3, P), W = size(s.slider, 0), D = size(s.slider, 2), H = size(s.slider, 1);
  assert.ok(s.slider.min[0] - s.support.min[0] >= 0.1 * W && s.support.max[0] - s.slider.max[0] >= 0.1 * W, 'side margin');
  assert.ok(s.support.max[2] - s.slider.max[2] >= 0.1 * D, 'front lip');
  assert.ok(size(s.support, 1) >= 0.1 * H, 'thickness');
});

test('[derived] latch: exactly 0 until contact, moving within one frame after it, 1 within a second, never reopens, stays in 0..1', async () => {
  const m = await load(), l = (t) => m.pose(t, P).latch;
  let prev = 0;
  for (const t of RUN) {
    const v = l(t);
    assert.ok(v >= 0 && v <= 1 + EPS, `t=${t}: latch ${v}`);
    assert.ok(v >= prev - EPS, `t=${t}: the latch reopened`);
    if (t <= SEAT + 1e-9) assert.ok(v <= EPS, `t=${t}: latched ${v} before contact`);
    prev = v;
  }
  assert.ok(l(SEAT + F) > 0, 'the latch must start moving at the contact frame (its click is the sound cue)');
  assert.ok(Math.abs(l(SEAT + 1) - 1) <= EPS, 'closed one second after contact');
});

test('[derived] contact shadow: strength in 0..1, never fades while the part comes down, clearly stronger at contact than one second before', async () => {
  const m = await load(), sh = (t) => m.pose(t, P).shadow;
  let prev = -Infinity;
  for (const t of RUN) {
    const v = sh(t);
    assert.ok(v >= 0 && v <= 1, `t=${t}: shadow ${v}`);
    if (t <= SEAT + 1e-9) { assert.ok(v >= prev - EPS, `t=${t}: the shadow faded as the part came down`); prev = v; }
  }
  assert.ok(sh(SEAT) > sh(SEAT - 1) + 0.05, `shadow ${sh(SEAT - 1)} -> ${sh(SEAT)}`);
});

test('[derived] declared contact frame: the first frame at or after seatT (float-safe: 8.3 s is frame 249 and 62/30 s is frame 62, where a plain ceil gives 250 and 63); the frame before still shows an open gap', async () => {
  const m = await load(), H = size(m.solids(SEAT, P).slider, 1);
  for (const seatT of [2.5, 8.3, 62 / 30, 0.7, 2.51, 2.5333, 2.55, 7.123]) {
    const f = m.contactFrame(seatT), q = { seatT }, onGrid = Math.abs(seatT * FPS - Math.round(seatT * FPS)) < 1e-9;
    assert.ok(Number.isInteger(f), `seatT ${seatT}: ${f}`);
    assert.ok(f / FPS >= seatT - EPS && (f - 1) / FPS < seatT - EPS, `seatT ${seatT}: frame ${f} is not the first frame at or after it`);
    assert.ok(m.pose((f - 1) * F, q).gap > 0, `seatT ${seatT}: frame ${f - 1} must still show an open gap`);
    const g = m.pose(f * F, q).gap;
    assert.ok(g >= -EPS && g <= (onGrid ? EPS : REBOUND_MAX * H), `seatT ${seatT}: gap ${g} at the contact frame ${f}`);
  }
});

test('[derived] only t - seatT matters (spec events are absolute and the scene subtracts the beat start: either time base gives the same picture)', async () => {
  const m = await load();
  for (const d of [10, 123.4]) for (const t of [SEAT - 1, SEAT - F, SEAT, SEAT + F, SEAT + 1]) {
    const a = m.pose(t, P), b = m.pose(t + d, { seatT: SEAT + d }), sa = m.solids(t, P), sb = m.solids(t + d, { seatT: SEAT + d });
    for (const k of ['gap', 'latch', 'shadow']) assert.ok(Math.abs(a[k] - b[k]) <= 1e-6, `${k} at ${t} shifted by ${d}`);
    for (const k of ['min', 'max']) sa.slider[k].forEach((v, i) => assert.ok(Math.abs(v - sb.slider[k][i]) <= 1e-6, `slider.${k}[${i}] at ${t} shifted by ${d}`));
  }
});

test('[derived] a missing or non-finite seatT throws a TypeError that names it (no NaN picture)', async () => {
  const m = await load();
  for (const bad of [undefined, null, NaN, Infinity, '2.5']) {
    assert.throws(() => m.pose(1, { seatT: bad }), { name: 'TypeError', message: /seatT/ });
    assert.throws(() => m.solids(1, { seatT: bad }), { name: 'TypeError', message: /seatT/ });
    assert.throws(() => m.contactFrame(bad), { name: 'TypeError', message: /seatT/ });
  }
  assert.throws(() => m.pose(1), { name: 'TypeError', message: /seatT/ });
});

test('[plan] pure source: no Date, random, timer, CSS motion or THREE in the file, nor inside pose(), solids() or contactFrame()', async () => {
  const m = await load(), src = fs.readFileSync(path.join(TEMPLATE_DIR, 'repair3d.js'), 'utf8');
  for (const [re, what] of BAD.filter(([, w]) => w !== 'THREE')) assert.ok(!re.test(code(src)), `${what} in repair3d.js`);
  for (const fn of [m.pose, m.solids, m.contactFrame]) for (const [re, what] of BAD) assert.ok(!re.test(code(fn.toString())), `${what} inside ${fn.name}()`);
});

test('[derived] templateSource() rewrites the FIRST id: \'...\' in the file (templates.mjs:18): the pure part must not carry one; at most one exists, the default export\'s', async () => {
  await load();
  const ids = fs.readFileSync(path.join(TEMPLATE_DIR, 'repair3d.js'), 'utf8').match(/id: '[a-z0-9]+'/g) || [];
  assert.ok(ids.length <= 1, `several id literals: ${ids}`);
  if (ids.length) assert.equal(ids[0], "id: 'repair3d'");
});

// ---- S5: the scene around the pure part (still no THREE, no browser: the pixels are browser.repair.test.mjs) ----
const SRC = () => fs.readFileSync(path.join(TEMPLATE_DIR, 'repair3d.js'), 'utf8');

test('[scene] the default export is the template: id repair3d, theme paper (never a dark frame), an async build(stage, ctx), in the shape every template has', async () => {
  const m = await load();
  assert.equal(m.default?.id, 'repair3d');
  assert.equal(m.default?.theme, 'paper');
  assert.equal(m.default?.build?.constructor?.name, 'AsyncFunction');
  assert.match(SRC(), /export default \{\s*\n\s*id: 'repair3d', theme: 'paper',\s*\n\s*async build\(stage, ctx\)/);
  assert.ok(!/theme:\s*'dark'|dark:\s*true/.test(code(SRC())), 'a dark theme or dark light rig in a paper template');
});

test('[scene] page helpers only: every import is an existing engine/ page module (no page change), and the file parses', () => {
  const modules = new Set(fs.readdirSync(PAGE_DIR).filter((f) => f.endsWith('.js')).map((f) => `engine/${f}`)), src = SRC();
  const specs = specifiers(src);
  assert.ok(specs.includes('engine/kit3d.js') && specs.includes('engine/util.js'), `imports ${specs}`);
  for (const s of specs) assert.ok(modules.has(s), `repair3d imports ${s}`);
});

test('[scene] the scene is registered: templateSource(\'repair3d\') gives the file with the beat id in the default export, once', () => {
  const src = templateSource('repair3d', { beatId: 'rp-1' });
  assert.match(src, /export default \{\s*\n\s*id: 'rp-1', theme: 'paper'/);
  assert.equal((src.match(/id: '[a-z0-9-]+'/g) || []).length, 1, 'one id literal');
});

test('[scene] seatLocal: seatT is absolute (like spec events) and the scene subtracts the beat start; params.seatT wins, else the first event; neither = a TypeError that names it', async () => {
  const m = await load();
  assert.equal(typeof m.seatLocal, 'function');
  assert.equal(m.seatLocal({ seatT: 8.3 }, [1], 6), 8.3 - 6);
  assert.equal(m.seatLocal({}, [7.5, 9], 6), 1.5);
  assert.equal(m.seatLocal(undefined, [2.5], 0), 2.5);
  for (const bad of [[{}, [], 0], [{ seatT: NaN }, [3], 0], [{ seatT: '2.5' }, [3], 0], [undefined, undefined, 0], [{}, ['x'], 0]]) assert.throws(() => m.seatLocal(...bad), { name: 'TypeError', message: /seatT/ });
});

test('[scene] camAt: a pure, finite, bounded camera path (looks slightly down, never below the support, same answer in any order)', async () => {
  const m = await load();
  assert.equal(typeof m.camAt, 'function');
  const ts = RUN.filter((_, i) => i % 5 === 0), fwd = ts.map((t) => m.camAt(t, SEAT));
  assert.deepEqual([...ts].reverse().map((t) => m.camAt(t, SEAT)).reverse(), fwd, 'reverse order differs');
  for (const c of fwd) { assert.ok(Object.values(c).every(Number.isFinite), JSON.stringify(c)); assert.ok(c.elev >= 0.1 && c.elev <= 0.45, `elev ${c.elev}`); assert.ok(Math.abs(c.az) <= 0.8, `az ${c.az}`); assert.ok(c.zoom >= 0.9 && c.zoom <= 1.3, `zoom ${c.zoom}`); }
  assert.notDeepEqual(m.camAt(SEAT - 1, SEAT), m.camAt(SEAT + 2, SEAT), 'the camera must move over the run (never a still)');
});
