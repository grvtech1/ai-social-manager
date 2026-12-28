import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { checkedWhisperResult, fasterWhisperFiles, fasterWhisperStatus, hearParts, runWithRoom, transcribeFasterWhisper } from '../src/media/asr-faster-whisper.js';
import { HINT } from '../src/media/asr-recipe.js';
import { isOutOfMemory } from '../src/media/ffmpeg.js';
import { WHY, whyFailed } from '../src/content/takes-heard.js';
import { hearRecording } from '../src/media/timing.js';

function installed() {
  const dir = fs.mkdtempSync(path.join(paths.data, 'offline-asr-'));
  for (const name of ['python.exe', 'model.bin', 'config.json', 'tokenizer.json', 'vocabulary.json', 'audio.wav']) fs.writeFileSync(path.join(dir, name), 'fixture');
  return { dir, tools: { python: path.join(dir, 'python.exe'), modelDir: dir }, audio: path.join(dir, 'audio.wav') };
}
// Made-up sound levels (10 ms, dB): three seconds of voice; the tests never read a real sound.
const VOICE = async () => new Float32Array(300).fill(-20);
const result = { text: 'Aapka data safe hai.', seconds: 2.8, words: [{ text: ' Aapka', start: 0.12, end: 0.48 }, { text: 'data', start: 0.5, end: 1.1 }, { text: 'safe', start: 1.2, end: 1.7 }, { text: 'hai.', start: 1.9, end: 2.3 }] };

test('missing model or executable fails before any process, upload or download', async () => {
  const tools = { python: '', modelDir: '' };
  assert.equal(fasterWhisperFiles(tools), false);
  const run = () => { throw new Error('must not run'); };
  const status = await fasterWhisperStatus({ tools, run });
  assert.equal(status.ready, false);
  await assert.rejects(transcribeFasterWhisper('audio.wav', { tools, run }), (e) => e.code === 'missing_requirement');
});

