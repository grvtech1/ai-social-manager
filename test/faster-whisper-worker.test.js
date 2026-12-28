// The Python worker of the offline model (src/media/faster-whisper-worker.py) with a stand-in for the model: what it is asked for a
// Hindi take, for English (as before), and for single parts of a file with a time limit each. The real model is never loaded.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WORKER = fileURLToPath(new URL('../src/media/faster-whisper-worker.py', import.meta.url));
const HERE = path.dirname(WORKER);
const python = process.env.ASM_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const missing = spawnSync(python, ['--version'], { windowsHide: true }).status !== 0;

// The stand-in says as its one word how it was called. A part of two seconds never ends (it sleeps far longer than its limit).
const FAKE = `
import sys, json, types, io, runpy, time
class Recognizer:
    hf_tokenizer = types.SimpleNamespace(get_vocab=lambda: {'a': 0, '\\u0120kaam': 1, '\\u00e0\\u00a4': 2, '\\u0120\\u00e0\\u00a4\\u0137': 3, '\\u010a': 4, '\\u0122': 5, '7': 6})
    def __init__(self, model_dir, **kw):
        pass
    def transcribe(self, audio, **kw):
        if len(audio) == 32000:
            time.sleep(20)
        word = types.SimpleNamespace(word=json.dumps(kw, sort_keys=True), start=0.1, end=0.4, probability=0.4251)
        return [types.SimpleNamespace(text=word.word, words=[word])], types.SimpleNamespace(duration=9.0)
sys.modules['faster_whisper'] = types.SimpleNamespace(WhisperModel=Recognizer)
sys.modules['faster_whisper.audio'] = types.SimpleNamespace(decode_audio=lambda file, sampling_rate: [0.0] * (sampling_rate * 9))
sys.stdin = io.StringIO(sys.argv[2])
runpy.run_path(sys.argv[1], run_name='__main__')
`;

function ask(request) {
  const run = spawnSync(python, ['-I', '-X', 'utf8', '-c', FAKE, WORKER, JSON.stringify({ modelDir: HERE, audioFile: WORKER, ...request })], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}
const PLAIN = { beam_size: 3, condition_on_previous_text: false, task: 'transcribe', vad_filter: false, word_timestamps: true };

test('a Hindi take: windows, hint, two tries, and no letter outside the Roman ones; the certainty of each word comes back', { skip: missing }, () => {
  const out = ask({ language: 'hi', latin: true, hotwords: 'Doston, email karo.', temperature: [0, 0.4], clips: [0, 4.5, 4.5, 9] });
  assert.deepEqual(JSON.parse(out.words[0].text), { ...PLAIN, language: 'hi', hotwords: 'Doston, email karo.', temperature: [0, 0.4], clip_timestamps: [0, 4.5, 4.5, 9], suppress_tokens: [-1, 2, 3, 5] });
  assert.deepEqual([out.words[0].start, out.words[0].end, out.words[0].p, out.seconds], [0.1, 0.4, 0.43, 9]);
});

test('without the recipe (English) the model is asked exactly as before', { skip: missing }, () => {
  assert.deepEqual(JSON.parse(ask({ language: 'en', threads: 2 }).words[0].text), { ...PLAIN, language: 'en' });
});

test('single parts of a file: each is heard alone and its words stand on the clock of the file', { skip: missing }, () => {
  const out = ask({ language: 'hi', parts: [[1, 2, 30], [7, 8.5, 30]] });
  assert.deepEqual(out.words.map((w) => [w.start, w.end]), [[1.1, 1.4], [7.1, 7.4]]);
  assert.equal('gaveUp' in out, false);
});

test('a part that does not end in its time is given up: what was heard before it is not lost, and the app is told which one', { skip: missing }, () => {
  const out = ask({ language: 'hi', parts: [[1, 2, 30], [4, 6, 0.5], [7, 8, 30]] });
  assert.deepEqual([out.words.length, out.words[0].start, out.gaveUp], [1, 1.1, 1]);
});
