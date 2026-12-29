// R3-PORT-2: the spec schema of the reel engine (src/reels/engine-spec.js). The spec is an untrusted file
// (agents write it): this is the gate before anything is copied or rendered.
// Proves: every path field is relative, plain and inside the reel folder (also through links); web addresses,
// Windows tricks, oversized and non-finite values are refused; the sanitized spec is a NEW frozen object
// (scratch dropped, mouth schedule forced to out/mouth.json) and the input is never changed.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_SPEC_LIMITS, specPathProblem, validateEngineSpec, loadEngineSpec } from '../src/reels/engine-spec.js';
import { WORK_DIR } from '../scripts/owner-paths.mjs';

const REAL_REEL = path.join(WORK_DIR, 'reels', 'ai-bijli');

function tmpDir(t, prefix = 'eng-spec-') {
  const base = process.env.ASM_TEST_RUN_DIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return dir;
}

function project(t, files = {}) {
  const dir = tmpDir(t);
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

const specText = (spec) => JSON.stringify(spec);

function goodSpec() {
  return {
    version: 1, title: 'A reel', fps: 30, duration: 20, size: [1080, 1920], scratch: 'C:/tmp/bijli-scratch-full',
    timeline: 'stage/timeline.json', sources: 'research/sources.md', derived: ['2.3'],
    audio: { voice: 'voice/vo.wav', mix: 'audio/mix.wav' },
    mouth: { vo: 'voice/vo.wav', schedule: 'audio/mouth.json' },
    scenes: { A: 'scenes/a.js', 'ch2-b': './scenes/b.js' },
    assets: { 'plates/x.jpg': 'art/x.jpg' },
    chapters: [{ id: 'hook', a: 0, b: 20, label: '// 01 - setup' }],
    counter: [{ t: 0, text: 'SCORE 1' }],
    tracker: { title: '// meter', icon: 'bulb', slots: [{ ev: 'reveal', n: '7', u: 'pts', from: [540, 676] }] },
    motion: { drift: 1, grain: 0 },
    transition: { type: 'cut', dur: 0 },
    beats: [
      { id: 'b1', a: 0, b: 10, theme: 'paper', scene: 'A', pose: 'point_viewer', poseEvents: [[2, 'thumbs_up']], headline: { words: [{ w: 'alpha', t: 1.5 }] }, chips: [{ v: '7 pts', s: 'Source, 2026', at: 2.4 }], events: [1.4] },
      { id: 'b2', a: 10, b: 20, theme: 'dark', scene: 'ch2-b', params: {} },
    ],
  };
}

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(deepFreeze); }
  return v;
};
const isDeepFrozen = (v) => v === null || typeof v !== 'object' || (Object.isFrozen(v) && Object.values(v).every(isDeepFrozen));
const fieldsOf = (err) => (err.details ?? []).map((d) => d.field);
const refusal = (code, field) => (err) => {
  assert.equal(err.name, 'AppError');
  assert.equal(err.code, code, `${field}: ${err.message}`);
  if (field) assert.ok(fieldsOf(err).includes(field), `${field} not named in ${JSON.stringify(fieldsOf(err))}`);
  assert.equal(err.retryable, false);
  return true;
};

// ---- the text rule ----

