"""Offline-only CPU word timestamps. One process per job; memory freed on exit.

No pip, URLs, hub model names or VAD model download. Paths come from the local
configuration, never dashboard request parameters. No transcription on stderr.
"""
import os
import sys
import json
import importlib.util

os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['TRANSFORMERS_OFFLINE'] = '1'
os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
os.environ['OMP_NUM_THREADS'] = '2'


def main():
    request = json.load(sys.stdin)
    if request.get('check'):
        print(json.dumps({'ready': importlib.util.find_spec('faster_whisper') is not None}))
        return
    from faster_whisper import WhisperModel

    model_dir = request['modelDir']
    audio_file = request['audioFile']
    if not os.path.isabs(model_dir) or not os.path.isdir(model_dir) or not os.path.isabs(audio_file) or not os.path.isfile(audio_file):
        raise ValueError('local files required')
    model = WhisperModel(model_dir, device='cpu', compute_type='int8',
                         cpu_threads=2, num_workers=1, local_files_only=True)
    # VAD disabled: no extra model is fetched and word times remain on the input clock.
    segments, info = model.transcribe(audio_file, language=request.get('language'),
                                      task='transcribe', word_timestamps=True,
                                      beam_size=3, vad_filter=False,
                                      condition_on_previous_text=False)
    words = []
    text = []
    for segment in segments:
        text.append(segment.text.strip())
        for word in segment.words or []:
            if word.word.strip():
                words.append({'text': word.word.strip(), 'start': word.start, 'end': word.end})
    print(json.dumps({'text': ' '.join(text), 'words': words, 'seconds': info.duration}, ensure_ascii=False))


try:
    main()
except Exception:
    # The app provides the setup instructions; never log media text or private file paths.
    print('Offline speech recognition failed; check the local environment and model files.', file=sys.stderr)
    sys.exit(1)
