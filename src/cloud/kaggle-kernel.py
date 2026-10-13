# AI social manager: cloud render on a Kaggle machine.
# Unpacks the job file attached as a private dataset, installs Node.js 24 and FFmpeg (checksums
# verified), installs the app's packages, then renders every video in the job with the app's own
# code. Results go to /kaggle/working/out (results.json plus one folder per video).
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request

WORK = os.environ.get('ASM_KAGGLE_WORKING', '/kaggle/working')
INPUT = os.environ.get('ASM_KAGGLE_INPUT', '/kaggle/input')
BASE = os.environ.get('ASM_KAGGLE_TMP', '/tmp/asm')
OUT = os.path.join(WORK, 'out')
JOB = os.path.join(BASE, 'job')
T0 = time.time()
STEPS = {}
# The AI voice clean-up package (ClearVoice 0.1.2, Apache-2.0): its wheel's sha256 on PyPI, and the requirements that
# wheel declares (PyPI metadata), installed after it because hash checking installs it without them.
CLEARVOICE_WHEEL_SHA256 = 'e92f300a6b41b5c0d2bb4a0455db100680581eb62f34a67db0ab5bfad09aa88a'
CLEARVOICE_REQUIRES = [
    'einops', 'gdown', 'huggingface-hub>=0.26.2', 'joblib', 'librosa==0.10.2.post1', 'numpy<2.0,>=1.24.3',
    'opencv-python==4.10.0.84', 'packaging', 'pydub', 'python_speech_features==0.6', 'rotary_embedding_torch==0.8.3',
    'scenedetect==0.6.6', 'scikit_learn', 'scipy>=1.10.1', 'soundfile==0.12.1', 'torch>=2.0.1', 'torchaudio>=2.0.2',
    'torchinfo', 'torchvision', 'tqdm', 'yamlargparse',
]


def step(name):
    STEPS[name] = round(time.time() - T0, 1)
    print(f'== {name} ({STEPS[name]} s)', flush=True)


