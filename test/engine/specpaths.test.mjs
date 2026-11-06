// specpaths.test.mjs - F2: the spec path sanitizer (lib/specpaths.mjs) and how loadSpec uses it (strict / warn / --allow-outside-paths). No browser.
// The spec is written by agents = untrusted input: every path field must be relative, clean and inside the spec folder (also after junctions are resolved).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { checkSpecPaths } from '../../src/reels/engine/lib/specpaths.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { HERE } from './helpers.mjs';

const RUNNER = path.resolve(HERE, '..', '..', 'src', 'reels', 'engine'), WORK = path.resolve(RUNNER, '..', '..', '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'specpaths-')), dir = path.join(base, 'reel'), outside = path.join(base, 'elsewhere');
fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true }); fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(dir, 'scenes', 'a.js'), 'export default {};\n');
fs.writeFileSync(path.join(outside, 'a.js'), 'export default {};\n');
test.after(() => {
  for (const l of ['linkout', 'linkin']) { try { fs.unlinkSync(path.join(dir, l)); } catch { try { fs.rmdirSync(path.join(dir, l)); } catch { /* none */ } } }
  fs.rmSync(base, { recursive: true, force: true });
});

const check = (raw) => checkSpecPaths({ dir, raw });
// one path field of every kind the sanitizer must cover, each set to the same value
const FIELDS = {
  timeline: (v) => ({ timeline: v }), sources: (v) => ({ sources: v }), 'audio.voice': (v) => ({ audio: { voice: v } }), 'audio.mix': (v) => ({ audio: { mix: v } }),
  'mouth.vo': (v) => ({ mouth: { vo: v } }), 'mouth.schedule': (v) => ({ mouth: { schedule: v } }), 'scenes.s': (v) => ({ scenes: { s: v } }), 'assets.k': (v) => ({ assets: { k: v } }),
};

test('good relative paths give no issue in any field', () => {
  for (const v of ['scenes/a.js', 'a/../scenes/a.js', 'voice\\vo.wav', '.hidden/x.json', 'a..b', 'x/y/z.mp4', 'nulled.txt', 'console.log', 'COM10.txt', 'a b/c d.js']) {
    for (const [field, mk] of Object.entries(FIELDS)) assert.deepEqual(check(mk(v)), [], `${field} = ${JSON.stringify(v)}`);
  }
  assert.deepEqual(check({ scratch: 'scratch/here' }), []);
  assert.deepEqual(check({}), []);
});

const BAD = {
  'a drive letter': ['C:/x/a.js', 'c:\\x\\a.js', 'Z:a.js'],
  'a UNC prefix': ['\\\\server\\share\\a.js', '//server/share/a.js'],
  'a leading slash': ['/etc/a.js', '/a.js'],
  'a leading backslash': ['\\a.js', '\\scenes\\a.js'],
  'a NUL byte': ['scenes/a\0.js', '\0'],
  'a colon (drive or alternate data stream)': ['scenes/a.js:stream', 'a:b.js'],
  'a segment ending in a dot': ['scenes./a.js', 'scenes/a.js.', 'a../b.js'],
  'a segment ending in a space': ['scenes /a.js', 'scenes/a.js ', 'scenes/a.js \\x'],
  'a Windows reserved name': ['CON', 'scenes/nul.js', 'AUX.txt', 'a/COM1', 'lpt9.log', 'prn'],
  'a ".." that leaves the spec folder': ['../x.js', 'a/../../x.js', '..', 'scenes/../../elsewhere/a.js'],
  'something that is not a string': [42, { a: 1 }, ['x'], true],
};
for (const [form, values] of Object.entries(BAD)) {
  test(`bad form: ${form} is rejected in every path field (one issue each)`, () => {
    for (const v of values) {
      for (const [field, mk] of Object.entries(FIELDS)) {
        const issues = check(mk(v));
        assert.equal(issues.length, 1, `${field} = ${JSON.stringify(v)} -> ${JSON.stringify(issues)}`);
        assert.equal(issues[0].field, field); assert.equal(typeof issues[0].reason, 'string'); assert.ok(issues[0].reason.length > 5);
      }
    }
  });
}

test('a spec scratch that is absolute is an error (a machine setting: use settings, env or --scratch); a relative one inside the folder is fine', () => {
  const abs = path.resolve(base, 'scratch');
  const issues = check({ scratch: abs });
  assert.equal(issues.length, 1); assert.equal(issues[0].field, 'scratch'); assert.match(issues[0].reason, /--scratch/); assert.match(issues[0].reason, /settings/);
  assert.equal(check({ scratch: 'C:/tmp/x' }).length, 1);
  assert.deepEqual(check({ scratch: 'scratch' }), []);
});

test('a junction inside the reel folder that points outside is rejected (realpath); a junction that stays inside is fine', () => {
  fs.symlinkSync(outside, path.join(dir, 'linkout'), 'junction');
  const issues = check({ scenes: { s: 'linkout/a.js' } });
  assert.equal(issues.length, 1); assert.equal(issues[0].field, 'scenes.s'); assert.match(issues[0].reason, /junction|link|real/i);
  assert.equal(check({ scenes: { s: 'linkout/does-not-exist.js' } }).length, 1, 'the link itself already leaves the folder, also for a file that is not there yet');
  fs.symlinkSync(path.join(dir, 'scenes'), path.join(dir, 'linkin'), 'junction');
  assert.deepEqual(check({ scenes: { s: 'linkin/a.js' } }), []);
  assert.ok(fs.existsSync(path.join(outside, 'a.js')), 'the junction target must survive');
});