test('specPathProblem: plain relative paths are fine, everything else gets a plain-English reason', () => {
  for (const ok of ['scenes/a.js', 'a/b/c.png', './x.js', 'Scenes/A.JS', 'voice/vo vo.wav', 'a.b.c/d-e_f.json', 'out/mouth.json']) assert.equal(specPathProblem(ok), null, ok);
  for (const bad of ['', ' ', '.', './', 'scenes/', 'scenes//', '../x', 'a/../b', 'a/..', '/x', '\\x', '//h/s', '\\\\h\\s', 'C:/x', 'c:x', 'a:b', 'a.js:s', 'http://h/x', 'HTTPS://h/x', 'file:///C:/x', 'data:a,b', 'javascript:1',
    'a\\b', 'a\0b', 'a\nb', 'a\tb', 'a\u007fb', 'a*b', 'a?b', 'a<b', 'a>b', 'a|b', 'a"b', 'con', 'CON.txt', 'scenes/nul.js', 'aux', 'com1.x', 'lpt9', 'a/prn.b/c', 'a.', 'a /b', 'a/b ', 'a/b.', 'a'.repeat(261), 5, null, undefined, true, ['a'], { a: 1 }]) {
    const why = specPathProblem(bad);
    assert.equal(typeof why, 'string', `${JSON.stringify(bad)} must be refused`);
    assert.ok(why.length >= 8 &&!/undefined|\[object/.test(why), `${JSON.stringify(bad)} -> ${why}`);
  }
});

test('specPathProblem names the web address and the "goes outside" cases in simple words', () => {
  assert.match(specPathProblem('https://evil.example/x.js'), /web address|internet|network/i);
  assert.match(specPathProblem('//evil.example/x.js'), /web address|network|absolute|UNC/i);
  assert.match(specPathProblem('../x.js'), /outside|\.\./i);
  assert.match(specPathProblem('C:/x.js'), /drive|absolute/i);
});

// ---- the sanitized spec ----

test('a good spec comes back as a NEW frozen object; the input is never changed; scratch is dropped', (t) => {
  const dir = project(t);
  const raw = deepFreeze(goodSpec());
  const before = JSON.stringify(raw);
  const out = validateEngineSpec(raw, { projectDir: dir });
  assert.equal(JSON.stringify(raw), before);
  assert.notEqual(out.spec, raw);
  assert.ok(isDeepFrozen(out.spec), 'the sanitized spec is deeply frozen');
  assert.equal('scratch' in out.spec, false);
  assert.deepEqual(out.dropped.map((d) => d.field), ['scratch']);
  assert.match(out.dropped[0].reason, /scratch/i);
  assert.equal(out.spec.scenes['ch2-b'], 'scenes/b.js', 'paths are written back normalized');
  assert.equal(out.spec.mouth.schedule, 'out/mouth.json', 'the mouth schedule is forced to out/mouth.json');
  assert.equal(out.spec.mouth.vo, 'voice/vo.wav');
  assert.equal(out.spec.beats[0].headline.words[0].w, 'alpha');
  assert.deepEqual(out.spec.size, [1080, 1920]);
});

test('engine v1.3 options pass the sanitizer unchanged and name no new file (they sit under presenter, motion, lint and beats)', (t) => {
  const dir = project(t);
  const plain = validateEngineSpec({ ...goodSpec(), fps: 60 }, { projectDir: dir });
  const raw = { ...goodSpec(), fps: 60 };
  raw.presenter = { props: true, propEvents: [[1.6, 'bulb'], [3.1, 'check']], idle: 0.5, mouthSource: 'voice' };
  raw.motion = { drift: 1, chipPop: 'spring' };
  raw.lint = { profile: 'v2' };
  raw.beats = raw.beats.map((b, i) => ({ ...b, ...(i === 0 ? { hero: true } : { reveal: true }) }));
  const out = validateEngineSpec(raw, { projectDir: dir });
  assert.deepEqual(out.spec.presenter, raw.presenter);
  assert.deepEqual(out.spec.motion, raw.motion);
  assert.deepEqual(out.spec.lint, raw.lint);
  assert.equal(out.spec.beats[0].hero, true);
  assert.equal(out.spec.beats[1].reveal, true);
  assert.equal(out.spec.fps, 60);
  assert.deepEqual(out.dropped, plain.dropped, 'nothing extra is dropped');
  assert.deepEqual(out.files, plain.files, 'the options add no file to the snapshot list');
});

test('files lists every named file once per field: kind, where it is read from, where it goes in the snapshot', (t) => {
  const dir = project(t);
  const { files } = validateEngineSpec(goodSpec(), { projectDir: dir });
  const by = (field) => files.find((f) => f.field === field);
  assert.deepEqual(by('timeline'), { field: 'timeline', kind: 'timeline', from: 'stage/timeline.json', to: 'stage/timeline.json' });
  assert.equal(by('sources').kind, 'sources');
  assert.equal(by('audio.voice').from, 'voice/vo.wav');
  assert.equal(by('audio.mix').kind, 'audio');
  assert.equal(by('mouth.vo').kind, 'audio');
  assert.deepEqual(by('mouth.schedule'), { field: 'mouth.schedule', kind: 'mouth-schedule', from: 'audio/mouth.json', to: 'out/mouth.json' });
  assert.deepEqual(by('scenes.ch2-b'), { field: 'scenes.ch2-b', kind: 'scene', from: 'scenes/b.js', to: 'scenes/b.js' });
  assert.deepEqual(by('assets.plates/x.jpg'), { field: 'assets.plates/x.jpg', kind: 'asset', from: 'art/x.jpg', to: 'art/x.jpg' });
  assert.equal(files.length, 9);
  assert.ok(files.every((f) => Object.isFrozen(f)));
});

test('a spec with no mouth section gets none; optional sections may be left out', (t) => {
  const dir = project(t);
  const raw = { version: 1, title: 'x', duration: 5, scenes: { A: 'scenes/a.js' }, beats: [{ id: 'b1', a: 0, b: 5, scene: 'A' }] };
  const out = validateEngineSpec(raw, { projectDir: dir });
  assert.equal('mouth' in out.spec, false);
  assert.deepEqual(out.dropped, []);
  assert.deepEqual(out.files.map((f) => f.field), ['scenes.A']);
});

test('a mouth section without a schedule still gets the forced schedule path (the engine would otherwise use its shared out/ folder)', (t) => {
  const dir = project(t);
  const raw = { ...goodSpec(), mouth: { vo: 'voice/vo.wav' } };
  const out = validateEngineSpec(raw, { projectDir: dir });
  assert.equal(out.spec.mouth.schedule, 'out/mouth.json');
  assert.equal(out.files.some((f) => f.kind === 'mouth-schedule'), false, 'nothing to copy');
});

// ---- path escapes (every path field) ----

const PATH_FIELDS = [
  ['timeline', (r, v) => ({ ...r, timeline: v })],
  ['sources', (r, v) => ({ ...r, sources: v })],
  ['audio.voice', (r, v) => ({ ...r, audio: { ...r.audio, voice: v } })],
  ['audio.mix', (r, v) => ({ ...r, audio: { ...r.audio, mix: v } })],
  ['mouth.vo', (r, v) => ({ ...r, mouth: { ...r.mouth, vo: v } })],
  ['mouth.schedule', (r, v) => ({ ...r, mouth: { ...r.mouth, schedule: v } })],
  ['scenes.A', (r, v) => ({ ...r, scenes: { ...r.scenes, A: v } })],
  ['assets.plates/x.jpg', (r, v) => ({ ...r, assets: { 'plates/x.jpg': v } })],
];

const BAD_PATHS = [
  '../x.js', 'scenes/../../x.js', 'scenes/../a.js', '/etc/passwd', '\\\\server\\share\\x.js', '//server/share/x.js', 'C:/x.js', 'C:x.js', 'c:\\x.js',
  'scenes\\a.js', 'a.js:stream', 'a.js::$DATA',
  'http://evil.example/x.js', 'https://evil.example/x.js', 'ftp://h/x', 'file:///C:/x.js', 'data:text/javascript,alert(1)', 'javascript:alert(1)', 'ws://h/x', '//evil.example/x.js',
  'scenes/con.js', 'scenes/NUL', 'scenes/aux.txt', 'scenes/com1.js', 'scenes/LPT9.x.js',
  'scenes/a.js.', 'scenes/a.js ', 'scenes /a.js',
  'scenes/a\0.js', 'scenes/a\n.js', 'scenes/a*.js', 'scenes/a?.js', 'scenes/<a>.js', 'scenes/a|b.js', 'scenes/"a".js',
  '', '   ', '.', './', 'scenes/', 'a'.repeat(261), 5, true, null, ['a.js'], { p: 'a.js' },
  // not plain ASCII: look-alikes, a right-to-left mark, full-width letters; the console and clock devices of Windows
  'scenes/é.js', 'scenes/a‮b.js', 'scenes/ａ.js', 'scenes/a​.js', 'CONIN$', 'scenes/conout$.js', 'clock$',
];

test('every path field refuses every escape, web address and Windows trick (spec_path_outside, field named)', (t) => {
  const dir = project(t);
  let refused = 0;
  for (const [field, put] of PATH_FIELDS) {
    for (const bad of BAD_PATHS) {
      assert.throws(() => validateEngineSpec(put(goodSpec(), bad), { projectDir: dir }), refusal('engine_spec_path_outside', field), `${field} = ${JSON.stringify(bad)}`);
      refused += 1;
    }
  }
  assert.equal(refused, PATH_FIELDS.length * BAD_PATHS.length);
});

test('the real Bijli mouth.schedule shape (outside the reel) is refused and the message says what to do', (t) => {
  const dir = project(t);
  const raw = { ...goodSpec(), mouth: { vo: 'voice/vo/vo.wav', schedule: '../_kit3d/runner/out/mouth.json' } };
  assert.throws(() => validateEngineSpec(raw, { projectDir: dir }), (err) => {
    refusal('engine_spec_path_outside', 'mouth.schedule')(err);
    assert.match(err.message, /mouth\.schedule/);
    assert.match(err.message, /reel folder/i);
    assert.ok(!err.message.includes(dir), 'a message does not print this PC\'s folders');
    return true;
  });
});

test('an absolute or relative scratch is dropped, never an error: scratch is the app\'s own setting', (t) => {
  const dir = project(t);
  for (const scratch of ['C:/tmp/bijli-scratch-full', '\\\\server\\share', '../x', 'scratch', 5, null]) {
    const out = validateEngineSpec({ ...goodSpec(), scratch }, { projectDir: dir });
    assert.equal('scratch' in out.spec, false, JSON.stringify(scratch));
    assert.deepEqual(out.dropped.map((d) => d.field), ['scratch']);
  }
});

test('asset names (the published paths) follow the same text rule as file paths', (t) => {
  const dir = project(t);
  for (const key of ['../k.jpg', '/abs.jpg', 'a:b.jpg', 'a\\b.jpg', '', 'http://h/x.jpg', 'plates/con.jpg']) {
    assert.throws(() => validateEngineSpec({ ...goodSpec(), assets: { [key]: 'art/x.jpg' } }, { projectDir: dir }), refusal('engine_spec_path_outside', 'assets'), JSON.stringify(key));
  }
  const ok = validateEngineSpec({ ...goodSpec(), assets: { 'plates/a b.jpg': 'art/x.jpg', 'fonts/x.woff2': 'art/f.woff2' } }, { projectDir: dir });
  assert.deepEqual(Object.keys(ok.spec.assets).sort(), ['fonts/x.woff2', 'plates/a b.jpg']);
});

test('a path through a junction or link is refused, even one that stays inside the reel', (t) => {
  const outside = project(t, { 'a.js': 'export default {}' });
  const dir = project(t, { 'real/a.js': 'export default {}' });
  try {
    fs.symlinkSync(outside, path.join(dir, 'scenes'), 'junction');
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'alias'), 'junction');
  } catch (err) {
    t.skip(`this PC does not allow junctions here (${err.code})`);
    return;
  }
  assert.throws(() => validateEngineSpec(goodSpec(), { projectDir: dir }), (err) => refusal('engine_spec_path_outside', 'scenes.A')(err) && /link|junction/i.test(err.message));
  const inside = { ...goodSpec(), scenes: { A: 'alias/a.js' } };
  assert.throws(() => validateEngineSpec(inside, { projectDir: dir }), (err) => refusal('engine_spec_path_outside', 'scenes.A')(err) && /link|junction/i.test(err.message));
});

