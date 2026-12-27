import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { checkedWhisperResult, fasterWhisperFiles, fasterWhisperStatus, transcribeFasterWhisper } from '../src/media/asr-faster-whisper.js';
import { hearRecording } from '../src/media/timing.js';

function installed() {
  const dir = fs.mkdtempSync(path.join(paths.data, 'offline-asr-'));
  for (const name of ['python.exe', 'model.bin', 'config.json', 'tokenizer.json', 'vocabulary.json', 'audio.wav']) fs.writeFileSync(path.join(dir, name), 'fixture');
  return { dir, tools: { python: path.join(dir, 'python.exe'), modelDir: dir }, audio: path.join(dir, 'audio.wav') };
}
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
      assert.deepEqual(JSON.parse(options.input), { audioFile: f.audio, modelDir: f.dir, language: 'hi', threads: 2 });
      assert.equal(options.timeoutMs, 12000);
      return { stdout: JSON.stringify(result) };
    };
    const out = await transcribeFasterWhisper(f.audio, { language: 'hindi', tools: f.tools, run, timeoutMs: 12000 });
    assert.equal(out.clock, 'file');
    assert.equal(out.words[0].start, 0.12, 'no automatic shift, speed-up or silence removal');
    assert.equal(out.words.at(-1).end, 2.3);
    assert.equal(out.words[0].text, 'Aapka');
    assert.equal(out.engine, 'faster-whisper-cpu-int8');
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

test('a long take has the time its length needs: three times its sound, never under the given limit', async () => {
  const f = installed();
  try {
    const limits = [];
    const run = async (_bin, _args, options) => { limits.push(options.timeoutMs); return { stdout: JSON.stringify(result) }; };
    for (const seconds of [60, 1200]) await transcribeFasterWhisper(f.audio, { tools: f.tools, run, probeAudio: async () => ({ format: { duration: seconds } }) });
    assert.deepEqual(limits, [15 * 60_000, 60 * 60_000]);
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