// the Bijli spec: absolute scratch + a mouth schedule in the runner folder. Its text is used from a copy, in a temp folder, so the real spec is never touched.
const BIJLI_LIKE = { version: 1, scratch: 'C:/tmp/bijli-scratch-full', timeline: 'stage/timeline.json', sources: 'research/sources_v2.md', audio: { voice: 'voice/vo/vo.wav', mix: 'audio/mix.wav' },
  mouth: { vo: 'voice/vo/vo.wav', schedule: '../_kit3d/runner/out/mouth.json' }, scenes: { A: 'scenes/a.js', B: 'scenes/b.js' }, assets: { 'plates/substation-night.jpg': 'hf/proj/assets/plates/substation-night.jpg' }, beats: [] };

test('the Bijli spec reports exactly 2 issues (scratch, mouth.schedule)', () => {
  const real = path.join(WORK, 'reels', 'ai-bijli', 'reel.spec.json');
  const raw = fs.existsSync(real) ? JSON.parse(fs.readFileSync(real, 'utf8')) : BIJLI_LIKE;
  const copy = path.join(dir, 'bijli.spec.json');
  fs.writeFileSync(copy, JSON.stringify(raw));
  const fields = (S) => checkSpecPaths(S).map((i) => i.field).sort();
  assert.deepEqual(fields(loadSpec(copy, { paths: 'warn' })), ['mouth.schedule', 'scratch']);
  assert.deepEqual(checkSpecPaths({ dir, raw: BIJLI_LIKE }).map((i) => i.field).sort(), ['mouth.schedule', 'scratch']);
  if (fs.existsSync(real)) assert.deepEqual(fields(loadSpec(real, { paths: 'warn' })), ['mouth.schedule', 'scratch'], 'in place (with its real files, junctions and all)');
});

const spec = (name, raw) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(raw)); return f; };
const quiet = (fn) => { const orig = console.error, lines = []; console.error = (...a) => lines.push(a.join(' ')); try { return [fn(), lines]; } finally { console.error = orig; } };

test('strict mode throws spec_path_outside; warn mode (the default) warns once per path and loads; --allow-outside-paths turns errors into warnings', () => {
  const f = spec('s1.spec.json', { ...BIJLI_LIKE, scratch: undefined, mouth: { schedule: '../elsewhere/m.json' }, scenes: { s: '../elsewhere/a.js' } });
  assert.throws(() => loadSpec(f, { paths: 'strict' }), (e) => e.code === 'spec_path_outside' && /mouth\.schedule/.test(e.message) && /scenes\.s/.test(e.message) && e.details.issues.length === 2);
  let [S, lines] = quiet(() => loadSpec(f, { paths: 'warn' }));
  assert.equal(S.pathIssues.length, 2); assert.equal(lines.filter((l) => /^WARNING/.test(l)).length, 2);
  [S, lines] = quiet(() => loadSpec(f));
  assert.equal(S.pathIssues.length, 2, 'warn is the default'); assert.equal(lines.length, 2);
  [S, lines] = quiet(() => loadSpec(f, { paths: 'strict', allowOutside: true }));
  assert.equal(S.pathIssues.length, 2); assert.equal(S.allowOutside, true); assert.equal(lines.filter((l) => /^WARNING/.test(l)).length, 2);
  assert.ok(lines.every((l) => /--allow-outside-paths/.test(l)), 'each warning says why it is only a warning');
  [S] = quiet(() => loadSpec(spec('s2.spec.json', { version: 1, beats: [] }), { paths: 'strict' }));
  assert.deepEqual(S.pathIssues, []); assert.equal(S.allowOutside, false);
});

test('strict mode checks BEFORE it reads the timeline / sources (an outside file is never opened)', () => {
  fs.writeFileSync(path.join(outside, 'broken.json'), '{ not json');
  const f = spec('s3.spec.json', { version: 1, timeline: '../elsewhere/broken.json', beats: [] });
  assert.throws(() => loadSpec(f, { paths: 'strict' }), (e) => e.code === 'spec_path_outside');
});

test('a spec can never grant --allow-outside-paths to itself', () => {
  const f = spec('s4.spec.json', { version: 1, allowOutside: true, 'allow-outside-paths': true, scratch: path.resolve(base, 'x'), beats: [] });
  assert.throws(() => loadSpec(f, { paths: 'strict' }), (e) => e.code === 'spec_path_outside');
  assert.equal(quiet(() => loadSpec(f, { paths: 'warn' }))[0].allowOutside, false);
});

test('the CLI flag --allow-outside-paths is read from the process arguments when the caller passes no option (covers the tools that only call loadSpec(file))', () => {
  const f = spec('s5.spec.json', { version: 1, scratch: path.resolve(base, 'x'), beats: [] });
  const code = `const { loadSpec } = await import('${pathToFileURL(path.join(RUNNER, 'lib/spec.mjs')).href}'); try { const S = loadSpec(process.argv[1], { paths: 'strict' }); console.log('ok ' + S.allowOutside); } catch (e) { console.log(e.code); }`;
  const run = (...extra) => spawnSync(process.execPath, ['--input-type=module', '-e', code, f, ...extra], { encoding: 'utf8' }).stdout.trim().split('\n').pop();
  assert.equal(run(), 'spec_path_outside');
  assert.equal(run('--allow-outside-paths'), 'ok true');
});