// ---- shape ----

test('scenes, assets, audio and mouth must be objects; audio and mouth may only name the fields the engine reads', (t) => {
  const dir = project(t);
  for (const key of ['scenes', 'assets', 'audio', 'mouth']) {
    for (const bad of [['a.js'], 'a.js', 5, null, true]) assert.throws(() => validateEngineSpec({ ...goodSpec(), [key]: bad }, { projectDir: dir }), refusal('engine_spec_invalid', key), `${key} = ${JSON.stringify(bad)}`);
  }
  assert.throws(() => validateEngineSpec({ ...goodSpec(), audio: { voice: 'a.wav', stems: 'audio/stems/x.wav' } }, { projectDir: dir }), refusal('engine_spec_invalid', 'audio'));
  assert.throws(() => validateEngineSpec({ ...goodSpec(), mouth: { vo: 'a.wav', cues: 'x.json' } }, { projectDir: dir }), refusal('engine_spec_invalid', 'mouth'));
});

test('a field the app does not know is refused (deny by default), with its name in the message', (t) => {
  const dir = project(t);
  assert.throws(() => validateEngineSpec({ ...goodSpec(), fonts: 'C:/Windows/Fonts' }, { projectDir: dir }), (err) => refusal('engine_spec_invalid', 'fonts')(err) && /fonts/.test(err.message));
  for (const known of ['version', 'title', 'fps', 'duration', 'size', 'scratch', 'timeline', 'sources', 'derived', 'audio', 'mouth', 'scenes', 'assets', 'chapters', 'counter', 'tracker', 'motion', 'transition', 'presenter', 'beats', 'lint', 'payoffWords', 'namedSources']) {
    assert.ok(ENGINE_SPEC_LIMITS.topLevelKeys.includes(known), known);
  }
});

