// First look at new footage, frame by frame (1 per second), with Nemotron 3 Nano Omni (open
// model, IQ4_XS GGUF) on llama.cpp's prebuilt CUDA build, on a free Kaggle T4 — private: the
// frames go up as a private dataset that is deleted afterwards.
//   node scripts/creator/inspect.mjs --out <dir> --take take1.mp4 --take take2.mp4 --screen screen.mp4
// Writes <dir>/inspect-<run>.json (every frame's answers, tagged with this run) and
// cleanup-<run>.json (dataset AND notebook deleted and checked; --keep-notebook keeps the notebook),
// then prints per file a verdict — FLAGGED, NEEDS-REVIEW (any unanswered/unparsed second, missing
// frames, or a result from another run) or NO-FLAGS-IN-SAMPLED-FRAMES (never "safe": 1 frame per
// second is sampled) — and:
//   camera takes:      seconds where someone else is in frame (children's faces never go out),
//                      and where the camera is not on him;
//   screen recordings: what each stretch shows, which stretches are private (home screen, chat
//                      list, profile/account, notifications, other apps) and private text seen.
// Trialled on 2026-10-06 against known footage: people and screen types were right; eye
// contact, hands and glasses glare were not (so it is not asked). Chat titles in a list were
// missed, which is why a chat list counts as private as a whole.
// About 5 min setup + ~2 s a frame (~12 min for two 1-minute files) of the weekly GPU quota.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { createKaggleClient } from '../../src/cloud/kaggle.js';
import { createSecretStore } from '../../src/core/secrets.js';
import { paths } from '../../src/config.js';
import { ffmpeg } from '../../src/media/ffmpeg.js';
import { cleanupKaggle } from './kaggle-cleanup.mjs';
import { checkResult, describe, summarizeScreen, summarizeTake } from './inspect-summary.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, take: { type: 'string', multiple: true }, screen: { type: 'string', multiple: true }, 'keep-notebook': { type: 'boolean' } } });
const takes = values.take ?? [];
const screens = values.screen ?? [];
if (!values.out || (!takes.length && !screens.length)) {
  console.error('Usage: node scripts/creator/inspect.mjs --out <dir> [--take <camera take>]... [--screen <screen recording>]...');
  process.exit(2);
}
const LLAMA_RELEASE = 'b11439'; // llama.cpp release with Nemotron Omni support (prebuilt CUDA 12.8)
const MODEL_REPO = 'unsloth/NVIDIA-Nemotron-3-Nano-Omni-30B-A3B-Reasoning-GGUF';
const MODEL_FILE = 'NVIDIA-Nemotron-3-Nano-Omni-30B-A3B-Reasoning-UD-IQ4_XS.gguf'; // 19.5 GB: fits 2×T4
const stamp = Date.now().toString(36);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-inspect-'));
const files = [...takes.map((f) => ({ f, kind: 'take' })), ...screens.map((f) => ({ f, kind: 'screen' }))].map((x, i) => ({ ...x, id: `${x.kind}${i}` }));
for (const { f, kind, id } of files) {
  const dir = path.join(work, 'frames', kind, id);
  fs.mkdirSync(dir, { recursive: true });
  await ffmpeg(['-y', '-i', f, '-vf', `fps=1,scale=${kind === 'take' ? 512 : 720}:-2`, '-q:v', '3', path.join(dir, 'f%04d.jpg')], { timeoutMs: 10 * 60_000 });
}
// How many frames each file sent: the result must answer every one of them.
const expected = Object.fromEntries(files.map(({ kind, id }) => [id, fs.readdirSync(path.join(work, 'frames', kind, id)).filter((x) => x.endsWith('.jpg')).length]));
execFileSync('tar', ['-cf', 'frames.tar', 'frames'], { cwd: work });

