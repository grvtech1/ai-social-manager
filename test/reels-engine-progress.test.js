// R3-PORT-3: what the app reads from the reel engine's stdout (src/reels/engine-progress.js).
// Proves: a line splitter whose memory is bounded however the child prints; progress lines become plain-English job events built
// ONLY from numbers the parser read (never the child's own words); the tracker keeps a bounded log, a bounded tail and a
// throttled lock-wait message; and the final `RESULT {json}` line is accepted only when it is ASCII, at most 8 KB, valid JSON
// and matches the zod schema, and never lets the child change a prototype.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/reels-engine-progress.test.js
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRESS_LIMITS, RESULT_LIMITS, createLineSplitter, createProgressTracker, parseProgressLine, parseResultLine } from '../src/reels/engine-progress.js';

// ---- the line splitter ----

function split(chunks, opts = {}) {
  const lines = [];
  const s = createLineSplitter({ onLine: (text, meta) => lines.push({ text, truncated: meta.truncated }), ...opts });
  for (const c of chunks) s.push(c);
  s.end();
  return lines;
}

test('splitter: whole lines, a line cut across chunks, CRLF, a last line without a newline', () => {
  const out = split(['one\ntw', 'o\r\nthr', 'ee\n', 'last']);
  assert.deepEqual(out.map((l) => l.text), ['one', 'two', 'three', 'last']);
  assert.ok(out.every((l) => l.truncated === false));
});

test('splitter: an empty chunk, an empty stream and blank lines are harmless', () => {
  assert.deepEqual(split([]), []);
  assert.deepEqual(split(['', '']), []);
  assert.deepEqual(split(['\n\na\n']).map((l) => l.text), ['', '', 'a']);
});

test('splitter: a line longer than the limit is cut, flagged, and the next line is read normally (memory stays bounded)', () => {
  const big = 'x'.repeat(200_000);
  const out = split([big.slice(0, 70_000), big.slice(70_000, 140_000), `${big.slice(140_000)}\nnext line\n`], { maxLine: 1000 });
  assert.equal(out.length, 2);
  assert.equal(out[0].truncated, true);
  assert.equal(out[0].text.length, 1000);
  assert.deepEqual(out[1], { text: 'next line', truncated: false });
});

test('splitter: a line of exactly the limit is not truncated; one more character is', () => {
  assert.equal(split(['a'.repeat(50), '\n'], { maxLine: 50 })[0].truncated, false);
  assert.equal(split(['a'.repeat(51), '\n'], { maxLine: 50 })[0].truncated, true);
});

test('splitter: the default limit is 16 KB', () => {
  assert.equal(PROGRESS_LIMITS.maxLine, 16_384);
});

// ---- progress lines ----

const PLAN = 'render reel.spec.json 0-81 s -> windows 0..10 (0-88 s, widened to whole windows): 10 cached, 1 to render, PREVIEW 540x960; gpu d3d11 (verified for this machine); C: free 989 MB; scratch C:\\Users\\someone\\x\\reel-engine\\bijli-97439e';

test('progress: the plan line gives windows total, reused and to make, and says when it is a preview', () => {
  const e = parseProgressLine(PLAN);
  assert.equal(e.kind, 'plan');
  assert.deepEqual(e.data, { total: 11, cached: 10, toRender: 1, preview: true });
  assert.equal(e.message, 'Plan: 11 windows, 10 reused, 1 to make (preview size)');
  assert.ok(!/C:|someone|scratch/.test(e.message), 'no path from the child reaches a message');
  assert.equal(parseProgressLine(PLAN.replace(', PREVIEW 540x960', '')).data.preview, false);
});