def sh(cmd, **kw):
    print('$', ' '.join(cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def fetch(url, dest=None, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'ai-social-manager'})
            with urllib.request.urlopen(req, timeout=300) as r:
                if dest is None:
                    return r.read()
                with open(dest, 'wb') as f:
                    shutil.copyfileobj(r, f, 1 << 20)
                return dest
        except Exception as e:  # network hiccup: retry, then give up loudly
            if i == tries - 1:
                raise
            print(f'retry {url}: {e}', flush=True)
            time.sleep(5 * (i + 1))


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def find_job():
    for pattern in ('**/bundle.asmjob', '**/job.json'):
        hits = glob.glob(os.path.join(INPUT, pattern), recursive=True)
        if hits:
            return sorted(hits)[0]
    raise SystemExit('No job file found under ' + INPUT)


def unpack(found):
    if found.endswith('job.json'):  # Kaggle unpacked it already
        shutil.copytree(os.path.dirname(found), JOB, dirs_exist_ok=True)
        return
    os.makedirs(JOB, exist_ok=True)
    with tarfile.open(found) as t:
        if hasattr(tarfile, 'data_filter'):  # 3.12+, and back-ported to recent 3.8–3.11
            t.extractall(JOB, filter='data')
        else:
            for m in t.getmembers():
                if not m.isfile() or m.name.startswith('/') or '..' in m.name.split('/'):
                    raise SystemExit('Unsafe entry in the job file: ' + m.name)
            t.extractall(JOB)


# Pinned downloads: the exact build and its sha256, recorded in this file (not fetched from the
# same server), so a changed file is refused. Update both together.
NODE_VERSION = 'v24.21.0'  # sha256 from nodejs.org/dist/v24.21.0/SHASUMS256.txt, 4 Oct 2026
NODE_SHA256 = 'fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6'
ORT_VERSION = '1.21.0'  # must match onnxruntime-node in package-lock.json
ORT_GPU_SHA256 = 'ef37a33ba75e457aebfd0d7b342ab20424aa6126bc5f565d247f1201b66996cf'  # onnxruntime-linux-x64-gpu-1.21.0.tgz
ORT_GPU_FILES = {'libonnxruntime_providers_cuda.so', 'libonnxruntime_providers_shared.so', 'libonnxruntime_providers_tensorrt.so', f'libonnxruntime.so.{ORT_VERSION}'}


def install_node():
    name = f'node-{NODE_VERSION}-linux-x64.tar.xz'
    tarball = fetch(f'https://nodejs.org/dist/{NODE_VERSION}/{name}', os.path.join(BASE, name))
    if sha256(tarball) != NODE_SHA256:
        raise SystemExit('Node.js download failed its pinned checksum')
    sh(['tar', '-xJf', tarball, '-C', BASE])
    return os.path.join(BASE, name[:-len('.tar.xz')], 'bin')


def install_gpu_runtime(app):
    # The GPU add-on of the model runtime (what onnxruntime-node's own install script would fetch,
    # but checked against a pinned sha256). False = stay on the CPU.
    pkg = json.load(open(os.path.join(app, 'node_modules', 'onnxruntime-node', 'package.json')))
    if pkg.get('version') != ORT_VERSION:
        print(f"onnxruntime-node is {pkg.get('version')}, the pinned GPU add-on is for {ORT_VERSION}: CPU only", flush=True)
        return False
    name = f'onnxruntime-linux-x64-gpu-{ORT_VERSION}.tgz'
    tarball = fetch(f'https://github.com/microsoft/onnxruntime/releases/download/v{ORT_VERSION}/{name}', os.path.join(BASE, name))
    if sha256(tarball) != ORT_GPU_SHA256:
        print('GPU add-on failed its pinned checksum: CPU only', flush=True)
        return False
    dest = os.path.join(app, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v3', 'linux', 'x64')
    with tarfile.open(tarball) as t:
        for m in t.getmembers():
            if m.isfile() and os.path.basename(m.name) in ORT_GPU_FILES:
                with t.extractfile(m) as src, open(os.path.join(dest, os.path.basename(m.name)), 'wb') as out:
                    shutil.copyfileobj(src, out)
    # The binding loads libonnxruntime.so.1 (its soname), which npm ships as a separate copy of
    # the CPU build: it must become the GPU build too, or the CPU library is the one loaded.
    so1 = os.path.join(dest, 'libonnxruntime.so.1')
    if os.path.lexists(so1):
        os.remove(so1)
    shutil.copyfile(os.path.join(dest, f'libonnxruntime.so.{ORT_VERSION}'), so1)
    return True


# FFmpeg: release-branch static builds only (never the nightly master build). BtbN rebuilds these
# daily, so their checksum comes from the same release; this guards against a broken download.
FFMPEG_BUILDS = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/'
FFMPEG_NAMES = ['ffmpeg-n9.0-latest-linux64-gpl-9.0', 'ffmpeg-n8.1-latest-linux64-gpl-8.1', 'ffmpeg-n8.0-latest-linux64-gpl-8.0', 'ffmpeg-n7.1-latest-linux64-gpl-7.1']


def install_ffmpeg():
    sums = fetch(FFMPEG_BUILDS + 'checksums.sha256').decode()
    for base in FFMPEG_NAMES:
        name = base + '.tar.xz'
        m = re.search(r'^([0-9a-f]{64})\s+\*?' + re.escape(name) + r'$', sums, re.M)
        if not m:
            continue
        tarball = fetch(FFMPEG_BUILDS + name, os.path.join(BASE, name))
        if sha256(tarball) != m.group(1):
            raise SystemExit('FFmpeg download failed its checksum')
        sh(['tar', '-xJf', tarball, '-C', BASE])
        return os.path.join(BASE, base, 'bin')
    raise SystemExit('No FFmpeg 7+ build found at ' + FFMPEG_BUILDS)


def gpu_name():
    try:
        r = subprocess.run(['nvidia-smi', '--query-gpu=name', '--format=csv,noheader'], capture_output=True, text=True, timeout=30)
        return r.stdout.strip().splitlines()[0] if r.returncode == 0 and r.stdout.strip() else None
    except Exception:
        return None


def cuda_library_dirs():
    # The CUDA and cuDNN libraries that come with the machine's Python packages (pip "nvidia-*").
    dirs = []
    for p in sys.path:
        dirs += glob.glob(os.path.join(p, 'nvidia', '*', 'lib'))
    dirs += [d for d in ('/usr/local/cuda/lib64', '/usr/lib/x86_64-linux-gnu') if os.path.isdir(d)]
    return sorted(set(dirs))


VOICE_KINDS = {'presenter_video', 'audio_narration'}  # your own recordings (never an AI voice)


def enhance_voices(job, app, env):
    # Your recordings in this batch, each once (videos of one batch may share a clip).
    files, video = [], {}
    for j in job['jobs']:
        for a in j['assets']:
            if a['kind'] in VOICE_KINDS:
                p = os.path.join(JOB, *a['path'].split('/'))
                if p not in files:
                    files.append(p)
                if a['kind'] == 'presenter_video':
                    video[p] = True
    if not files:
        return
    # ClearVoice pins older NumPy/OpenCV than the cut-out uses: it gets its own environment, which
    # still sees this machine's PyTorch and GPU.
    venv = os.path.join(BASE, 'voice-env')
    # Kaggle's Python has no ensurepip, so the environment is made without pip and this machine's
    # pip installs into it (pip --python).
    sh([sys.executable, '-m', 'venv', '--without-pip', '--system-site-packages', venv])
    py = os.path.join(venv, 'bin', 'python')
    venv_env = dict(env, PATH=os.path.join(venv, 'bin') + os.pathsep + env['PATH'], VIRTUAL_ENV=venv)
    work = os.path.join(BASE, 'voice-work')  # its model files download here, never into the outputs
    os.makedirs(work, exist_ok=True)
    # Pinned by hash (14 Oct): only the exact 0.1.2 wheel checked on PyPI installs, so a changed upload can never land
    # next to his footage. Hash checking needs --no-deps; its own requirements (PyPI metadata of 0.1.2) follow.
    lock = os.path.join(work, 'clearvoice.lock')
    with open(lock, 'w') as f:
        f.write(f'clearvoice==0.1.2 --hash=sha256:{CLEARVOICE_WHEEL_SHA256}\n')
    pip = [sys.executable, '-m', 'pip', '--python', py, 'install', '-q', '--no-input', '--disable-pip-version-check']
    sh(pip + ['--require-hashes', '--no-deps', '--only-binary=:all:', '-r', lock], env=venv_env)
    sh(pip + CLEARVOICE_REQUIRES, env=venv_env)
    request = os.path.join(work, 'request.json')
    json.dump({'ffmpeg': env['ASM_FFMPEG'], 'files': files, 'video': video, 'report': os.path.join(JOB, 'voice-ai.json')}, open(request, 'w'))
    sh([py, os.path.join(app, 'src', 'cloud', 'voice-ai.py'), request], cwd=work, env=venv_env)


def main():
    os.makedirs(BASE, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    found = find_job()
    unpack(found)
    step('job unpacked')
    job = json.load(open(os.path.join(JOB, 'job.json')))
    print(f"{len(job['jobs'])} video(s); code {job['codeHash'][:12]}", flush=True)

    node_bin = install_node()
    step('node installed')
    ffmpeg_bin = install_ffmpeg()
    step('ffmpeg installed')

    gpu = gpu_name()
    # A small, explicit environment: Kaggle's own session variables (and any tokens) are not passed on.
    tmp = os.path.join(BASE, 'tmp')
    os.makedirs(tmp, exist_ok=True)
    env = {
        'PATH': os.pathsep.join([node_bin, ffmpeg_bin, '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin']),
        'HOME': os.environ.get('HOME', '/root'),
        'LANG': 'C.UTF-8',
        'TMPDIR': tmp,
        'ASM_FFMPEG': os.path.join(ffmpeg_bin, 'ffmpeg'),
        'ASM_FFPROBE': os.path.join(ffmpeg_bin, 'ffprobe'),
        'ASM_DATA_DIR': os.path.join(BASE, 'data'),
        'ASM_MODELS_DIR': os.path.join(BASE, 'models'),
        'npm_config_update_notifier': 'false',
        'npm_config_cache': os.path.join(BASE, 'npm-cache'),
    }
    for k, v in os.environ.items():  # the GPU driver's own settings
        if k.startswith(('NVIDIA_', 'CUDA_')):
            env[k] = v
    smi = shutil.which('nvidia-smi')  # tools look for it to pick the GPU (it is not in /usr/bin on Kaggle)
    if smi:
        env['PATH'] = os.path.dirname(smi) + os.pathsep + env['PATH']
    print('GPU:', gpu or 'none (CPU only)', flush=True)

    app = os.path.join(JOB, 'app')
    # Exact versions from package-lock.json, integrity-checked by npm; no install scripts run.
    sh([os.path.join(node_bin, 'npm'), 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], cwd=app, env=env)
    step('packages installed')
    if gpu:
        # The full-resolution cut-out (src/media/matte-rvm.py) runs on this machine's PyTorch and GPU.
        env['ASM_MATTE_ENGINE'] = 'rvm'
        env['ASM_PYTHON'] = sys.executable
    if gpu and install_gpu_runtime(app):
        env['ASM_MATTE_DEVICE'] = 'cuda'
        env['LD_LIBRARY_PATH'] = os.pathsep.join(cuda_library_dirs() + [os.environ.get('LD_LIBRARY_PATH', '')])
        step('gpu runtime installed')

    if (job['settings'].get('cloud') or {}).get('voiceEnhance'):
        try:
            enhance_voices(job, app, env)
        except Exception as e:  # the render goes on with the recordings as they are
            print('AI voice clean-up skipped:', e, flush=True)
        step('voice cleaned')

    code = subprocess.run([os.path.join(node_bin, 'node'), '--disable-warning=ExperimentalWarning', os.path.join(app, 'src', 'cloud', 'runner.mjs'), JOB, OUT], cwd=app, env=env).returncode
    step('render finished')
    versions = {k: subprocess.run([v, '--version' if k == 'node' else '-version'], capture_output=True, text=True, env=env).stdout.splitlines()[0] for k, v in (('node', os.path.join(node_bin, 'node')), ('ffmpeg', env['ASM_FFMPEG']))}
    json.dump({'gpu': gpu, 'gpuUsed': env.get('ASM_MATTE_DEVICE') == 'cuda', 'versions': versions, 'steps': STEPS, 'runnerExit': code}, open(os.path.join(OUT, 'machine.json'), 'w'), indent=1)
    if code != 0:
        raise SystemExit(f'The renderer stopped with exit code {code}')


main()