const CODE = String.raw`
import os, subprocess, glob, json, base64, time, tarfile, re, requests
T = '/tmp/nemo'; OUT = '/kaggle/working/out'
os.makedirs(T, exist_ok=True); os.makedirs(OUT, exist_ok=True)
t0 = time.time()
def log(m): print(f'[{int(time.time()-t0)}s] {m}', flush=True)
# Kaggle unpacks an uploaded tar into folders; take the frames from wherever they landed.
tars = glob.glob('/kaggle/input/**/frames.tar', recursive=True)
if tars:
    tarfile.open(tars[0]).extractall(T); FR = T + '/frames'
else:
    FR = os.path.dirname(os.path.dirname(os.path.dirname(glob.glob('/kaggle/input/**/f0001.jpg', recursive=True)[0])))
REL = '${LLAMA_RELEASE}'
for name in [f'llama-{REL}-bin-ubuntu-cuda-12.8-x64.tar.gz', f'cudart-llama-{REL}-bin-ubuntu-cuda-12.8-x64.tar.gz']:
    subprocess.run(f'curl -sL https://github.com/ggml-org/llama.cpp/releases/download/{REL}/{name} -o /tmp/{name} && mkdir -p /tmp/llama && tar -xzf /tmp/{name} -C /tmp/llama', shell=True, check=True)
SERVER = subprocess.run("find /tmp/llama -name llama-server -type f | head -1", shell=True, capture_output=True, text=True).stdout.strip()
if not SERVER: raise SystemExit('llama-server not found in the release archives')
os.chmod(SERVER, 0o755)
LIBS = subprocess.run("find /tmp/llama -name '*.so*' -printf '%h\n' | sort -u | tr '\n' ':'", shell=True, capture_output=True, text=True).stdout
os.environ['LD_LIBRARY_PATH'] = os.path.dirname(SERVER) + ':' + LIBS + os.environ.get('LD_LIBRARY_PATH', '')
from huggingface_hub import hf_hub_download
m = hf_hub_download('${MODEL_REPO}', '${MODEL_FILE}', local_dir=T)
p = hf_hub_download('${MODEL_REPO}', 'mmproj-F16.gguf', local_dir=T)
log('model ready')
srv = subprocess.Popen([SERVER, '-m', m, '--mmproj', p, '-ngl', '99', '-c', '16384', '--port', '8080', '--jinja', '-np', '1'], stdout=open(OUT + '/server.log', 'w'), stderr=subprocess.STDOUT)
up = False
for i in range(240):
    try:
        if requests.get('http://127.0.0.1:8080/health', timeout=2).status_code == 200: up = True; break
    except Exception: pass
    if srv.poll() is not None: break
    time.sleep(5)
if not up:
    print(open(OUT + '/server.log').read()[-4000:], flush=True); raise SystemExit('llama-server did not start')
log('server up')
ASK = {
 'take': 'One frame of a phone video in which ONE man talks to the camera. Answer ONLY with JSON: {"other_people": true/false (anyone besides the main man, including children, even partly visible), "other_people_note": "", "camera_not_on_speaker": true/false (the camera shows something else, e.g. a laptop or the floor)}',
 'screen': 'One frame of a phone screen recording for a public tutorial video. Answer ONLY with JSON: {"screen": "short name of what is shown (e.g. home screen, ChatGPT chat list, profile, Personalization settings, typing in a text box, notification shade)", "private_items": ["every private thing visible: person names, emails, chat or conversation titles, notifications from other apps, subscription or plan names, phone numbers"], "key_text": ["the main UI labels or typed text you can read"]}',
}
def ask(img, kind):
    b64 = base64.b64encode(open(img, 'rb').read()).decode()
    body = {'messages': [{'role': 'user', 'content': [{'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,' + b64}}, {'type': 'text', 'text': ASK[kind]}]}],
            'temperature': 0.2, 'max_tokens': 700, 'chat_template_kwargs': {'enable_thinking': False}}
    text = requests.post('http://127.0.0.1:8080/v1/chat/completions', json=body, timeout=300).json()['choices'][0]['message'].get('content') or ''
    text = re.sub(r'<think>.*?</think>', '', text, flags=re.S)
    mo = re.search(r'\{.*\}', text, flags=re.S)
    try: return json.loads(mo.group(0)) if mo else {'raw': text[:400]}
    except Exception: return {'raw': text[:400]}
res = {'run': '${stamp}', 'frames': {}}
for kind in ['take', 'screen']:
    for d in sorted(glob.glob(f'{FR}/{kind}/*')):
        frames = sorted(glob.glob(d + '/*.jpg'))
        res['frames'][os.path.basename(d)] = [{'t': k, **ask(f, kind)} for k, f in enumerate(frames)]
        json.dump(res, open(OUT + '/inspect.json', 'w'), ensure_ascii=False)
        log(f'{os.path.basename(d)}: {len(frames)} frames')
srv.terminate()
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secrets = createSecretStore({ dir: paths.secrets, log: { info() {}, warn: console.warn, error: console.error } });
const kaggle = createKaggleClient({ token: await secrets.get('kaggle_api_token'), timeoutMs: 120_000 });
const owner = await kaggle.whoami();
const ds = `asm-inspect-${stamp}`;
const ks = `asm-inspect-run-${stamp}`;
fs.mkdirSync(values.out, { recursive: true });
const resultFile = path.join(values.out, `inspect-${stamp}.json`);
const dataset = { slug: ds, created: false };
const notebook = { slug: ks, created: false };
try {
  await kaggle.createDataset({ owner, slug: ds, title: `asm inspect ${stamp}`, fileTokens: [await kaggle.uploadFile(path.join(work, 'frames.tar'), 'frames.tar')] });
  dataset.created = true;
  console.log(`frames uploaded as private dataset ${owner}/${ds}`);
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i += 1) {
      await sleep(10_000);
      try { ready = (await kaggle.datasetStatus({ owner, slug: ds })) === 'READY'; } catch (e) { if (e.code !== 'kaggle_auth') throw e; }
    }
    if (!ready) throw new Error('The Kaggle dataset never became ready');
    await kaggle.saveKernel({ owner, slug: ks, title: `asm inspect run ${stamp}`, code: CODE, datasets: [`${owner}/${ds}`], machineShape: 'NvidiaTeslaT4', timeoutSeconds: 7200 });
    notebook.created = true;
    console.log('looking at the footage on Kaggle (about 5 min setup + 2 s a frame)…');
    let status = null;
    for (let i = 0; i < 480; i += 1) {
      await sleep(15_000);
      // A dropped connection while waiting is not a failed run: ask again next round.
      try {
        ({ status } = await kaggle.kernelStatus({ owner, slug: ks }));
      } catch (err) {
        if (!err.retryable) throw err;
        console.warn(`Kaggle not reachable for a moment (${err.message.slice(0, 80)}); still waiting`);
      }
      if (/complete|error|cancel/i.test(String(status))) break;
    }
    const { files: outFiles, log } = await kaggle.kernelOutput({ owner, slug: ks });
    fs.writeFileSync(path.join(values.out, 'kaggle-run.log'), String(log ?? ''));
    for (const f of outFiles ?? []) {
      const base = path.basename(String(f.fileName ?? ''));
      if (base === 'inspect.json' && f.url) await kaggle.download(f.url, resultFile, 50 * 1024 ** 2);
    }
    if (!/complete/i.test(String(status))) throw new Error(`Kaggle run ${status}: see ${path.join(values.out, 'kaggle-run.log')}`);
  } finally {
    const receipt = await cleanupKaggle({ kaggle, owner, dataset, notebook, keepNotebook: Boolean(values['keep-notebook']), dir: values.out, file: `cleanup-${stamp}.json` });
    console.log(receipt.allVerified ? 'Kaggle dataset and notebook deleted (checked)' : `CLEANUP PENDING: ${receipt.pending.join(' | ')}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

// This run's result only; anything missing, partial, foreign or unparsed stays NEEDS-REVIEW.
let result = null;
try {
  result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
} catch {
  result = null;
}
const check = checkResult(result, { run: stamp, expected });
if (!check.ok) console.log(`
RESULT INCOMPLETE (${path.basename(resultFile)}): ${check.problems.join('; ')}`);
for (const { f, kind, id } of files) {
  const frames = result?.frames?.[id] ?? [];
  const opts = { trusted: check.ok };
  const summary = kind === 'take' ? summarizeTake(frames, expected[id], opts) : summarizeScreen(frames, expected[id], opts);
  for (const line of describe({ name: path.basename(f), kind, count: expected[id], summary, problems: check.problems.filter((p) => p.startsWith(`${id}:`)) })) console.log(line);
}
if (!check.ok) process.exitCode = 1;
