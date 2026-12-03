# APP COPY — do not edit directly.
# Source: tools/voice/voxcpm2_kernel.py
# Source sha256: a44ded4811694962efe89e606b38ffad3de8d641cf318d28e278cb473adcb4b1
# Pinned model revision: openbmb/VoxCPM2 @ 32279effe8c19989596f05d353d1447f51d9e915
# VoxCPM2 (openbmb, Apache-2.0) blind-test takes of his voice on a Kaggle GPU. On his laptop CPU the model crashed
# inside PyTorch (c10.dll access violation, bfloat16), so it runs here instead.
# "Ultimate cloning": his reference clip + its exact transcript (the same IndicF5 reference, all Devanagari), the same
# clip as reference_wav_path too, as the model card recommends for the closest voice. Speed is never changed.
# Inputs (/kaggle/input/**): ref.wav, ref_text.txt, lines.json [{id, text}]. Env: SEEDS (default 7,21,42,3),
# ASR (default 1): after all takes, Whisper large-v3 (Hindi) hears every take back, scored against the line like
# the IndicF5 takes kernel, so takes are picked by heard text (reel workflow) and not by length alone.
# WORDS (default 1, 17 Nov 2026): each take in asr.json also gets words [{text, start, end}] (Whisper word timestamps),
# which replace ElevenLabs Scribe; the picker maps them onto vo.wav (words_whisper.json).
# Outputs (/kaggle/working/out, flat): v_<line>_s<seed>.wav (48 kHz), asr.json, report.json, run.log.
import difflib
import glob
import json
import os
import re
import subprocess
import sys
import time
import traceback
import unicodedata

OUT = '/kaggle/working/out'
MODEL_REPO = 'openbmb/VoxCPM2'
MODEL_REV = '32279effe8c19989596f05d353d1447f51d9e915'   # the snapshot VoiceStudio downloaded on 30 Oct
VOXCPM_VERSION = '2.0.3'
WHISPER_REV = '06f233fe06e710322aca913c1bc4249a0d71fce1'  # openai/whisper-large-v3, last changed 12 Aug 2024 (pinned 3 Dec 2026)
SEEDS = [int(s) for s in os.environ.get('SEEDS', '7,21,42,3').split(',') if s.strip()]
os.makedirs(OUT, exist_ok=True)
LOG = open(os.path.join(OUT, 'run.log'), 'a', encoding='utf-8')


def log(msg):
    line = f'{time.strftime("%H:%M:%S")} {msg}'
    print(line, flush=True)
    LOG.write(line + '\n')
    LOG.flush()


def norm(text):
    """Compare spoken words, not spelling (same as the IndicF5 takes kernel): no punctuation or spaces,
    nukta off, chandrabindu folded into anusvara."""
    text = unicodedata.normalize('NFD', text)
    text = text.replace('à¤¼', '').replace('à¤', 'à¤‚')
    text = unicodedata.normalize('NFC', text)
    return re.sub(r'[\s\.,!?à¥¤à¥¥\-"\'():;]', '', text)