test('text from the spec that is echoed in a message has no HTML-starting signs (safe to show anywhere)', (t) => {
  const dir = project(t);
  const hostile = '<img src=x onerror=alert(1)>&amp;';
  const specs = [{ ...goodSpec(), [hostile]: 1 }, { ...goodSpec(), scenes: { [hostile.slice(0, 20)]: 'scenes/a.js' } }, { ...goodSpec(), timeline: `${hostile}.json` }];
  for (const raw of specs) {
    assert.throws(() => validateEngineSpec(raw, { projectDir: dir }), (err) => {
      assert.equal(err.name, 'AppError');
      assert.ok(!/[<>&]/.test(err.message + JSON.stringify(err.details)), err.message);
      return true;
    });
  }
});

test('ids are plain names: scene ids, beat ids, scene and pose names', (t) => {
  const dir = project(t);
  const sceneKeys = ['a b', '../x', 'x'.repeat(65), '', 'a.b', 'a/b'];
  for (const key of sceneKeys) assert.throws(() => validateEngineSpec({ ...goodSpec(), scenes: { [key]: 'scenes/a.js' } }, { projectDir: dir }), refusal('engine_spec_invalid'), JSON.stringify(key));
  const proto = JSON.parse('{"__proto__":"scenes/a.js"}');
  assert.throws(() => validateEngineSpec({ ...goodSpec(), scenes: proto }, { projectDir: dir }), refusal('engine_spec_invalid'));
  const beat = (patch) => ({ ...goodSpec(), beats: [{ ...goodSpec().beats[0], ...patch }] });
  for (const patch of [{ id: '../x' }, { id: 'a b' }, { id: 5 }, { scene: '../x' }, { pose: '../../muse/x' }, { pose: 'a b' }, { poseEvents: [[2, '../x']] }, { poseEvents: [['2', 'rest']] }, { poseEvents: [[2]] }, { poseEvents: 'rest' }]) {
    assert.throws(() => validateEngineSpec(beat(patch), { projectDir: dir }), refusal('engine_spec_invalid'), JSON.stringify(patch));
  }
});

