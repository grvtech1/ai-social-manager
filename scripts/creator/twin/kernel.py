# AI twin v2 on a Kaggle T4 x2, from the creator's newest footage only (6 Oct 2026):
#   face  = take 2 (grey wall, daylight) then take 1 of the same session, never the old quiz clip;
#   voice = 10 s of his 3:31 PM voice note, never the old 12 s WhatsApp sample.
# 1. Voice: Chatterbox Multilingual, Hindi pack (MIT, PerTh watermark), best of 4 per sentence.
# 2. Lips: LatentSync 1.6 at 512 px (Apache-2.0), one scene per job, the two GPUs in parallel;
#    only the mouth and jaw are replaced (lipsync_driver.py). Each scene uses the next stretch of the
#    real footage, so head movement and expressions run on continuously across scenes.
# Inputs (private dataset): ref.wav, base.mp4 (25 fps), speech.json, plan.json, voice.py,
# lipsync_driver.py, voice-note.wav and, on a second run, narration.wav + markers.json + sentences.json.
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
import urllib.request

OUT = '/kaggle/working/out'
os.makedirs(OUT, exist_ok=True)
T0 = time.time()
report = {'steps': {}, 'errors': {}}


def mark(k):
    report['steps'][k] = round(time.time() - T0, 1)
    print('==', k, report['steps'][k], flush=True)
    json.dump(report, open(f'{OUT}/report.json', 'w'), indent=1, ensure_ascii=False)


def sh(cmd, **kw):
    print('$', ' '.join(str(c) for c in cmd)[:400], flush=True)
    return subprocess.run([str(c) for c in cmd], check=True, **kw)


def find(name, required=True):
    hits = glob.glob(f'/kaggle/input/**/{name}', recursive=True)
    if not hits and required:
        raise SystemExit(f'{name} not found')
    return sorted(hits)[0] if hits else None


# ref.wav is needed only to make narration; a lip-sync-only run (e.g. the original-audio control) brings narration.wav.
REF, BASE, SPEECH, PLAN = find('ref.wav', required=False), find('base.mp4'), find('speech.json'), json.load(open(find('plan.json')))
VOICE3, DRIVER = find('voice.py'), find('lipsync_driver.py')
NOTE = find('voice-note.wav', required=False)  # his whole newest voice note; the liveliest 10 s become the reference
for name in ['narration.wav', 'markers.json', 'sentences.json']:
    given = find(name, required=False)
    if given:
        shutil.copy(given, f'{OUT}/{name}')

FB = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/'
sums = urllib.request.urlopen(FB + 'checksums.sha256', timeout=120).read().decode()
for base in ['ffmpeg-n9.0-latest-linux64-gpl-9.0', 'ffmpeg-n8.1-latest-linux64-gpl-8.1']:
    m = re.search(r'^([0-9a-f]{64})\s+\*?' + re.escape(base + '.tar.xz') + r'$', sums, re.M)
    if m:
        tar = f'/tmp/{base}.tar.xz'
        urllib.request.urlretrieve(FB + base + '.tar.xz', tar)
        assert hashlib.sha256(open(tar, 'rb').read()).hexdigest() == m.group(1), 'FFmpeg checksum'
        sh(['tar', '-xJf', tar, '-C', '/tmp'])
        FFDIR = f'/tmp/{base}/bin'
        break
ENV = dict(os.environ, PATH=FFDIR + os.pathsep + os.environ['PATH'], HF_HOME='/tmp/hf', PYTORCH_CUDA_ALLOC_CONF='expandable_segments:True')
sh([sys.executable, '-m', 'pip', 'install', '-q', 'uv'])
UV = shutil.which('uv') or os.path.expanduser('~/.local/bin/uv')
report['gpus'] = subprocess.run(['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader'], capture_output=True, text=True).stdout.strip()
mark('setup')


def venv(name, py):
    path = f'/tmp/{name}'
    sh([UV, 'venv', '--seed', '--python', py, path], env=ENV)
    sh([UV, 'pip', 'install', '--python', f'{path}/bin/python', 'setuptools<70'], env=ENV)
    return f'{path}/bin/python'


def attempt(name, fn):
    try:
        fn()
        return True
    except Exception as e:
        report['errors'][name] = f'{type(e).__name__}: {e}'[:1500]
        traceback.print_exc()
        return False
    finally:
        mark(name)


