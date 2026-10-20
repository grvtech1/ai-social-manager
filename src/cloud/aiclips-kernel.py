# AI clips on a Kaggle T4 (src/cloud/ai-clips.js). Reads the private job file (tasks.json: the shots he approved,
# the open model, sizes, frames, seeds), fetches WanGP at the tested commit (its full id, checked), makes one clip per
# task and writes <sceneId>.mp4 and results.json flat into /kaggle/working. Every command is an argument list, never a
# shell: a prompt only travels inside a JSON settings file. Whatever goes wrong ends normally with results.json
# holding a short code (src/cloud/ai-clips-rules.js NOTEBOOK_SAYS), so the app shows its own words, never this text.
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import time

W = '/kaggle/working'
INPUT = os.environ.get('ASM_KAGGLE_INPUT', '/kaggle/input')
WANGP = '/tmp/Wan2GP'
REPO = 'https://github.com/deepbeepmeep/Wan2GP.git'
SIZES = {'480x832', '720x1280', '832x480', '1280x720', '640x640', '960x960'}
T0 = time.time()


def run(args, timeout=None, cwd=None, tail=3000):
    """Run a command (an argument list), print the end of its output; returns (exit code, output)."""
    print('$', ' '.join(args[:8]), flush=True)
    try:
        p = subprocess.run(args, text=True, capture_output=True, timeout=timeout, cwd=cwd)
    except subprocess.TimeoutExpired:
        print('TIMEOUT', flush=True)
        return 124, 'timeout'
    out = (p.stdout or '') + (p.stderr or '')
    print(out[-tail:], flush=True)
    return p.returncode, out


def find_job():
    hits = sorted(glob.glob(os.path.join(INPUT, '**', 'tasks.json'), recursive=True))
    if not hits:
        return None
    try:
        with open(hits[0], encoding='utf-8') as f:
            job = json.load(f)
    except (OSError, ValueError):
        return None
    return job if isinstance(job, dict) else None


JOB = find_job() or {}
TASKS = JOB.get('tasks') if isinstance(JOB.get('tasks'), list) else []
RESULTS = {'runId': str(JOB.get('runId', ''))[:60], 'started': time.strftime('%Y-%m-%d %H:%M:%S'), 'tasks': []}


def save():
    with open(os.path.join(W, 'results.json'), 'w', encoding='utf-8') as f:
        json.dump(RESULTS, f, indent=1)


def stop(code):
    """A setup problem: every clip is reported as not made, with the code, and the run ends normally."""
    RESULTS['error'] = code
    RESULTS['tasks'] = [{'sceneId': str(t.get('sceneId', ''))[:60] if isinstance(t, dict) else '', 'ok': False, 'error': code} for t in TASKS]
    RESULTS['finished'] = time.strftime('%Y-%m-%d %H:%M:%S')
    save()
    sys.exit(0)


save()
if not JOB:
    stop('setup_job')
MODEL = str(JOB.get('model', ''))
COMMIT = str(JOB.get('wangpCommit', ''))
# WanGP's model names carry capitals (ltx2_25_22B_distilled): letters of both cases, digits, _ . -
if not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}', MODEL) or not re.fullmatch(r'[0-9a-f]{40}', COMMIT):
    stop('setup_version')
RESULTS['model'] = MODEL
try:
    MAX_MINUTES = max(30, min(600, int(JOB.get('maxMinutes', 240))))
except (TypeError, ValueError):
    MAX_MINUTES = 240
# Kaggle ends the session at maxMinutes: a clip starts only while there is time to finish it and write the results.
DEADLINE = T0 + (MAX_MINUTES - 12) * 60

# Install: WanGP at exactly the tested commit (fetched by its full id, then checked), then torch for this driver's
# CUDA and WanGP's requirements; all in /tmp, never in the output.
_, smi = run(['nvidia-smi'])
RESULTS['gpu'] = smi[:600]
m = re.search(r'CUDA Version:\s*([\d.]+)', smi)
cuda = float(m.group(1)) if m else 12.6
index = 'cu130' if cuda >= 13.0 else ('cu128' if cuda >= 12.8 else 'cu126')
t_install = time.time()
shutil.rmtree(WANGP, ignore_errors=True)
rc, _ = run(['git', 'init', '--quiet', WANGP], 120)
if rc == 0:
    rc, _ = run(['git', '-C', WANGP, 'remote', 'add', 'origin', REPO], 60)