test('names that look like Object.prototype members are refused anywhere in the spec', (t) => {
  const dir = project(t);
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const hostile = JSON.parse(`{"${key}": {"x": 1}}`);
    assert.throws(() => validateEngineSpec({ ...goodSpec(), tracker: hostile }, { projectDir: dir }), refusal('engine_spec_invalid'), key);
    assert.throws(() => validateEngineSpec({ ...goodSpec(), beats: [{ ...goodSpec().beats[0], params: hostile }] }, { projectDir: dir }), refusal('engine_spec_invalid'), key);
  }
});

test('the spec must be a JSON object', (t) => {
  const dir = project(t);
  for (const bad of [null, [], 'x', 5, undefined]) assert.throws(() => validateEngineSpec(bad, { projectDir: dir }), refusal('engine_spec_invalid'));
});

// ---- numbers and sizes ----

test('numbers must be finite and sane: duration, fps, size, beat times, and any number anywhere', (t) => {
  const dir = project(t);
  const bad = (patch, why) => assert.throws(() => validateEngineSpec({ ...goodSpec(), ...patch }, { projectDir: dir }), refusal('engine_spec_invalid'), why);
  for (const duration of [0, -1, 901, 1e9, Infinity, -Infinity, Number.NaN, '20', null]) bad({ duration }, `duration ${String(duration)}`);
  for (const fps of [0, 121, 30.5, '30', Number.NaN]) bad({ fps }, `fps ${String(fps)}`);
  for (const size of [[1080], [1080, 1920, 3], [1080, 'x'], [10, 10], [1080, 5000], 'big', [1080.5, 1920]]) bad({ size }, `size ${JSON.stringify(size)}`);
  bad({ version: 2 }, 'version');
  bad({ counter: [{ t: 1e8, text: 'x' }] }, 'a huge number nested in counter');
  bad({ counter: [{ t: Number.NaN, text: 'x' }] }, 'NaN nested');
  bad({ counter: [{ t: Infinity, text: 'x' }] }, 'Infinity nested');
  bad({ beats: [{ ...goodSpec().beats[0], b: 25 }] }, 'a beat that ends after the reel');
  bad({ beats: [{ ...goodSpec().beats[0], a: -1 }] }, 'a beat that starts before 0');
  bad({ beats: [{ ...goodSpec().beats[0], a: 5, b: 4 }] }, 'a beat that ends before it starts');
  assert.ok(validateEngineSpec({ ...goodSpec(), duration: 900, beats: [{ id: 'b', a: 0, b: 900.04, scene: 'A' }] }, { projectDir: dir }), 'the edges are fine (a rounding gap of 0.05 s is allowed)');
});