test('a partial local model is not marked ready', async () => {
  const f = installed();
  try {
    assert.equal(fasterWhisperFiles(f.tools), true, 'positive control: complete fixture');
    fs.rmSync(path.join(f.dir, 'model.bin'));
    assert.equal(fasterWhisperFiles(f.tools), false);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('status only inspects package availability and never loads a model', async () => {
  const f = installed();
  try {
    const run = async (bin, args, options) => {
      assert.equal(bin, f.tools.python);
      assert.equal(args[0], '-I');
      assert.deepEqual(JSON.parse(options.input), { check: true });
      return { stdout: '{"ready":true}' };
    };
    assert.equal((await fasterWhisperStatus({ tools: f.tools, run })).ready, true);
    assert.equal((await fasterWhisperStatus({ tools: f.tools, run: async () => ({ stdout: '{"ready":false}' }) })).ready, false);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('CPU offline recognition passes Hindi and local paths; returned times keep input file clock', async () => {
  const f = installed();
  try {
    const run = async (bin, args, options) => {
      assert.equal(bin, f.tools.python);
      assert.equal(args[0], '-I');
      assert.deepEqual(JSON.parse(options.input), { audioFile: f.audio, modelDir: f.dir, language: 'hi', threads: 2, latin: true, hotwords: HINT, temperature: [0, 0.4], clips: [0, 3] });
      assert.equal(options.timeoutMs, 12000);
      return { stdout: JSON.stringify(result) };
    };
    const out = await transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run, timeoutMs: 12000, levels: VOICE });
    assert.equal(out.clock, 'file');
    assert.equal(out.words[0].start, 0.12, 'no automatic shift, speed-up or silence removal');
    assert.equal(out.words.at(-1).end, 2.3);
    assert.equal(out.words[0].text, 'Aapka');
    assert.equal(out.engine, 'faster-whisper-cpu-int8');
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('English, and a language the app does not know, are asked exactly as before: no hint, no letters rule, no windows', async () => {
  const f = installed();
  try {
    const asked = [];
    const run = async (_bin, _args, options) => { asked.push(JSON.parse(options.input)); return { stdout: JSON.stringify(result) }; };
    const levels = async () => { throw new Error('its sound is not measured'); };
    for (const language of ['english', null]) await transcribeFasterWhisper(f.audio, { language, tools: f.tools, run, timeoutMs: 12000, levels });
    assert.deepEqual(asked, [{ audioFile: f.audio, modelDir: f.dir, language: 'en', threads: 2 }, { audioFile: f.audio, modelDir: f.dir, language: null, threads: 2 }]);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('a take without any voice: the model is not started, and the reason is "no words", not "it did not finish"', async () => {
  const f = installed();
  try {
    const silent = (e) => e.code === 'integration_error' && e.details.silent === true;
    const never = () => { throw new Error('must not run'); };
    await assert.rejects(transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run: never, levels: async () => new Float32Array(3000).fill(-70) }), silent);
    const nothing = async () => ({ stdout: JSON.stringify({ text: '', words: [], seconds: 3 }) });
    await assert.rejects(transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run: nothing, levels: VOICE }), silent);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('a file for which the model only went in a circle is heard once more, window by window; still nothing is never called silent', async () => {
  const f = installed();
  try {
    const circle = 'Kya aapko Ye aapko pata hai? hai? pata ye aapko pata hai? ye aapko hai?'.split(' ').map((text, i) => ({ text, start: 0.1 + i * 0.18, end: 0.26 + i * 0.18 }));
    const asked = [];
    const worker = (second) => async (_bin, _args, { input }) => {
      asked.push(JSON.parse(input));
      return { stdout: JSON.stringify({ text: 'x', seconds: 3, words: asked.at(-1).parts ? second : circle }) };
    };
    const out = await transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run: worker([wordAt([0.2], 'form'), wordAt([1], 'bhara')]), levels: VOICE });
    assert.equal(out.text, 'form bhara');
    assert.deepEqual(asked.map((r) => r.parts?.map(([from, to]) => [from, to])), [undefined, [[0, 3]]], 'the same window, alone');
    await assert.rejects(transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run: worker(circle), levels: VOICE }), (e) => e.code === 'integration_error' && !e.details?.silent);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('how sure the model was of each word comes through; an older answer without it reads as before', () => {
  const words = result.words.map((w, i) => (i === 1 ? { ...w, p: 0.31 } : i === 2 ? { ...w, p: 'x' } : w));
  assert.deepEqual(checkedWhisperResult({ ...result, words }).words.map((w) => w.p), [undefined, 0.31, undefined, undefined]);
  assert.equal(checkedWhisperResult(result).words.some((w) => 'p' in w), false);
});

test('the hint the model was given never comes back as his words', async () => {
  const f = installed();
  try {
    const echo = HINT.split(' ').slice(0, 10).map((text, i) => ({ text, start: 1 + i * 0.1, end: 1.08 + i * 0.1 }));
    const words = [{ text: 'Dukaan', start: 0.1, end: 0.6 }, ...echo, { text: 'band', start: 2.5, end: 2.8 }];
    const run = async () => ({ stdout: JSON.stringify({ text: 'x', words, seconds: 3 }) });
    const out = await transcribeFasterWhisper(f.audio, { language: 'hinglish', tools: f.tools, run, levels: VOICE });
    assert.equal(out.text, 'Dukaan band');
    assert.equal(out.words.length, 2);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('an answer whose letters were cut in two on the way here is refused: the worker writes ASCII only', async () => {
  const f = installed();
  try {
    const run = async () => ({ stdout: JSON.stringify(result).replace('safe', 'sa\uFFFDfe') });
    await assert.rejects(transcribeFasterWhisper(f.audio, { tools: f.tools, run, timeoutMs: 12000 }), /U\+FFFD/);
    // The same character as the worker writes it (an escape) is the model's own: only its word goes.
    const words = Array.from({ length: 6 }, (_, i) => ({ text: i === 3 ? '\uFFFD' : `w${i}`, start: i, end: i + 0.5 }));
    const own = async () => ({ stdout: JSON.stringify({ text: 'x', seconds: 7, words }).replace('\uFFFD', '\\ufffd') });
    assert.equal((await transcribeFasterWhisper(f.audio, { tools: f.tools, run: own, timeoutMs: 12000 })).text, 'w0 w1 w2 w4 w5');
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('a long take has the time its length needs: five times its sound and the loading of the model, never under the given limit', async () => {
  const f = installed();
  try {
    const limits = [];
    const run = async (_bin, _args, options) => { limits.push(options.timeoutMs); return { stdout: JSON.stringify(result) }; };
    for (const seconds of [60, 1200]) await transcribeFasterWhisper(f.audio, { tools: f.tools, run, probeAudio: async () => ({ format: { duration: seconds } }) });
    assert.deepEqual(limits, [15 * 60_000, 103 * 60_000]);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

/** A stand-in for the worker's second mode: `answer(parts, start)` gives what one start says; the requests are kept. */
function partsWorker(answer) {
  const asked = [];
  const run = async (_python, _args, { input, timeoutMs }) => {
    const request = JSON.parse(input);
    asked.push({ ...request, timeoutMs });
    return { stdout: JSON.stringify({ text: 'x', seconds: 200, ...answer(request.parts, asked.length) }) };
  };
  return { asked, run };
}
const LONG_VOICE = new Float32Array(20000).fill(-20).fill(-70, 0, 200);
const wordAt = ([from], text = 'kal') => ({ text, start: from + 0.3, end: from + 0.6, p: 0.9 });

test('parts heard again: one start for all of them, each with six times its length but at least a minute', async () => {
  const f = installed();
  try {
    const { asked, run } = partsWorker((parts) => ({ words: parts.map((p) => wordAt(p)) }));
    const words = await hearParts(f.audio, [{ from: 45.6, to: 60.1 }, { from: 80, to: 84 }], { language: 'hinglish', levels: LONG_VOICE, tools: f.tools, run });
    assert.deepEqual(words.map((w) => w.start.toFixed(1)), ['45.9', '80.3']);
    assert.equal(asked.length, 1);
    assert.deepEqual(asked[0].parts, [[45.6, 60.1, 87], [80, 84, 60]]);
    assert.equal(asked[0].latin, true);
    assert.equal(asked[0].hotwords, HINT);
    assert.deepEqual(asked[0].temperature, [0, 0.4], 'two tries, not six');
    assert.equal(asked[0].clips, undefined);
    assert.ok(asked[0].timeoutMs >= (87 + 60) * 1000 + 60_000, 'time for the parts and for loading the model');
    const english = partsWorker((parts) => ({ words: parts.map((p) => wordAt(p, 'then')) }));
    await hearParts(f.audio, [{ from: 80, to: 84 }], { language: 'english', levels: LONG_VOICE, tools: f.tools, run: english.run });
    assert.deepEqual([english.asked[0].language, english.asked[0].latin, english.asked[0].hotwords, english.asked[0].temperature], ['en', undefined, undefined, [0, 0.4]]);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('a long part is heard in windows like a whole take, and one without his voice is not heard at all', async () => {
  const f = installed();
  try {
    const { asked, run } = partsWorker((parts) => ({ words: parts.map((p) => wordAt(p)) }));
    await hearParts(f.audio, [{ from: 0, to: 1.5 }, { from: 100, to: 140 }], { language: 'hindi', levels: LONG_VOICE, tools: f.tools, run });
    assert.deepEqual(asked[0].parts.map(([from, to]) => [from, to]), [[100, 128], [128, 140]]);
    assert.deepEqual(await hearParts(f.audio, [{ from: 0, to: 1.5 }], { language: 'hindi', levels: LONG_VOICE, tools: f.tools, run: () => { throw new Error('must not run'); } }), []);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('a part that is given up does not take the others with it: the model starts again behind it', async () => {
  const f = installed();
  try {
    const parts = [{ from: 10, to: 14 }, { from: 30, to: 34 }, { from: 50, to: 54 }];
    const { asked, run } = partsWorker((left, start) => (start === 1 ? { words: [wordAt(left[0])], gaveUp: 1 } : { words: left.map((p) => wordAt(p)) }));
    const notes = [];
    const words = await hearParts(f.audio, parts, { language: 'hinglish', levels: LONG_VOICE, tools: f.tools, run, log: (m) => notes.push(m) });
    assert.deepEqual(words.map((w) => w.start), [10.3, 50.3]);
    assert.deepEqual(asked[1].parts, [[50, 54, 60]]);
    assert.equal(notes.length, 1);
    // The first one given up before a word was heard; and a start that breaks off after words were heard.
    const first = partsWorker((left, start) => (start === 1 ? { words: [], gaveUp: 0 } : { words: left.map((p) => wordAt(p)) }));
    assert.deepEqual((await hearParts(f.audio, parts, { language: 'hinglish', levels: LONG_VOICE, tools: f.tools, run: first.run })).map((w) => w.start), [30.3, 50.3]);
    const breaks = partsWorker((left, start) => { if (start === 2) throw new Error('memory'); return { words: [wordAt(left[0])], gaveUp: 1 }; });
    assert.deepEqual((await hearParts(f.audio, parts, { language: 'hinglish', levels: LONG_VOICE, tools: f.tools, run: breaks.run })).map((w) => w.start), [10.3]);
    const broken = partsWorker(() => { throw new Error('memory'); });
    await assert.rejects(hearParts(f.audio, parts, { language: 'hinglish', levels: LONG_VOICE, tools: f.tools, run: broken.run }), /memory/);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('a circle whose words have no length does not cost him the words before it: only the circle goes', async () => {
  const f = installed();
  try {
    const good = 'aaj dukaan par ek naya form aaya usme naam likhna tha'.split(' ').map((text, i) => ({ text, start: 0.1 + i * 0.1, end: 0.18 + i * 0.1, p: 0.9 }));
    // 28 Dec 2026: 59 of 199 words of a take, all of them the circle at its end, stood at one moment; the whole take was refused.
    const circle = 'Kya aapko Ye aapko pata hai? hai? pata ye aapko pata hai? ye aapko hai?'.split(' ').map((text, i) => ({ text, start: 1.5 + (i < 3 ? i * 0.1 : 0.3), end: 1.5 + (i < 3 ? 0.08 + i * 0.1 : 0.3) }));
    const asked = [];
    const run = async (_bin, _args, { input }) => { asked.push(JSON.parse(input)); return { stdout: JSON.stringify({ text: 'x', seconds: 3, words: [...good, ...circle] }) }; };
    const out = await transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run, levels: VOICE });
    assert.equal(out.text, good.map((w) => w.text).join(' '));
    assert.equal(asked.length, 1);
    const part = await hearParts(f.audio, [{ from: 0, to: 3 }], { language: 'hindi', levels: await VOICE(), tools: f.tools, run });
    assert.equal(part.length, good.length, 'the same when a part is heard again');
    // Words without a length that are no circle: those go, the others stay; the speech under them is found by unheard.js.
    const flat = async () => ({ stdout: JSON.stringify({ text: 'x', seconds: 3, words: [...good.slice(0, 5), ...'woh kal subah phir milenge bhai'.split(' ').map((text) => ({ text, start: 2, end: 2 }))] }) });
    assert.equal((await transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run: flat, levels: VOICE })).words.length, 5);
    await assert.rejects(transcribeFasterWhisper(f.audio, { language: 'english', tools: f.tools, run: flat, levels: VOICE }), /too many invalid/, 'English has no second hearing here: it is refused as before');
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('the model starts the fast way when the laptop has room for it, else the small way; one that ran out of memory goes on the small way, any other failure ends it', async () => {
  const full = Object.assign(new Error('python.exe exited with code 1 (out of memory)'), { outOfMemory: true });
  const tried = async (free, ...ends) => {
    const steps = [];
    const run = async (_bin, _args, { input, timeoutMs }) => {
      assert.equal(timeoutMs, 9);
      steps.push(JSON.parse(input));
      const end = ends.shift();
      if (end) throw end;
      return { stdout: 'ok' };
    };
    const room = async (mb) => { assert.ok(mb < 5000); steps.push('room'); return false; };
    const out = await runWithRoom('py', [], { input: '{"language":"hi"}', timeoutMs: 9 }, { run, room, freeMb: async () => free }).catch((err) => err);
    return [out, steps];
  };
  const [fast, small] = [{ language: 'hi' }, { language: 'hi', small: true }];
  assert.deepEqual(await tried(9000), [{ stdout: 'ok' }, [fast]]);
  assert.deepEqual(await tried(6000), [{ stdout: 'ok' }, ['room', small]]);
  assert.deepEqual(await tried(9000, full), [{ stdout: 'ok' }, [fast, 'room', small]]);
  assert.deepEqual(await tried(9000, full, full), [full, [fast, 'room', small]], 'never a third time');
  const other = new Error('broken file');
  assert.deepEqual(await tried(9000, other), [other, [fast]]);
  assert.equal(whyFailed(full), 'memory');
  assert.match(WHY.memory, /memory/);
});

test('the worker says when it ran out of memory, and nothing more about any other failure', (t) => {
  const python = process.env.ASM_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  if (spawnSync(python, ['--version'], { windowsHide: true }).status !== 0) return t.skip('Python is not installed');
  const f = installed();
  try {
    const said = (error) => {
      const code = `
import sys, types, io, runpy
def Recognizer(*a, **k): raise ${error}
sys.modules['faster_whisper'] = types.SimpleNamespace(WhisperModel=Recognizer)
sys.stdin = io.StringIO(sys.argv[2])
runpy.run_path(sys.argv[1], run_name='__main__')
`;
      const r = spawnSync(python, ['-I', '-X', 'utf8', '-c', code, fileURLToPath(new URL('../src/media/faster-whisper-worker.py', import.meta.url)), JSON.stringify({ modelDir: f.dir, audioFile: f.audio })], { encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 1);
      return r.stderr;
    };
    for (const error of ['MemoryError()', "RuntimeError('mkl_malloc: failed to allocate memory')", "RuntimeError('bad allocation')"]) assert.ok(isOutOfMemory(said(error)), error);
    const other = said("RuntimeError('C:/secret/path is broken')");
    assert.ok(!isOutOfMemory(other) && !other.includes('secret'), other);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('empty, backwards, non-finite and out-of-duration speech output is rejected', () => {
  assert.equal(checkedWhisperResult(result).words.length, 4, 'positive control');
  // These must still throw: no words at all, truly zero-length (end < start), non-finite times,
  // end beyond the audio duration, and > 20 % dropped (100 % in each single-word case here).
  for (const bad of [
    { ...result, words: [] },
    { ...result, words: [{ text: 'a', start: 2, end: 1 }] },        // zero-length (end < start)
    { ...result, words: [{ text: 'a', start: NaN, end: 1 }] },      // non-finite start
    { ...result, words: [{ text: 'a', start: 0, end: 20 }] },       // end > seconds + 0.1
  ]) assert.throws(() => checkedWhisperResult(bad), /Offline Whisper/);
  // start < 0 is CLAMPED to 0 (rounding artefact), not rejected.
  const negStart = checkedWhisperResult({ ...result, words: [{ text: 'a', start: -0.05, end: 0.5 }] });
  assert.equal(negStart.words[0].start, 0, 'negative start clamped to 0');
  // An overlapping start is CLAMPED to the previous end, not rejected.
  const overlap = checkedWhisperResult({ ...result, words: [{ text: 'a', start: 0, end: 1 }, { text: 'b', start: 0.8, end: 2 }] });
  assert.equal(overlap.words.length, 2, 'overlapping word is kept after clamping');
  assert.equal(overlap.words[1].start, 1, 'overlapping start clamped to previous end');
});

test('recording timing routes selected offline engine and keeps failure visible for manual review', async () => {
  const previous = process.env.ASM_DISABLE_WHISPER;
  delete process.env.ASM_DISABLE_WHISPER;
  try {
    const settings = { production: { timing: { method: 'faster-whisper', whisperModel: 'irrelevant/model' } } };
    const r = await hearRecording({ wav: 'recording.wav', language: 'hinglish', settings, transcribe: async (_wav, opts) => {
      assert.equal(opts.engine, 'faster-whisper'); assert.equal(opts.language, 'hindi');
      return checkedWhisperResult(result);
    }, deepgram: () => { throw new Error('no cloud'); } });
    assert.equal(r.heard.clock, 'file');
    const fail = await hearRecording({ wav: 'recording.wav', language: 'hinglish', settings, transcribe: async () => { throw new Error('missing environment'); } });
    assert.equal(fail.heard, null);
    assert.equal(fail.error.message, 'missing environment', 'the caller can say why');
    assert.match(fail.note, /unavailable/);
  } finally { if (previous === undefined) delete process.env.ASM_DISABLE_WHISPER; else process.env.ASM_DISABLE_WHISPER = previous; }
});

test('Python worker protocol runs with a fake recognizer: Hindi UTF-8, offline flags, CPU settings and file clock', (t) => {
  const python = process.env.ASM_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  if (spawnSync(python, ['--version'], { windowsHide: true }).status !== 0) return t.skip('Python is not installed');
  const f = installed();
  try {
    const code = `
import sys, os, json, types, io, runpy
request = json.loads(sys.argv[2])
class Recognizer:
    def __init__(self, model_dir, **kw):
        assert model_dir == request['modelDir']
        assert kw == dict(device='cpu', compute_type='int8', cpu_threads=2, num_workers=1, local_files_only=True)
        assert os.environ['HF_HUB_OFFLINE'] == '1'
        assert os.environ['TRANSFORMERS_OFFLINE'] == '1'
    def transcribe(self, audio, **kw):
        assert audio == request['audioFile']
        assert kw['language'] == 'hi' and kw['task'] == 'transcribe'
        assert kw['word_timestamps'] is True and kw['vad_filter'] is False
        w = types.SimpleNamespace(word='\\u0928\\u092e\\u0938\\u094d\\u0924\\u0947', start=0.12, end=0.8)
        return [types.SimpleNamespace(text=w.word, words=[w])], types.SimpleNamespace(duration=1.0)
sys.modules['faster_whisper'] = types.SimpleNamespace(WhisperModel=Recognizer)
sys.stdin = io.StringIO(json.dumps(request))
runpy.run_path(sys.argv[1], run_name='__main__')
`;
    const run = spawnSync(python, ['-I', '-X', 'utf8', '-c', code, fileURLToPath(new URL('../src/media/faster-whisper-worker.py', import.meta.url)), JSON.stringify({ modelDir: f.dir, audioFile: f.audio, language: 'hi' })], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(run.status, 0, run.stderr);
    const output = checkedWhisperResult(JSON.parse(run.stdout));
    assert.equal(output.words[0].text, 'नमस्ते');
    assert.equal(output.words[0].start, 0.12);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