if rc == 0:
    rc, _ = run(['git', '-C', WANGP, 'fetch', '--quiet', '--depth', '1', 'origin', COMMIT], 900)
if rc == 0:
    rc, _ = run(['git', '-C', WANGP, 'checkout', '--quiet', 'FETCH_HEAD'], 300)
_, head = run(['git', '-C', WANGP, 'rev-parse', 'HEAD'], 60)
if rc != 0 or head.strip() != COMMIT:
    stop('setup_wangp')
rc, _ = run([sys.executable, '-m', 'pip', 'install', '-q', 'torch==2.10.0', 'torchvision==0.25.0', 'torchaudio==2.10.0', '--index-url', 'https://download.pytorch.org/whl/' + index], 2400)
if rc != 0:
    stop('setup_torch')
rc, _ = run([sys.executable, '-m', 'pip', 'install', '-q', '-r', 'requirements.txt'], 2400, cwd=WANGP)
RESULTS['installSecs'] = round(time.time() - t_install)
if rc != 0:
    stop('setup_requirements')
if not os.path.isfile(os.path.join(WANGP, 'defaults', MODEL + '.json')):
    stop('setup_model')
save()

last = None
for i, t in enumerate(TASKS):
    sid = str(t.get('sceneId', '')) if isinstance(t, dict) else ''
    rec = {'sceneId': sid[:60], 'ok': False}
    RESULTS['tasks'].append(rec)
    if not re.fullmatch(r'[\w-]{1,60}', sid):
        rec['error'] = 'unsafe_id'
        save()
        continue
    try:
        res = str(t.get('resolution', ''))
        frames = int(t.get('frames', 0))
        seed = int(t.get('seed', 0))
        prompt = str(t.get('prompt', '')).strip()[:2000]
    except (TypeError, ValueError):
        res, frames, seed, prompt = '', 0, 0, ''
    if res not in SIZES or not (17 <= frames <= 257 and (frames - 1) % 8 == 0) or not prompt:
        rec['error'] = 'invalid_task'
        save()
        continue
    # The first clip also downloads the model; a later one takes about as long as the last one.
    need = last * 1.25 if last else 30 * 60
    if time.time() + need > DEADLINE:
        rec['error'] = 'time_limit'
        save()
        continue
    spec = os.path.join('/tmp', 'task_%d.json' % i)
    with open(spec, 'w', encoding='utf-8') as f:
        json.dump({'model_type': MODEL, 'prompt': prompt, 'resolution': res, 'video_length': frames, 'seed': seed}, f)
    out = os.path.join('/tmp', 'out_%d' % i)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    t1 = time.time()
    rc, log = run([sys.executable, 'wgp.py', '--process', spec, '--output-dir', out, '--profile', '4', '--attention', 'sdpa', '--fp16', '--verbose', '1'],
                  timeout=max(60, int(DEADLINE - time.time())), cwd=WANGP, tail=4000)
    rec['secs'] = round(time.time() - t1)
    vids = sorted(glob.glob(os.path.join(out, '**', '*.mp4'), recursive=True), key=os.path.getmtime)
    if rc == 0 and vids:
        shutil.copyfile(vids[-1], os.path.join(W, sid + '.mp4'))
        rec['ok'] = True
        last = rec['secs']
    else:
        rec['error'] = 'oom' if 'out of memory' in log.lower() else ('timeout' if rc == 124 else 'wangp_failed')
    shutil.rmtree(out, ignore_errors=True)
    save()

RESULTS['finished'] = time.strftime('%Y-%m-%d %H:%M:%S')
save()
print(json.dumps({'tasks': RESULTS['tasks']}, indent=1)[:3000], flush=True)