test('oversized fields are refused: long strings, long lists, too many scenes, assets or beats, too deep, too many values', (t) => {
  const dir = project(t);
  const L = ENGINE_SPEC_LIMITS;
  const bad = (patch, why) => assert.throws(() => validateEngineSpec({ ...goodSpec(), ...patch }, { projectDir: dir }), refusal('engine_spec_invalid'), why);
  bad({ title: 'x'.repeat(201) }, 'title');
  bad({ counter: [{ t: 0, text: 'x'.repeat(L.maxString + 1) }] }, 'a long string');
  bad({ derived: Array.from({ length: L.maxArray + 1 }, () => '1') }, 'a long list');
  bad({ scenes: Object.fromEntries(Array.from({ length: L.maxScenes + 1 }, (_, i) => [`s${i}`, 'scenes/a.js'])) }, 'too many scenes');
  bad({ assets: Object.fromEntries(Array.from({ length: L.maxAssets + 1 }, (_, i) => [`p/${i}.jpg`, 'art/x.jpg'])) }, 'too many assets');
  bad({ beats: Array.from({ length: L.maxBeats + 1 }, (_, i) => ({ id: `b${i}`, a: 0, b: 1, scene: 'A' })) }, 'too many beats');
  let deep = 1;
  for (let i = 0; i < L.maxDepth + 1; i += 1) deep = { d: deep };
  bad({ tracker: deep }, 'too deep');
  bad({ counter: Array.from({ length: 800 }, () => ({ t: Array.from({ length: 130 }, () => 1) })) }, 'too many values in total');
  bad({ tracker: Object.fromEntries(Array.from({ length: L.maxKeys + 1 }, (_, i) => [`k${i}`, 1])) }, 'too many keys');
  bad({ tracker: { ['k'.repeat(101)]: 1 } }, 'a long key');
  bad({ assets: { ['a'.repeat(101)]: 'art/x.jpg' } }, 'a long asset name');
  assert.ok(validateEngineSpec({ ...goodSpec(), derived: Array.from({ length: L.maxArray }, () => '1') }, { projectDir: dir }), 'the limit itself is fine');
});

// ---- loading the file ----