def hear_takes(lines, report):
    """Whisper large-v3 (Hindi) transcribes every saved take; asr.json = {line: {text, best_seed, takes[]}}."""
    import torch
    from transformers import pipeline
    asr = pipeline('automatic-speech-recognition', model='openai/whisper-large-v3', revision=WHISPER_REV,
                   torch_dtype=torch.float16, device=0)
    heard = {}
    for line in lines:
        target = norm(line['text'])
        takes = []
        for t in report['takes']:
            if t['line'] != line['id'] or not t.get('ok'):
                continue
            wav = os.path.join(OUT, t['file'])
            kwargs = {'language': 'hindi', 'task': 'transcribe'}
            words = None
            if os.environ.get('WORDS', '1') == '1':
                # word times replace ElevenLabs Scribe (credits ended 16 Nov 2026); a failure falls back to text only
                try:
                    out = asr(wav, generate_kwargs=kwargs, return_timestamps='word')
                    text = out['text'].strip()
                    words = [{'text': c['text'].strip(), 'start': round(float(c['timestamp'][0]), 3),
                              'end': round(float(c['timestamp'][1] if c['timestamp'][1] is not None else c['timestamp'][0]), 3)}
                             for c in out.get('chunks', []) if c.get('text', '').strip()]
                except Exception as e:
                    log(f'{t["file"]}: word times failed ({type(e).__name__}: {e}); text only')
                    words = None
            if words is None:
                text = asr(wav, generate_kwargs=kwargs)['text'].strip()
            take = {'seed': t['seed'], 'dur': t['secs'], 'heard': text,
                    'score': round(difflib.SequenceMatcher(None, norm(text), target).ratio(), 3)}
            if words is not None:
                take['words'] = words
            takes.append(take)
        best = max(takes, key=lambda x: x['score'])['seed'] if takes else None
        heard[line['id']] = {'text': line['text'], 'best_seed': best, 'takes': takes}
        log(f'{line["id"]}: best seed {best}')
    json.dump(heard, open(os.path.join(OUT, 'asr.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


def find_input(name):
    hits = glob.glob(f'/kaggle/input/**/{name}', recursive=True)
    if not hits:
        raise FileNotFoundError(f'{name} not found under /kaggle/input')
    return hits[0]


def main():
    report = {'model': MODEL_REPO, 'revision': MODEL_REV, 'voxcpm': VOXCPM_VERSION, 'seeds': SEEDS, 'takes': []}
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', f'voxcpm=={VOXCPM_VERSION}'], check=True)
    import numpy as np
    import soundfile as sf
    import torch
    from huggingface_hub import snapshot_download
    from voxcpm import VoxCPM

    report['gpu'] = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
    if not report['gpu']:
        raise RuntimeError('no GPU: this run needs a Kaggle GPU (T4)')
    local = snapshot_download(MODEL_REPO, revision=MODEL_REV, local_dir='/kaggle/temp/voxcpm2')
    # T4 (sm75) has no native bfloat16: fall back to float32 (fits: 2B params ~9 GB of 15 GB) rather than float16,
    # whose narrow range can overflow in the diffusion loop.
    cfg_path = os.path.join(local, 'config.json')
    cfg = json.load(open(cfg_path, encoding='utf-8'))
    dtype = 'bfloat16' if torch.cuda.is_bf16_supported() else 'float32'
    cfg['dtype'] = dtype
    json.dump(cfg, open(cfg_path, 'w', encoding='utf-8'), indent=2)
    report['dtype'] = dtype
    log(f'gpu {report["gpu"]}, dtype {dtype}')

    ref_wav = find_input('ref.wav')
    ref_text = open(find_input('ref_text.txt'), encoding='utf-8').read().strip()
    lines = json.load(open(find_input('lines.json'), encoding='utf-8'))
    t0 = time.time()
    model = VoxCPM.from_pretrained(local, load_denoiser=False, optimize=False, device='cuda')
    sr = model.tts_model.sample_rate
    report['load_s'] = round(time.time() - t0, 1)
    report['sample_rate'] = sr
    log(f'model loaded in {report["load_s"]} s, sample rate {sr}')

    for line in lines:
        for seed in SEEDS:
            name = f'v_{line["id"]}_s{seed}.wav'
            take = {'line': line['id'], 'seed': seed, 'file': name}
            try:
                torch.manual_seed(seed)
                np.random.seed(seed)
                t1 = time.time()
                wav = model.generate(text=line['text'], prompt_wav_path=ref_wav, prompt_text=ref_text,
                                     reference_wav_path=ref_wav, cfg_value=2.0, inference_timesteps=10)
                sf.write(os.path.join(OUT, name), wav, sr)
                take.update(ok=True, secs=round(len(wav) / sr, 2), gen_s=round(time.time() - t1, 1))
            except Exception as e:  # one bad take must not lose the others
                take.update(ok=False, error=f'{type(e).__name__}: {e}')
                log(traceback.format_exc())
            report['takes'].append(take)
            log(json.dumps(take, ensure_ascii=False))
            json.dump(report, open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    ok = sum(1 for t in report['takes'] if t.get('ok'))
    log(f'done: {ok}/{len(report["takes"])} takes')
    if os.environ.get('ASR', '1') == '1' and ok:
        del model
        torch.cuda.empty_cache()
        try:  # a failed hearing pass must not lose the takes
            t2 = time.time()
            hear_takes(lines, report)
            report['asr_s'] = round(time.time() - t2, 1)
        except Exception as e:
            report['asr_error'] = f'{type(e).__name__}: {e}'
            log(traceback.format_exc())
        json.dump(report, open(os.path.join(OUT, 'report.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        log(traceback.format_exc())
        raise