def voice():
    if os.path.exists(f'{OUT}/narration.wav'):
        print('narration given; voice step skipped', flush=True)
        return
    if not REF and not NOTE:
        raise RuntimeError('no ref.wav or voice-note.wav to clone the voice from, and no narration.wav given')
    py = venv('cb', '3.11')
    clone('https://huggingface.co/spaces/ResembleAI/Chatterbox-Multilingual-TTS-hi', '/tmp/cb-space', PINS.get('chatterbox_space_commit'))
    reqs = [l for l in open('/tmp/cb-space/requirements.txt').read().splitlines() if l.strip() and not l.startswith(('gradio', 'spaces'))]
    open('/tmp/cb-req.txt', 'w').write('\n'.join(reqs) + '\nsoundfile\n')
    sh([UV, 'pip', 'install', '--python', py, '-r', '/tmp/cb-req.txt'], env=ENV)
    sh([py, VOICE3, SPEECH, REF, OUT] + ([NOTE] if NOTE else []), cwd='/tmp/cb-space', env=ENV)
    report['voice'] = json.load(open(f'{OUT}/markers.json'))


LS = '/tmp/LatentSync'
# Optional exact versions (plan.json "pins"); without them the newest upstream is used and recorded.
PINS = PLAN.get('pins', {})


def clone(url, dest, commit=None):
    sh(['git', 'clone'] + ([] if commit else ['--depth', '1']) + [url, dest], env=ENV)
    if commit:
        sh(['git', '-C', dest, 'checkout', '--detach', commit], env=ENV)


def ls_setup():
    py = venv('ls', '3.10')
    clone('https://github.com/bytedance/LatentSync', LS, PINS.get('latentsync_commit'))
    sh([UV, 'pip', 'install', '--python', py, 'torch==2.5.1', 'torchvision==0.20.1', '--index-url', 'https://download.pytorch.org/whl/cu121'], env=ENV)
    reqs = [l for l in open(f'{LS}/requirements.txt').read().splitlines() if l.strip() and not l.startswith(('gradio', 'torch', 'torchvision', '--', 'insightface'))]
    open('/tmp/ls-req.txt', 'w').write('\n'.join(reqs) + '\ncython\n')
    sh([UV, 'pip', 'install', '--python', py, '-r', '/tmp/ls-req.txt'], env=ENV)
    # insightface builds a Cython extension against the environment's own numpy.
    sh([UV, 'pip', 'install', '--python', py, '--no-build-isolation', 'insightface==0.7.3'], env=ENV)
    libs = sorted(glob.glob('/tmp/ls/lib/python3.10/site-packages/nvidia/*/lib'))
    ENV['LD_LIBRARY_PATH'] = os.pathsep.join(libs + [os.environ.get('LD_LIBRARY_PATH', '')])
    fetch = r'''
from huggingface_hub import hf_hub_download as d
for f in ['latentsync_unet.pt', 'whisper/tiny.pt']: d('ByteDance/LatentSync-1.6', f, local_dir='checkpoints', revision=REV or None)
from diffusers import AutoencoderKL
AutoencoderKL.from_pretrained('stabilityai/sd-vae-ft-mse', revision=VAE or None)
from insightface.app import FaceAnalysis
FaceAnalysis(allowed_modules=['detection', 'landmark_2d_106'], root='checkpoints/auxiliary', providers=['CPUExecutionProvider'])
print('models ready')
'''
    fetch = f"REV, VAE = {PINS.get('latentsync_weights_revision', '')!r}, {PINS.get('vae_revision', '')!r}\n" + fetch
    ENV['ASM_VAE_REVISION'] = PINS.get('vae_revision', '')
    open('/tmp/ls_fetch.py', 'w').write(fetch)
    sh([py, '/tmp/ls_fetch.py'], cwd=LS, env=ENV)
    for g in ['w0', 'w1']:
        os.makedirs(f'/tmp/{g}', exist_ok=True)
        for link in ['configs', 'checkpoints', 'latentsync']:
            if not os.path.exists(f'/tmp/{g}/{link}'):
                os.symlink(f'{LS}/{link}', f'/tmp/{g}/{link}')


FPS, SPF = 25, 640  # 16 kHz audio: 640 samples per video frame