test('progress: the estimate line, a finished window, a reused window, a gate re-check, lock wait, gpu, ready, done, pruned', () => {
  assert.deepEqual(parseProgressLine('  to render: w3[24-32s b1/b2]  = 240 frames, estimate ~1.1 min at 4.0 frames/s').data, { frames: 240, minutes: 1.1 });
  const win = parseProgressLine('w03 [24-32 s] 240 frames in 61.2 s = 3.92 frames/s (seek 1.2 shot 30.1 write 5.0 s)');
  assert.equal(win.kind, 'window');
  assert.deepEqual(win.data, { k: 3, frames: 240, secs: 61.2 });
  assert.deepEqual(parseProgressLine('w04 was rendered by someone else while we waited: reused').data, { k: 4 });
  assert.deepEqual(parseProgressLine('w05: its neighbour changed, rolling changes/min re-checked: 42/min over 16 s FAIL').data, { k: 5, ok: false });
  assert.equal(parseProgressLine('w05: its neighbour changed, rolling changes/min re-checked: 42/min over 16 s OK').data.ok, true);
  assert.deepEqual(parseProgressLine('render lock: waiting (position 2 of 3; held by pid 123 (render))').data, { position: 2, queueLength: 3 });
  assert.deepEqual(parseProgressLine('gpu: d3d11').data, { gpu: 'd3d11' });
  assert.equal(parseProgressLine('windows ready (7680 frames rendered in 120.4 s)').kind, 'ready');
  assert.equal(parseProgressLine('DONE C:\\x\\render.mp4: 1080x1920 30 fps 81.00 s 126.4 MB; 8640 frames rendered in 1.0 s').kind, 'done');
  assert.deepEqual(parseProgressLine('pruned 2 stale window file(s) of this reel').data, { count: 2 });
});

test('progress: the lock line with an unknown place ("?") still gives a message', () => {
  const e = parseProgressLine('render lock: waiting (position ? of 2; held by nobody)');
  assert.deepEqual(e.data, { position: null, queueLength: 2 });
  assert.equal(e.message, 'Waiting for the render lock');
});

