"""Offline-only CPU word timestamps. One process per job; memory freed on exit.

No pip, URLs, hub model names or VAD model download. Paths come from the local
configuration, never dashboard request parameters. No transcription on stderr.
"""
import os
import sys
import json
import threading
import importlib.util

os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['TRANSFORMERS_OFFLINE'] = '1'
os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
os.environ['OMP_NUM_THREADS'] = '2'

RATE = 16000


def other_letters(vocab):
    """The pieces of the word list with a letter outside ASCII. The list writes a byte as one letter: 0xA1-0xFF as itself, 0x80-0xA0 and 0xAD as U+0122-U+0143."""
    return sorted(i for piece, i in vocab.items()
                  if any(0xA1 <= ord(c) <= 0xFF or 0x122 <= ord(c) <= 0x143 for c in piece))


def recipe(request, model):
    """What the app adds to the call for Hindi (asr-recipe.js); nothing when the request does not have it."""
    more = {}
    if request.get('hotwords'):
        more['hotwords'] = request['hotwords']
    if request.get('temperature'):
        more['temperature'] = request['temperature']
    if request.get('clips'):
        more['clip_timestamps'] = request['clips']
    if request.get('latin'):
        more['suppress_tokens'] = [-1, *other_letters(model.hf_tokenizer.get_vocab())]
    return more


def main():
    request = json.load(sys.stdin)
    if request.get('check'):
        print(json.dumps({'ready': importlib.util.find_spec('faster_whisper') is not None}))
        return
    if request.get('small'):
        os.environ['CT2_PACKED_GEMM'] = '0'  # no second copy of the model laid out for speed: 3.4 GB less memory
    from faster_whisper import WhisperModel

    model_dir = request['modelDir']
    audio_file = request['audioFile']
    if not os.path.isabs(model_dir) or not os.path.isdir(model_dir) or not os.path.isabs(audio_file) or not os.path.isfile(audio_file):
        raise ValueError('local files required')
    model = WhisperModel(model_dir, device='cpu', compute_type='int8',
                         cpu_threads=2, num_workers=1, local_files_only=True)
    more = recipe(request, model)
    words = []
    text = []

    def hear(sound, at=0.0):
        # VAD disabled: no extra model is fetched and word times remain on the input clock.
        segments, info = model.transcribe(sound, language=request.get('language'),
                                          task='transcribe', word_timestamps=True,
                                          beam_size=3, vad_filter=False,
                                          condition_on_previous_text=False, **more)
        for segment in segments:
            text.append(segment.text.strip())
            for word in segment.words or []:
                if word.word.strip():
                    sure = getattr(word, 'probability', None)
                    words.append({'text': word.word.strip(), 'start': word.start + at, 'end': word.end + at,
                                  **({} if sure is None else {'p': round(sure, 2)})})
        return info.duration

    def say(seconds, **ended):
        print(json.dumps({'text': ' '.join(text), 'words': words, 'seconds': seconds, **ended}, ensure_ascii=True), flush=True)

    parts = request.get('parts')
    if not parts:
        say(hear(audio_file))
        return
    # Only these parts, [from, to, time limit] in seconds, each heard alone.
    from faster_whisper.audio import decode_audio
    audio = decode_audio(audio_file, sampling_rate=RATE)
    seconds = len(audio) / RATE

    def give_up(n):
        # The model cannot be stopped inside a window: what was heard so far is said, and the process ends.
        say(seconds, gaveUp=n)
        os._exit(0)

    for n, (start, end, limit) in enumerate(parts):
        late = threading.Timer(limit, give_up, [n])
        late.daemon = True
        late.start()
        hear(audio[int(start * RATE):int(end * RATE)], start)
        late.cancel()
    say(seconds)


try:
    main()
except Exception as err:
    # The app provides the setup instructions; never log media text or private file paths.
    full = isinstance(err, MemoryError) or any(sign in str(err).lower() for sign in ('allocat', 'memory'))
    print('Offline speech recognition ran out of memory.' if full
          else 'Offline speech recognition failed; check the local environment and model files.', file=sys.stderr)
    sys.exit(1)