def lipsync():
    if not os.path.exists(f'{OUT}/narration.wav'):
        raise RuntimeError('no narration to lip-sync')
    import wave
    sh(['ffmpeg', '-v', 'error', '-y', '-i', f'{OUT}/narration.wav', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '/tmp/n16.wav'], env=ENV)
    with wave.open('/tmp/n16.wav') as w:
        pcm, total = w.readframes(w.getnframes()), w.getnframes()
    starts = json.load(open(f'{OUT}/markers.json'))['sceneStarts']
    # Rounded, not floored: a resampled 9.000 s narration is a few samples short of 225 frames.
    frames_total = round(total / SPF)
    edges = [round(s * FPS) for s in starts] + [frames_total]
    # Scene i covers frames edges[i]..edges[i+1] of the narration. Its face is the next stretch of
    # the footage. base.mp4 may join several clean source stretches: switchAt (seconds, one number
    # or a list) marks where each joined stretch starts. A scene never runs across such a join: it
    # moves on to the next stretch instead, so every cut in the face lands on a scene cut.
    sw = PLAN['switchAt'] if isinstance(PLAN['switchAt'], list) else [PLAN['switchAt']]
    switches = sorted(round(s * FPS) for s in sw)
    probe_cmd = ['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', BASE]
    base_frames = round(float(subprocess.run(probe_cmd, capture_output=True, text=True, env=ENV).stdout.strip() or 0) * FPS)
    def place(units):
        """units: [(scene, from, frames)] in narration order; each starts at the cursor, or at the
        next joined stretch when it would run across a join. Returns pieces with baseFrom."""
        cursor, out = 0, []
        for scene, frm, n in units:
            nxt = min((s for s in switches if s > cursor), default=None)
            while nxt is not None and cursor + n > nxt:
                cursor = nxt
                nxt = min((s for s in switches if s > cursor), default=None)
            out.append({'scene': scene, 'from': frm, 'frames': n, 'baseFrom': cursor})
            cursor += n
        return out

    plan = place([(i, edges[i], edges[i + 1] - edges[i]) for i in range(len(starts))])
    overflow = lambda pl: bool(base_frames and pl and pl[-1]['baseFrom'] + pl[-1]['frames'] > base_frames)
    if overflow(plan):
        # A scene that does not fit the rest of a stretch made the plan jump and waste footage. Plan
        # again with such scenes split at sentence starts: consecutive sentences of one scene stay
        # one piece while they fit the current stretch; the face may then jump on a sentence start.
        sents = json.load(open(f'{OUT}/sentences.json'))
        cuts = {i: sorted({round(x['start'] * FPS) for x in sents if x.get('scene') == i and edges[i] < round(x['start'] * FPS) < edges[i + 1]}) for i in range(len(starts))}
        units, cursor = [], 0
        for i in range(len(starts)):
            bounds = [edges[i]] + cuts[i] + [edges[i + 1]]
            k = 0
            while k < len(bounds) - 1:
                nxt = min((s for s in switches if s > cursor), default=None)
                room = (nxt - cursor) if nxt is not None else None
                # The longest run of whole sentences from bounds[k] that fits the room left here.
                j = len(bounds) - 1
                while room is not None and j > k + 1 and bounds[j] - bounds[k] > room:
                    j -= 1
                if room is not None and bounds[j] - bounds[k] > room:
                    # The shrink loop above stops at j == k + 1 at the latest, so this is the single
                    # next sentence that does not fit the room left: move to the next stretch.
                    cursor = nxt
                    continue
                units.append((i, bounds[k], bounds[j] - bounds[k]))
                cursor += bounds[j] - bounds[k]
                k = j
        plan = place(units)
        report['planSplit'] = 'scenes split at sentence starts to fit the footage'
    for p in plan:
        same = [q for q in plan if q['scene'] == p['scene']]
        p['name'] = f"s{p['scene']}" if len(same) == 1 else f"s{p['scene']}p{same.index(p)}"
    report['plan'] = plan
    if overflow(plan):
        raise RuntimeError(f'base.mp4 has {base_frames} frames; the plan needs {plan[-1]["baseFrom"] + plan[-1]["frames"]}: add footage or shorten the script')
    wanted = [p for p in plan if PLAN.get('scenes') == 'all' or p['scene'] in PLAN['scenes']]
    # The narration below is one continuous cut from the first chosen scene to the last, so the
    # chosen scenes must be one unbroken run (the runner refuses others before upload too).
    ids = sorted({p['scene'] for p in wanted})
    if not ids or ids != list(range(ids[0], ids[0] + len(ids))):
        raise RuntimeError(f'scenes {ids} are not one unbroken run; the narration would not match the faces')
    jobs = []
    for p in wanted:
        name = p['name']
        with wave.open(f'/tmp/{name}.wav', 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(pcm[p['from'] * SPF * 2:(p['from'] + p['frames']) * SPF * 2])
        sh(['ffmpeg', '-v', 'error', '-y', '-ss', f"{p['baseFrom'] / FPS:.3f}", '-i', BASE, '-frames:v', p['frames'] + 12, '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '10', '-pix_fmt', 'yuv420p', '-r', FPS, f'/tmp/{name}.mp4'], env=ENV)
        jobs.append({'name': name, 'video': f'/tmp/{name}.mp4', 'audio': f'/tmp/{name}.wav', 'frames': p['frames'], 'steps': PLAN.get('steps', 20), 'guidance': PLAN.get('guidance', 1.5), 'stages': bool(PLAN.get('stages')), 'deepcache': PLAN.get('deepcache', True)})
    # Longest first, each to the less loaded GPU.
    queues, load = [[], []], [0, 0]
    for j in sorted(jobs, key=lambda j: -j['frames']):
        g = load.index(min(load))
        queues[g].append(j)
        load[g] += j['frames']
    os.makedirs('/tmp/lsout', exist_ok=True)
    procs = []
    for g, q in enumerate(queues):
        if not q:
            continue
        json.dump(q, open(f'/tmp/jobs{g}.json', 'w'))
        env = dict(ENV, CUDA_VISIBLE_DEVICES=str(g))
        log = open(f'{OUT}/ls-gpu{g}.log', 'w')
        procs.append(subprocess.Popen(['/tmp/ls/bin/python', DRIVER, f'/tmp/jobs{g}.json', '/tmp/lsout', f'/tmp/ls-report{g}.json'], cwd=f'/tmp/w{g}', env=env, stdout=log, stderr=subprocess.STDOUT))
    for p in procs:
        p.wait()
    report['lipsync'] = sum((json.load(open(f'/tmp/ls-report{g}.json')) for g in range(2) if os.path.exists(f'/tmp/ls-report{g}.json')), [])
    # Stage evidence (plan "stages": true): raw model face, aligned real face, paste without match_detail.
    for f in glob.glob('/tmp/lsout/*-stage-*.mp4'):
        shutil.copy(f, OUT)
    # Each scene trimmed to its exact frame count (the model adds a frame or two), then joined.
    parts = []
    for p in wanted:
        src = f"/tmp/lsout/{p['name']}.mp4"
        if not os.path.exists(src):
            raise RuntimeError(f"scene {p['scene']} ({p['name']}) was not lip-synced")
        dst = f"/tmp/part-{p['name']}.mp4"
        sh(['ffmpeg', '-v', 'error', '-y', '-i', src, '-frames:v', p['frames'], '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-pix_fmt', 'yuv420p', '-r', FPS, dst], env=ENV)
        parts.append(dst)
    open('/tmp/parts.txt', 'w').write(''.join(f"file '{x}'\n" for x in parts))
    first, last = wanted[0], wanted[-1]
    a, b = first['from'] / FPS, (last['from'] + last['frames']) / FPS
    sh(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', '/tmp/parts.txt', '-ss', f'{a:.3f}', '-t', f'{b - a:.3f}', '-i', f'{OUT}/narration.wav',
        '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', f'{OUT}/twin.mp4'], env=ENV)
    report['twin'] = {'scenes': sorted({p['scene'] for p in wanted}), 'from': a, 'to': b}


def provenance():
    """What this run actually used: code commits and the Hugging Face snapshots in the cache."""
    out = {'pins': PLAN.get('pins', {})}
    for name, repo in [('latentsync_code', LS), ('chatterbox_space', '/tmp/cb-space')]:
        if os.path.isdir(f'{repo}/.git'):
            out[name] = subprocess.run(['git', '-C', repo, 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()
    snaps = sorted(s.replace(os.sep, '/') for s in glob.glob('/tmp/hf/hub/models--*/snapshots/*') + glob.glob(os.path.expanduser('~/.cache/huggingface/hub/models--*/snapshots/*')))
    out['hf_snapshots'] = [{'repo': s.split('models--')[1].split('/')[0].replace('--', '/'), 'revision': os.path.basename(s)} for s in snaps]
    aux = sorted(glob.glob(f'{LS}/checkpoints/auxiliary/**/*.onnx', recursive=True))
    out['insightface_files'] = [{'file': os.path.relpath(f, LS), 'sha256': hashlib.sha256(open(f, 'rb').read()).hexdigest()} for f in aux]
    out['insightface_weights_license'] = 'unverified: InsightFace states its pretrained models are for non-commercial research'
    return out


attempt('voice', voice)
if attempt('ls_setup', ls_setup):
    attempt('lipsync', lipsync)
try:
    report['provenance'] = provenance()
except Exception as e:  # recording what ran must never hide the run's own result
    report['provenance'] = {'error': f'{type(e).__name__}: {e}'[:500]}
twin = f'{OUT}/twin.mp4'
missing = [] if os.path.exists(twin) and os.path.getsize(twin) > 0 else ['twin.mp4']
report['outcome'] = 'failed' if report['errors'] or missing else 'technical-complete'
if missing:
    report['errors'].setdefault('output', 'twin.mp4 was not produced')
mark('done')
if report['outcome'] == 'failed':
    # A non-zero exit makes Kaggle report ERROR; the outputs written so far are kept for diagnosis.
    sys.exit(1)