test('progress: every message is simple English built from numbers; none contains the child\'s own words', () => {
  const lines = [PLAN, 'w03 [24-32 s] 240 frames in 61.2 s = 3.92 frames/s (x)', 'render lock: waiting (position 2 of 3; held by pid 123 (render))', 'gpu: d3d11'];
  for (const l of lines) {
    const e = parseProgressLine(l);
    assert.ok(/^[A-Za-z0-9 ,.:()'-]+$/.test(e.message), e.message);
    assert.ok(e.message.length < 120);
  }
});

test('progress: other lines give nothing (including a line that only looks like a progress line, or is hostile)', () => {
  for (const l of ['', '   ', 'hello', 'RESULT {"v":1}', 'w03 something else', 'render lock: waiting', 'gpu: ' + 'x'.repeat(100), 'gpu: bad value!', 'pruned many stale files', 'to render: nothing',
    'w03 [24-32 s] 240 frames in 61.2 s = 0 frames/s'.replace('240', '9'.repeat(30))]) {
    assert.equal(parseProgressLine(l), null, JSON.stringify(l).slice(0, 60));
  }
  assert.equal(parseProgressLine(undefined), null);
  assert.equal(parseProgressLine(42), null);
});

test('progress: a hostile long line is parsed in linear time', () => {
  const started = process.hrtime.bigint();
  for (const l of ['render ' + ' -> windows 0..1 ('.repeat(2000), 'w' + '0'.repeat(16000), 'render lock: waiting (position ' + '9'.repeat(16000), '  to render: ' + '= 1 frames, '.repeat(1200)]) parseProgressLine(l);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 200, 'under 200 ms for four 16 KB lines');
});

// ---- the tracker ----

function tracker(extra = {}) {
  const events = [];
  const t = createProgressTracker({ log: (message, data, level = 'info') => events.push({ message, data, level }), ...extra });
  return { t, events };
}

test('tracker: the plan sets the totals, each window moves the percent, a reused window counts too', () => {
  const { t, events } = tracker();
  t.line('render reel.spec.json 0-24 s -> windows 0..2 (0-24 s): 1 cached, 2 to render; gpu d3d11 (x); C: free 989 MB; scratch C:\\a');
  assert.deepEqual(t.snapshot(), { total: 3, cached: 1, toRender: 2, done: 0, percent: 0, waiting: false, logged: 1 });
  t.line('w01 [8-16 s] 240 frames in 60.0 s = 4.00 frames/s (x)');
  assert.equal(t.snapshot().percent, 50);
  t.line('w02 was rendered by someone else while we waited: reused');
  assert.equal(t.snapshot().percent, 100);
  t.line('w02 [16-24 s] 1 frames in 1.0 s = 1.00 frames/s (x)');
  assert.equal(t.snapshot().percent, 100, 'never above 100');
  assert.match(events[1].message, /^Window 1 of 2 ready \(240 frames in 60 s\)$/);
  assert.equal(events[1].level, 'info');
  assert.deepEqual(events[1].data, { progress: { done: 1, toRender: 2, percent: 50 } });
});

test('tracker: with no plan the percent is null and windows are still counted', () => {
  const { t } = tracker();
  t.line('w00 [0-8 s] 240 frames in 60.0 s = 4.00 frames/s (x)');
  assert.equal(t.snapshot().percent, null);
  assert.equal(t.snapshot().done, 1);
});

test('tracker: lock waiting is logged when the place changes, otherwise at most every 30 s', () => {
  let now = 1_000_000;
  const { t, events } = tracker({ now: () => now });
  t.line('render lock: waiting (position 3 of 3; held by x)');
  t.line('render lock: waiting (position 3 of 3; held by x)');
  now += 29_000;
  t.line('render lock: waiting (position 3 of 3; held by x)');
  assert.equal(events.length, 1);
  assert.equal(events[0].message, 'Waiting for the render lock (place 3 of 3)');
  now += 2_000;
  t.line('render lock: waiting (position 3 of 3; held by x)');
  assert.equal(events.length, 2, 'a third message after 31 s');
  t.line('render lock: waiting (position 2 of 3; held by x)');
  assert.equal(events.length, 3, 'a new place is logged at once');
  assert.equal(t.snapshot().waiting, true);
  t.line('gpu: d3d11');
  assert.equal(t.snapshot().waiting, false, 'the next line says the wait is over');
});

test('tracker: the log is bounded; after the limit one notice is written and no more', () => {
  const { t, events } = tracker({ limits: { maxLogged: 5 } });
  for (let i = 0; i < 50; i += 1) t.line(`w${String(i).padStart(2, '0')} [0-8 s] 10 frames in 1.0 s = 10.00 frames/s (x)`);
  assert.equal(events.length, 6);
  assert.equal(events[5].level, 'warn');
  assert.match(events[5].message, /no longer shown/);
  assert.equal(t.snapshot().done, 50, 'counting goes on');
});

test('tracker: the tail keeps the last lines only, each cut, control characters removed, paths stripped', () => {
  const { t } = tracker({ limits: { tailLines: 3 } });
  for (let i = 0; i < 10; i += 1) t.line(`line ${i}`);
  t.line(`bad \u0007\u001b[31m thing C:\\Users\\someone\\secret\\file.txt ${'y'.repeat(1000)}`);
  const tail = t.tail();
  assert.equal(tail.length, 3);
  assert.deepEqual(tail.slice(0, 2), ['line 8', 'line 9'], 'the last three of eleven lines: 8, 9 and the odd one');
  assert.ok(tail[2].length <= 300);
  assert.ok(!/someone|secret|\u0007|\u001b/.test(tail[2]), tail[2]);
  assert.ok(Object.isFrozen(tail));
});

test('tracker: a blank line is ignored; a flagged (cut) line never makes an event', () => {
  const { t, events } = tracker();
  t.line('');
  t.line('   ');
  t.line(PLAN, { truncated: true });
  assert.equal(events.length, 0);
  assert.equal(t.tail().length, 1, 'the cut line is in the tail for diagnosis only');
});

// ---- the RESULT line ----

const OK = { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '1 window(s) rendered', spec: 'C:\\x\\reel.spec.json', reelId: 'bijli-97439e',
  windows: { total: 11, cached: 10, rendered: 1 }, gpu: { requested: 'auto', used: 'd3d11', verified: true, slowPath: false, renderer: 'ANGLE (x)', reason: 'verdict' }, lock: { waitedS: 0 },
  outputs: [{ kind: 'video', path: 'C:\\x\\out\\render.mp4', bytes: 1234, sha256: 'a'.repeat(64) }], secs: 81.3, warnings: [{ code: 'gpu_unverified', msg: 'x' }] };
const line = (obj) => `RESULT ${JSON.stringify(obj)}`;

test('RESULT: the documented ok example is accepted and returned frozen', () => {
  const r = parseResultLine(line(OK));
  assert.equal(r.ok, true);
  assert.equal(r.result.code, 'ok');
  assert.deepEqual(r.result.windows, { total: 11, cached: 10, rendered: 1 });
  assert.equal(r.result.outputs[0].bytes, 1234);
  assert.ok(Object.isFrozen(r.result) && Object.isFrozen(r.result.windows) && Object.isFrozen(r.result.outputs));
});

test('RESULT: failure details the app uses are kept (disk_low, engine_busy, gate_failed, lint_failed, page_network_blocked)', () => {
  const base = { v: 1, tool: 'render', ok: false, retryable: true, secs: 1, warnings: [] };
  const disk = parseResultLine(line({ ...base, code: 'disk_low', exit: 3, message: 'm', drive: 'C:\\', freeMB: 500, minMB: 600 })).result;
  assert.deepEqual([disk.drive, disk.freeMB, disk.minMB], ['C:\\', 500, 600]);
  const busy = parseResultLine(line({ ...base, code: 'engine_busy', exit: 75, message: 'm', reason: 'lock-held', position: 2, queueLength: 3, waitedMin: 5.01, holder: { text: 'x', pid: 4, host: 'h', since: 's' } })).result;
  assert.deepEqual([busy.reason, busy.position, busy.queueLength], ['lock-held', 2, 3]);
  const gate = parseResultLine(line({ ...base, retryable: false, code: 'gate_failed', exit: 5, message: 'm', failures: [{ check: 'FLASH', t: 12.4, msg: 'x' }, { check: 'STILL', t: null, msg: 'y' }] })).result;
  assert.equal(gate.failures[0].t, 12.4);
  assert.equal(gate.failures[1].t, null);
  const lint = parseResultLine(line({ ...base, retryable: false, code: 'lint_failed', exit: 4, message: 'm', lint: { errors: 3, warnings: 1 } })).result;
  assert.deepEqual({ ...lint.lint }, { errors: 3, warnings: 1 });
  const net = parseResultLine(line({ ...base, retryable: false, code: 'page_network_blocked', exit: 1, message: 'm', urls: ['http://evil.example/x'] })).result;
  assert.deepEqual([...net.urls], ['http://evil.example/x']);
});

test('RESULT: unknown extra fields are dropped, not passed on', () => {
  const r = parseResultLine(line({ ...OK, evil: { deep: [1, 2, 3] }, plan: ['x'] })).result;
  assert.equal(r.evil, undefined);
  assert.equal(r.plan, undefined);
});

test('RESULT: a __proto__ key cannot change a prototype', () => {
  const r = parseResultLine(`RESULT ${JSON.stringify(OK).slice(0, -1)},"__proto__":{"polluted":true},"constructor":{"x":1}}`);
  assert.equal(r.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(r.result), Object.prototype);
  assert.equal(r.result.polluted, undefined);
});

test('RESULT: refused with a reason - not a RESULT line, empty, garbage JSON, not an object, too long, not ASCII', () => {
  const why = (text) => { const r = parseResultLine(text); return r.ok ? 'accepted' : r.reason; };
  assert.equal(why(''), 'missing');
  assert.equal(why('done'), 'missing');
  assert.equal(why(' RESULT {}'), 'missing');
  assert.equal(why('RESULT'), 'missing');
  assert.equal(why('RESULT {not json'), 'not_json');
  assert.equal(why('RESULT [1,2]'), 'schema');
  assert.equal(why('RESULT "text"'), 'schema');
  assert.equal(why('RESULT null'), 'schema');
  assert.equal(why(`RESULT ${JSON.stringify({ ...OK, message: 'x'.repeat(RESULT_LIMITS.maxJson) })}`), 'too_long');
  assert.equal(why(`RESULT ${JSON.stringify({ ...OK, message: 'caf\u00e9' })}`), 'not_ascii');
  assert.equal(why(`${line(OK)}\u0000`), 'not_ascii');
  assert.equal(why(undefined), 'missing');
  assert.equal(RESULT_LIMITS.maxJson, 8192);
});

test('RESULT: a line of exactly 8192 JSON characters is accepted', () => {
  const pad = JSON.stringify({ ...OK, message: '' });
  const message = 'm'.repeat(RESULT_LIMITS.maxJson - pad.length);
  const text = `RESULT ${JSON.stringify({ ...OK, message })}`;
  assert.equal(text.length - 7, 8192);
  assert.equal(parseResultLine(text).ok, true);
  assert.equal(parseResultLine(`${text} `).ok, false);
});

test('RESULT: the schema refuses wrong types and out-of-range values, and says which field (never the value)', () => {
  const bad = (patch) => parseResultLine(line({ ...OK, ...patch }));
  for (const patch of [{ v: 2 }, { tool: 5 }, { tool: '' }, { tool: 'x'.repeat(61) }, { ok: 'yes' }, { code: 'Not A Code' }, { code: 'x'.repeat(50) }, { exit: 256 }, { exit: -1 }, { exit: 1.5 }, { retryable: 1 },
    { message: 42 }, { windows: { total: -1, cached: 0, rendered: 0 } }, { windows: { total: 1e9, cached: 0, rendered: 0 } }, { windows: { total: 'a', cached: 0, rendered: 0 } },
    { outputs: [{ kind: 'video', path: 'x', bytes: -5, sha256: 'a'.repeat(64) }] }, { outputs: [{ kind: 'video', path: 'x', bytes: 5, sha256: 'zz' }] },
    { outputs: new Array(51).fill({ kind: 'video', path: 'x', bytes: 5 }) }, { secs: 'fast' }, { reelId: 7 }]) {
    const r = bad(patch);
    assert.equal(r.ok, false, JSON.stringify(patch).slice(0, 80));
    assert.equal(r.reason, 'schema');
    assert.ok(Array.isArray(r.fields) && r.fields.length >= 1 && r.fields.length <= 3);
    assert.ok(r.fields.every((f) => typeof f === 'string' && f.length < 80));
  }
  assert.equal(parseResultLine(line({ v: 1, tool: 'render', ok: true })).ok, false, 'missing required fields');
});

test('RESULT: informational text and lists longer than the app shows are CUT, the line is still accepted (L1: a refused line hides the real reason of a failure)', () => {
  const base = { v: 1, tool: 'render', ok: false, retryable: false, exit: 5, code: 'gate_failed', message: 'm' };
  // the engine itself cuts a long line to strings of 500 characters + "..." and lists of 50, so these are normal lines
  const gate = parseResultLine(line({ ...base, failures: [{ check: 'FLASH', t: 1.5, msg: 'f'.repeat(503) }, { check: 'STILL', t: null, msg: 'short' }] }));
  assert.equal(gate.ok, true, JSON.stringify(gate));
  assert.equal(gate.result.failures[0].msg.length, 500);
  assert.equal(gate.result.failures[1].msg, 'short');
  const net = parseResultLine(line({ ...base, code: 'page_network_blocked', exit: 1, urls: Array.from({ length: 25 }, (_, i) => `http://evil.example/${i}${'u'.repeat(400)}`.slice(0, 480)).slice(0, 12).concat(Array.from({ length: 13 }, (_, i) => `http://b.example/${i}`)) }));
  assert.equal(net.ok, true, JSON.stringify(net));
  assert.equal(net.result.urls.length, 20, 'the list is cut to 20');
  assert.ok(net.result.urls.every((u) => u.length <= 300), 'each address is cut to 300');
  assert.equal(net.result.urls[19], 'http://b.example/7', 'the first entries stay');
  const many = parseResultLine(line({ ...OK, warnings: Array.from({ length: 120 }, (_, i) => ({ code: 'w', msg: `m${i}` })) }));
  assert.equal(many.ok, true);
  assert.equal(many.result.warnings.length, 100);
  assert.equal(many.result.warnings[99].msg, 'm99');
  const longWarning = parseResultLine(line({ ...OK, warnings: [{ code: 'gpu_unverified', msg: 'w'.repeat(1200) }], gpu: { renderer: 'R'.repeat(400) } }));
  assert.equal(longWarning.ok, true);
  assert.equal(longWarning.result.warnings[0].msg.length, 1000);
  assert.equal(longWarning.result.gpu.renderer.length, 300);
  assert.ok(Object.isFrozen(longWarning.result.warnings[0]));
});

test('RESULT: what the app compares or needs exactly is still refused when it is too long (a path, a code, the tool)', () => {
  assert.equal(parseResultLine(line({ ...OK, outputs: [{ kind: 'video', path: 'x'.repeat(1025), bytes: 5 }] })).ok, false);
  assert.equal(parseResultLine(line({ ...OK, code: 'x'.repeat(50) })).ok, false);
  assert.equal(parseResultLine(line({ ...OK, warnings: [{ code: 'c'.repeat(61), msg: 'm' }] })).ok, false);
});

test('RESULT: a minimal valid line (only the required fields) is accepted', () => {
  const r = parseResultLine(line({ v: 1, tool: 'render', ok: false, code: 'internal', exit: 1, retryable: false, message: 'boom' }));
  assert.equal(r.ok, true);
  assert.equal(r.result.windows, undefined);
});

test('RESULT: a lock-status style exit (1) with code engine_busy still parses (the app checks consistency, not the parser)', () => {
  assert.equal(parseResultLine(line({ v: 1, tool: 'lock-status', ok: false, code: 'engine_busy', exit: 1, retryable: true, message: 'held' })).ok, true);
});