test('loadEngineSpec: reads a *.spec.json that sits in the reel folder and returns the sanitized spec', (t) => {
  const dir = project(t, { 'reel.spec.json': specText(goodSpec()) });
  const out = loadEngineSpec({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') });
  assert.equal(out.specName, 'reel.spec.json');
  assert.equal(out.specBytes, fs.statSync(path.join(dir, 'reel.spec.json')).size);
  assert.equal(out.spec.title, 'A reel');
  assert.equal('scratch' in out.spec, false);
  assert.equal(out.files.length, 9);
});

test('loadEngineSpec: the file is capped at 1 MB, read once, and broken JSON is a plain error', (t) => {
  const pad = (n) => ' '.repeat(n);
  const body = specText(goodSpec());
  const exact = project(t, { 'reel.spec.json': body + pad(ENGINE_SPEC_LIMITS.maxBytes - Buffer.byteLength(body)) });
  assert.equal(fs.statSync(path.join(exact, 'reel.spec.json')).size, ENGINE_SPEC_LIMITS.maxBytes);
  assert.ok(loadEngineSpec({ projectDir: exact, specFile: path.join(exact, 'reel.spec.json') }));
  const big = project(t, { 'reel.spec.json': body + pad(ENGINE_SPEC_LIMITS.maxBytes - Buffer.byteLength(body) + 1) });
  assert.throws(() => loadEngineSpec({ projectDir: big, specFile: path.join(big, 'reel.spec.json') }), (err) => refusal('engine_spec_invalid')(err) && /1 MB/.test(err.message));
  for (const text of ['{ not json', '', '[]', 'null', '5', '"x"', '\uFEFF{}']) {
    const dir = project(t, { 'reel.spec.json': text });
    assert.throws(() => loadEngineSpec({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') }), refusal('engine_spec_invalid'), JSON.stringify(text));
  }
});

test('loadEngineSpec: the JSON error says where, and never quotes the file; a hard-linked spec is refused', (t) => {
  const secret = 'SECRET_TOKEN_abc123_not_json';
  const dir = project(t, { 'reel.spec.json': secret });
  assert.throws(() => loadEngineSpec({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') }), (err) => {
    refusal('engine_spec_invalid')(err);
    assert.match(err.message, /not valid JSON/);
    assert.ok(!err.message.includes('SECRET') && !JSON.stringify(err.details).includes('SECRET'), 'the file text is not echoed');
    return true;
  });
  fs.linkSync(path.join(dir, 'reel.spec.json'), path.join(dir, 'other-name.spec.json'));
  fs.writeFileSync(path.join(dir, 'reel.spec.json'), specText(goodSpec()));
  assert.throws(() => loadEngineSpec({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') }), (err) => refusal('engine_spec_invalid')(err) && /hard link/i.test(err.message));
});

test('loadEngineSpec: a number JSON can only write as Infinity (1e999) is refused', (t) => {
  const text = specText(goodSpec()).replace('"duration":20', '"duration":1e999');
  assert.ok(text.includes('1e999'));
  const dir = project(t, { 'reel.spec.json': text });
  assert.throws(() => loadEngineSpec({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') }), refusal('engine_spec_invalid', 'duration'));
});

test('loadEngineSpec: a very deep JSON document is refused without a crash', (t) => {
  const dir = project(t, { 'reel.spec.json': `{"tracker":${'['.repeat(20000)}${']'.repeat(20000)}}` });
  assert.throws(() => loadEngineSpec({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') }), refusal('engine_spec_invalid'));
});

test('loadEngineSpec: the spec file must be a plain *.spec.json directly inside the reel folder (not a sibling with the same prefix)', (t) => {
  const base = tmpDir(t);
  const reel = path.join(base, 'reel');
  const evil = path.join(base, 'reel-evil');
  fs.mkdirSync(path.join(reel, 'sub'), { recursive: true });
  fs.mkdirSync(evil);
  const body = specText(goodSpec());
  fs.writeFileSync(path.join(evil, 'x.spec.json'), body);
  fs.writeFileSync(path.join(reel, 'sub', 'x.spec.json'), body);
  fs.writeFileSync(path.join(reel, 'x.json'), body);
  fs.writeFileSync(path.join(reel, 'x.spec.json.exe'), body);
  fs.writeFileSync(path.join(reel, 'ok.spec.json'), body);
  fs.mkdirSync(path.join(reel, 'dir.spec.json'));
  const load = (specFile) => loadEngineSpec({ projectDir: reel, specFile });
  for (const specFile of [path.join(evil, 'x.spec.json'), path.join(reel, 'sub', 'x.spec.json'), path.join(reel, 'x.json'), path.join(reel, 'x.spec.json.exe'), path.join(reel, 'dir.spec.json'), path.join(reel, 'missing.spec.json'), path.join(reel, '..', 'reel-evil', 'x.spec.json'), 'ok.spec.json', '', 5]) {
    assert.throws(() => load(specFile), (err) => err.name === 'AppError' && /^engine_spec_/.test(err.code), String(specFile));
  }
  assert.ok(load(path.join(reel, 'ok.spec.json')));
  assert.throws(() => loadEngineSpec({ projectDir: path.join(base, 'nope'), specFile: path.join(base, 'nope', 'a.spec.json') }), (err) => /^engine_spec_/.test(err.code));
});

test('loadEngineSpec: a spec file that is a link is refused', (t) => {
  const base = tmpDir(t);
  const reel = path.join(base, 'reel');
  fs.mkdirSync(reel);
  fs.writeFileSync(path.join(base, 'target.spec.json'), specText(goodSpec()));
  try {
    fs.symlinkSync(path.join(base, 'target.spec.json'), path.join(reel, 'l.spec.json'), 'file');
  } catch (err) {
    t.skip(`this PC does not allow file links here (${err.code})`);
    return;
  }
  assert.throws(() => loadEngineSpec({ projectDir: reel, specFile: path.join(reel, 'l.spec.json') }), (err) => /^engine_spec_/.test(err.code) && /link/i.test(err.message));
});

test('many problems are collected (at most 20 listed) and the message shows the first few', (t) => {
  const dir = project(t);
  const scenes = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`s${i}`, `../x${i}.js`]));
  assert.throws(() => validateEngineSpec({ ...goodSpec(), scenes }, { projectDir: dir }), (err) => {
    refusal('engine_spec_path_outside', 'scenes.s0')(err);
    assert.equal(err.details.length, 20);
    assert.ok(err.details.every((d) => d.field && d.reason && typeof d.value === 'string' && d.value.length <= 80));
    assert.ok(err.message.length < 900);
    return true;
  });
});

// ---- real data (read only; skipped when the reel is not on this PC) ----

test('the real Bijli spec: a mouth.schedule outside the reel is refused, one inside the reel is accepted', { skip: fs.existsSync(path.join(REAL_REEL, 'reel.spec.json')) ? false : 'the Bijli reel is not on this PC' }, () => {
  const raw = JSON.parse(fs.readFileSync(path.join(REAL_REEL, 'reel.spec.json'), 'utf8'));
  // The spec on disk was first written with "../_kit3d/runner/out/mouth.json" (refused) and was fixed on 12 Nov 2026 (the file now sits in the reel
  // folder). This test must not depend on which of the two states the file is in: it builds the old state itself, then checks the real file.
  const outside = { ...raw, mouth: { ...raw.mouth, schedule: '../_kit3d/runner/out/mouth.json' } };
  assert.throws(() => validateEngineSpec(outside, { projectDir: REAL_REEL }), (err) => {
    refusal('engine_spec_path_outside', 'mouth.schedule')(err);
    assert.deepEqual(fieldsOf(err), ['mouth.schedule'], 'nothing else in the real spec is wrong: scratch is dropped, not refused');
    return true;
  });
  const fixed = { ...raw, mouth: { ...raw.mouth, schedule: 'out/mouth.json' } };
  const out = validateEngineSpec(fixed, { projectDir: REAL_REEL });
  assert.equal(Object.keys(out.spec.scenes).length, 31);
  assert.equal(out.spec.beats.length, 33);
  assert.deepEqual(out.dropped.map((d) => d.field), ['scratch']);
  assert.ok(out.files.every((f) => !path.isAbsolute(f.from) && !f.from.includes('..')));
});
