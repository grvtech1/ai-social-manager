// Cloud rendering (Kaggle): the job file, the Kaggle API calls, the batch flow against a fake
// Kaggle, and one real round trip (pack → render with the packed code → import) on this PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { addVersion, createContentItem, getItem, getVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { setBroll } from '../src/content/presenter.js';
import { writeTar, tarHeader } from '../src/cloud/tar.js';
import { buildCloudBundle, cloudSettings } from '../src/cloud/bundle.js';
import { createKaggleClient } from '../src/cloud/kaggle.js';
import { importCloudResults } from '../src/cloud/import.js';
import { dispatchBatch, getBatch, kernelName, pollBatch, queueCloudRender } from '../src/cloud/batches.js';
import { canReuseRender, renderContent } from '../src/media/render.js';
import { ffmpegVersion, locateFfmpeg } from '../src/media/ffmpeg.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const hasTar = spawnSync(TAR, ['--version'], { windowsHide: true }).status === 0;
// The modules this checkout runs with, found as Node finds them: walking up from it (a nested worktree has none of its
// own and uses the main folder's). Kaggle runs `npm ci`; here the packed code borrows these.
function checkoutModules() {
  for (let dir = paths.root; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'node_modules'))) return path.join(dir, 'node_modules');
    if (path.dirname(dir) === dir) throw new Error(`no node_modules at or above ${paths.root}`);
  }
}
const tmp = (name) => {
  const d = path.join(paths.data, `${name}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
};

test('the job file is a tar any tar program reads, long names included', { skip: !hasTar && 'no tar program' }, async () => {
  const dir = tmp('tar');
  const a = path.join(dir, 'a.bin');
  fs.writeFileSync(a, Buffer.from(Array.from({ length: 1300 }, (_, i) => i % 251)));
  const b = path.join(dir, 'b.txt');
  fs.writeFileSync(b, '');
  const long = `app/${'deep/'.repeat(25)}file.js`;
  assert.ok(long.length > 100);
  await writeTar(path.join(dir, 'x.asmjob'), [{ name: 'job.json', file: a }, { name: long, file: a }, { name: 'empty.txt', file: b }]);
  const listed = spawnSync(TAR, ['-tf', path.join(dir, 'x.asmjob')], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
  assert.deepEqual(listed, ['job.json', long, 'empty.txt']);
  const out = path.join(dir, 'out');
  fs.mkdirSync(out);
  assert.equal(spawnSync(TAR, ['-xf', path.join(dir, 'x.asmjob'), '-C', out]).status, 0);
  assert.deepEqual(fs.readFileSync(path.join(out, ...long.split('/'))), fs.readFileSync(a));
  assert.equal(fs.readFileSync(path.join(out, 'empty.txt')).length, 0);
});

test('the job file refuses names that could escape its folder', () => {
  for (const bad of ['../x', '/etc/x', 'a/../../b', 'a b.txt', 'C:\\x']) assert.throws(() => tarHeader(bad, 1, 0), /Unsafe name/);
  const h = tarHeader('ok/name.txt', 5, 0);
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += i >= 148 && i < 156 ? 0x20 : h[i];
  assert.equal(Number.parseInt(h.subarray(148, 154).toString('ascii'), 8), sum, 'header checksum');
});

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    const body = init.body && typeof init.body === 'string' ? JSON.parse(init.body) : init.body ?? null;
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body });
    const route = routes.find((r) => url.endsWith(r.path) || url === r.path);
    if (!route) return new Response(JSON.stringify({ code: 404, message: 'no route' }), { status: 404, headers: { 'content-type': 'application/json' } });
    const r = typeof route.reply === 'function' ? await route.reply(body, init) : route.reply;
    if (r instanceof Response) return r;
    return new Response(JSON.stringify(r), { status: route.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  return { impl, calls };
}

test('Kaggle client: RPC calls, Bearer token, notebook settings and readable errors without the token', async () => {
  const token = 'KGAT_secret_value_123';
  const { impl, calls } = fakeFetch([
    { path: '/security.OAuthService/IntrospectToken', reply: { active: true, username: 'grvpal1' } },
    { path: '/kernels.KernelsApiService/SaveKernel', reply: { ref: 'grvpal1/asm-render', url: 'https://www.kaggle.com/code/grvpal1/asm-render', versionNumber: 3, error: '' } },
    { path: '/datasets.DatasetApiService/GetDatasetStatus', reply: { status: 'READY' } },
    { path: '/datasets.DatasetApiService/DeleteDataset', reply: { error: 'Dataset not found' } },
  ]);
  const k = createKaggleClient({ token, fetchImpl: impl });
  assert.equal(await k.whoami(), 'grvpal1');
  assert.equal(calls[0].url, 'https://api.kaggle.com/v1/security.OAuthService/IntrospectToken');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.authorization, `Bearer ${token}`);
  await k.saveKernel({ owner: 'grvpal1', slug: 'asm-render', title: 'asm render', code: 'print(1)', datasets: ['grvpal1/asm-job-x'], machineShape: 'NvidiaTeslaT4', timeoutSeconds: 3600 });
  const save = calls.at(-1).body;
  assert.equal(save.slug, 'grvpal1/asm-render');
  assert.deepEqual([save.language, save.kernelType, save.isPrivate, save.enableInternet, save.enableGpu, save.machineShape], ['python', 'script', true, true, true, 'NvidiaTeslaT4']);
  assert.deepEqual(save.datasetDataSources, ['grvpal1/asm-job-x']);
  assert.equal(await k.datasetStatus({ owner: 'grvpal1', slug: 'asm-job-x' }), 'READY');
  await assert.rejects(k.deleteDataset({ owner: 'grvpal1', slug: 'asm-job-x' }), /Dataset not found/);

  const denied = createKaggleClient({ token, fetchImpl: async () => new Response('{"code":401,"message":"Unauthenticated"}', { status: 401 }) });
  const err = await denied.whoami().catch((e) => e);
  assert.equal(err.code, 'kaggle_auth');
  assert.match(err.hint, /API Tokens/);
  assert.ok(!JSON.stringify({ m: err.message, h: err.hint }).includes(token), 'the token never appears in an error');
  assert.throws(() => createKaggleClient({ token: '' }), /No Kaggle API token/);
  await assert.rejects(k.saveKernel({ owner: 'o', slug: '../evil', title: 't', code: '', datasets: [] }), /Bad notebook name/);
});

test('Kaggle client: a file goes to the signed upload address without the Kaggle token', async () => {
  const dir = tmp('upload');
  const file = path.join(dir, 'bundle.asmjob');
  fs.writeFileSync(file, Buffer.alloc(70_000, 7));
  let put = null;
  const { impl, calls } = fakeFetch([
    { path: '/blobs.BlobApiService/StartBlobUpload', reply: { token: 'blob-1', createUrl: 'https://storage.googleapis.com/upload/abc?sig=1' } },
    {
      path: 'https://storage.googleapis.com/upload/abc?sig=1',
      reply: async (body, init) => {
        put = { headers: init.headers, bytes: Buffer.from(await new Response(init.body).arrayBuffer()) };
        return new Response('', { status: 200 });
      },
    },
  ]);
  const k = createKaggleClient({ token: 'KGAT_x', fetchImpl: impl });
  assert.equal(await k.uploadFile(file, 'bundle.asmjob'), 'blob-1');
  assert.deepEqual([calls[0].body.type, calls[0].body.name, calls[0].body.contentLength], ['DATASET', 'bundle.asmjob', 70_000]);
  assert.equal(put.bytes.length, 70_000);
  assert.ok(!Object.keys(put.headers).some((h) => h.toLowerCase() === 'authorization'));
});

// A content item with an uploaded narration (no real audio needed to pack it).
function contentWithNarration(db, settings, bytes = Buffer.from('RIFF fake wav')) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const { versionId } = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, bytes);
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at) VALUES (?, 'audio_narration', ?, 'narration.wav', 'x', 'user_upload', 'owned', 1, ?, ?)`, id, file, item.id, nowIso());
  return { contentId: item.id, versionId: versionId ?? getItem(db, item.id).current_version_id, assetId: id };
}

test('the job file holds the video, its files, safe settings and the app code — nothing else', { skip: !hasTar && 'no tar program' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { notifications: { telegram: { chatId: '12345' } }, backup: { copyToDir: 'C:\\Users\\me\\OneDrive' } });
  const c = contentWithNarration(db, settings);
  const dir = tmp('bundle');
  const b = await buildCloudBundle({ db, settings, contentIds: [c.contentId], dir, batchId: 'cb_test1234' });
  assert.deepEqual(b.jobs, [{ contentId: c.contentId, versionId: c.versionId }]);
  const names = spawnSync(TAR, ['-tf', b.file], { encoding: 'utf8', maxBuffer: 1e8 }).stdout.split(/\r?\n/).filter(Boolean);
  assert.ok(names.includes('job.json') && names.includes('app/src/cloud/runner.mjs') && names.includes('app/package-lock.json'));
  assert.ok(names.includes(`files/${c.assetId}.wav`));
  assert.ok(names.some((n) => n.startsWith('app/assets/fonts/')));
  const shared = ['cap.rule.js', 'fx.page.from.js', 'over.shape.js', 'place.rule.js'].map((n) => `app/public/v5/features/edit/${n}`); // the files of the pages that the render reads too
  assert.ok(shared.every((n) => names.includes(n)), 'the render finds the words of a page, the measures of a file over his words and the place of the captions');
  assert.ok(!names.some((n) => !shared.includes(n) && /^(app\/)?(data|test|public|node_modules|\.git)\//.test(n)), 'no data, tests, dashboard or modules');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
  assert.equal(manifest.batchId, 'cb_test1234');
  assert.equal(manifest.jobs[0].assets[0].path, `files/${c.assetId}.wav`, 'no PC paths in the job');
  const text = JSON.stringify(manifest);
  assert.ok(!text.includes('12345') && !text.includes('OneDrive') && !text.includes(paths.data), 'no phone pairing, folders or data path');
  assert.equal(cloudSettings(settings).production.voice.provider, settings.production.voice.provider);
});

test('the job file carries no takes plan (how his eyes were in each take) and no names of his takes; the joins stay for the punch-in', { skip: !hasTar && 'no tar program' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const c = contentWithNarration(db, settings);
  const pkg = getVersion(db, c.versionId).package;
  const said = { coverage: 1, ended: true, fillers: 0, repeats: 0, missing: [], onLens: 0.42, shut: 0.1 };
  const takePlan = { madeAt: nowIso(), by: 'machine', points: [{ sceneId: pkg.scenes[0].id, takeId: 'ast_take1', start: 0, end: 2, score: 0.9, why: 'x', added: [], drop: [], alternatives: [], said }] };
  addVersion(db, c.contentId, { ...pkg, takePlan }, { createdBy: 'test' });
  const meta = { joinedFrom: { madeAt: nowIso(), segments: [{ sceneId: pkg.scenes[0].id, takeId: 'ast_take1', in: 0, out: 2 }], matched: [{ take: 'PXL_take-B.mp4', what: 'PXL_take-B.mp4 brightness -7%' }] }, takeFace: { fps: 2, rows: [[0, 0.3, 0.1, 0.3, 90, 0.5, 0.4, 0.28, 1]] } };
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify(meta), c.assetId);
  const dir = tmp('bundle-private');
  await buildCloudBundle({ db, settings, contentIds: [c.contentId], dir });
  const text = fs.readFileSync(path.join(dir, 'job.json'), 'utf8');
  for (const word of ['takePlan', 'onLens', 'takeFace', 'PXL_take-B', 'matched']) assert.ok(!text.includes(word), `no ${word} in the job`);
  const job = JSON.parse(text).jobs[0];
  assert.equal(JSON.parse(job.assets.find((a) => a.id === c.assetId).meta_json).joinedFrom.segments.length, 1, 'the joins stay');
  assert.equal(JSON.parse(job.version.package_json).scenes.length, pkg.scenes.length, 'the script itself is all there');
});

test('his own clip goes to the cloud with where his head is in it, looked at once and on this PC; a clip on another computer is not opened for that', { skip: !hasTar && 'no tar program' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const c = contentWithNarration(db, settings);
  db.run("UPDATE assets SET kind = 'presenter_video' WHERE id = ?", c.assetId);
  addVersion(db, c.contentId, { ...getVersion(db, c.versionId).package, presenter: { mode: 'camera', assetId: c.assetId } }, { createdBy: 'test' });
  let looked = 0;
  const scan = async () => { looked += 1; return { fps: 2, rows: Array.from({ length: 20 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, 0.42, 0.18, 1]) }; };
  const dir = tmp('bundle-head');
  const sent = async () => {
    await buildCloudBundle({ db, settings, contentIds: [c.contentId], dir, scan });
    return JSON.parse(JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8')).jobs[0].assets.find((a) => a.id === c.assetId).meta_json);
  };
  assert.deepEqual(await sent(), { head: { faceY: 0.42, headTop: 0.267, neck: 0.519 } }, 'three numbers, never the scan');
  await sent();
  assert.equal(looked, 1);
  db.run('UPDATE assets SET path = ?, meta_json = NULL WHERE id = ?', '\\\\another-host\\share\\clip.mp4', c.assetId);
  await assert.rejects(sent, /points to another computer/);
  assert.equal(looked, 1);
});

/** A fake Kaggle: records what the app asked for and serves a finished run's output. */
function fakeKaggle({ status = ['RUNNING', 'COMPLETE'], output = () => ({ files: [], log: '' }), fail = {} } = {}) {
  const seen = { uploads: [], datasets: [], kernels: [], deleted: [], downloads: [] };
  const statuses = [...status];
  return {
    seen,
    whoami: async () => 'tester',
    uploadFile: async (file, name) => {
      seen.uploads.push({ name, bytes: fs.statSync(file).size });
      return 'blob-token';
    },
    createDataset: async (d) => {
      seen.datasets.push(d);
      return { ref: `${d.owner}/${d.slug}` };
    },
    datasetStatus: async () => 'READY',
    saveKernel: async (k) => {
      if (fail.saveKernel) throw fail.saveKernel;
      seen.kernels.push(k);
      return { url: 'https://www.kaggle.com/code/tester/asm-render', versionNumber: 1 };
    },
    kernelStatus: async () => ({ status: statuses.length > 1 ? statuses.shift() : statuses[0], failureMessage: null }),
    kernelOutput: async () => output(),
    download: async (url, dest) => {
      seen.downloads.push(url);
      fs.copyFileSync(url, dest);
    },
    deleteDataset: async (d) => seen.deleted.push(`dataset:${d.slug}`),
    deleteKernel: async (k) => seen.deleted.push(`kernel:${k.slug}`),
  };
}

const secretsStub = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const jobsOf = (db, type) => db.all('SELECT * FROM jobs WHERE type = ? ORDER BY created_at', type);

/** The files a finished Kaggle run would offer for download (served from a local folder). */
function finishedRun(dir, batchId, contentId, versionId, { tamper = false, codeHash = () => 'abc' } = {}) {
  fs.mkdirSync(path.join(dir, contentId), { recursive: true });
  // A real 2-second video: the import measures it on this PC.
  const made = spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=108x192:d=2', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(dir, contentId, 'final.mp4')]);
  assert.equal(made.status, 0, String(made.stderr));
  fs.writeFileSync(path.join(dir, contentId, 'cover.png'), 'png');
  fs.writeFileSync(path.join(dir, 'evil.txt'), 'should never be downloaded');
  const sha = tamper ? 'f'.repeat(64) : null;
  return async () => {
    const real = await sha256File(path.join(dir, contentId, 'final.mp4'));
    const results = { format: 1, batchId, codeHash: codeHash(), results: [{ contentId, versionId, ok: true, seconds: 42, files: ['final.mp4', 'cover.png'], render: { id: 'rnd_cloudtest01', fingerprint: 'a'.repeat(64), video: 'final.mp4', videoSha256: sha ?? real, durationS: 2, probeJson: '{"claims":"anything"}', timingsJson: '{"scenes":[],"timingMethod":"estimated_from_word_count","fbVersion":{"file":"../../evil.mp4","seconds":1}}', ttsProvider: 'upload', assetsJson: '[{"kind":"font","name":"Inter","license":"OFL"},{"kind":"tts_voice","name":"x","origin":"upload","usage_rights":"owned"}]', costUsd: 0 } }] };
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(results));
    return {
      log: 'run log line',
      files: [
        { fileName: 'out/results.json', url: path.join(dir, 'results.json') },
        { fileName: `out/${contentId}/final.mp4`, url: path.join(dir, contentId, 'final.mp4') },
        { fileName: `out/${contentId}/cover.png`, url: path.join(dir, contentId, 'cover.png') },
        { fileName: 'out/../../evil.txt', url: path.join(dir, 'evil.txt') },
        { fileName: `out/${contentId}/../../evil.txt`, url: path.join(dir, 'evil.txt') },
        { fileName: 'out/cnt_someoneelse/final.mp4', url: path.join(dir, 'evil.txt') },
      ],
    };
  };
}

test('cloud batch: collect → upload → notebook → import → QC, then Kaggle is cleaned up', { skip: !(hasTar && ffmpegVersion()) && 'needs tar and FFmpeg' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true, batchDelayMinutes: 5 } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  assert.equal(queueCloudRender(db, settings, c.contentId), batchId, 'a second request joins the same batch');
  const dispatch = jobsOf(db, 'cloud.dispatch');
  assert.equal(dispatch.length, 1);
  assert.ok(Date.parse(dispatch[0].run_after) > Date.now() + 4 * 60_000, 'the upload waits for more recordings');

  const runDir = tmp('run');
  const kaggle = fakeKaggle({ status: ['RUNNING', 'COMPLETE'] });
  kaggle.kernelOutput = finishedRun(runDir, batchId, c.contentId, c.versionId, { codeHash: () => getBatch(db, batchId).code_hash });
  await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  let b = getBatch(db, batchId);
  assert.equal(b.status, 'processing');
  assert.equal(kaggle.seen.uploads[0].name, 'bundle.asmjob');
  assert.equal(kaggle.seen.datasets[0].slug, `asm-job-${batchId.replace('_', '-')}`);
  assert.ok(!fs.existsSync(path.join(paths.data, 'cloud', batchId, 'bundle.asmjob')), 'the local job file is removed after upload');

  await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle }); // dataset ready → notebook starts
  b = getBatch(db, batchId);
  assert.equal(b.status, 'running');
  assert.match(kaggle.seen.kernels[0].slug, /^asm-render-[0-9a-f]{8}$/, 'a notebook name of this install only');
  assert.equal(kaggle.seen.kernels[0].slug, kernelName(db).slug, 'the same name every batch');
  assert.equal(b.kernel_ref, `tester/${kernelName(db).slug}`);
  assert.deepEqual(kaggle.seen.kernels[0].datasets, [b.dataset_ref]);
  assert.match(kaggle.seen.kernels[0].code, /runner\.mjs/);
  await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle }); // RUNNING
  assert.equal(getBatch(db, batchId).status, 'running');
  const r = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle }); // COMPLETE
  assert.equal(r.done, true, JSON.stringify(r));
  b = getBatch(db, batchId);
  assert.equal(b.status, 'done');
  assert.equal(b.result.outcomes[0].status, 'imported');
  const render = db.get('SELECT * FROM renders WHERE id = ?', 'rnd_cloudtest01');
  assert.equal(render.video_path, path.join(paths.media, c.contentId, 'rnd_cloudtest01', 'final.mp4'));
  assert.ok(fs.existsSync(render.video_path) && fs.existsSync(render.cover_path));
  assert.equal(JSON.parse(render.timings_json).cloud.batchId, batchId);
  assert.equal(JSON.parse(render.timings_json).fbVersion, undefined, 'a Facebook version named by the cloud is dropped: it is cut here');
  assert.ok(JSON.parse(render.probe_json).format, 'the probe is measured on this PC, not the cloud report');
  assert.equal(render.tts_provider, 'upload');
  const used = JSON.parse(render.assets_json);
  assert.deepEqual(used.map((a) => a.kind), ['font', 'tts_voice']);
  assert.equal(used[1].usage_rights, 'owned');
  assert.ok(!fs.existsSync(path.join(paths.data, 'cloud', batchId, 'job.json')), 'the local job file is removed when the batch is over');
  assert.equal(getItem(db, c.contentId).state, 'rendered');
  assert.equal(jobsOf(db, 'content.qc').length, 1, 'quality checks start as for a laptop render');
  assert.equal(kaggle.seen.downloads.filter((u) => u.endsWith('evil.txt')).length, 0, 'nothing outside the expected files is downloaded');
  assert.ok(kaggle.seen.deleted.includes(`dataset:${b.dataset_ref.split('/')[1]}`) && kaggle.seen.deleted.includes(`kernel:${kernelName(db).slug}`), 'recordings and videos are deleted from Kaggle');
  assert.ok(fs.existsSync(path.join(paths.data, 'cloud', batchId, 'run.log')));

  // Importing the same results again changes nothing.
  const again = await importCloudResults({ db, settings, outDir: runDir, sent: b.sent, batchId });
  assert.equal(again[0].status, 'already');
});

test('cloud batch: a failed Kaggle run renders on this PC instead; a tampered video is refused', { skip: !(hasTar && ffmpegVersion()) && 'needs tar and FFmpeg' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  const kaggle = fakeKaggle({ status: ['ERROR'], output: () => ({ files: [], log: 'Traceback: npm ci failed' }) });
  await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  const r = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal(r.failed, true);
  const b = getBatch(db, batchId);
  assert.equal(b.status, 'failed');
  assert.match(b.error, /ERROR/);
  assert.match(fs.readFileSync(path.join(paths.data, 'cloud', batchId, 'run.log'), 'utf8'), /npm ci failed/, 'the run log is kept on this PC');
  const local = jobsOf(db, 'content.render');
  assert.equal(local.length, 1);
  assert.deepEqual(JSON.parse(local[0].payload_json), { contentId: c.contentId, chain: true, local: true });
  assert.ok(kaggle.seen.deleted.some((d) => d.startsWith('dataset:')), 'the recordings are deleted from Kaggle after a failure too');

  // Tampered download: checksum mismatch → not imported.
  const db2 = freshDb();
  const s2 = settingsFor(db2, { cloud: { enabled: true } });
  const c2 = contentWithNarration(db2, s2);
  db2.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c2.contentId);
  const runDir = tmp('tamper');
  const serve = finishedRun(runDir, 'cb_tamper', c2.contentId, c2.versionId, { tamper: true });
  await serve();
  const out = await importCloudResults({ db: db2, settings: s2, outDir: runDir, sent: [{ contentId: c2.contentId, versionId: c2.versionId }], batchId: 'cb_tamper' });
  assert.equal(out[0].status, 'failed');
  assert.match(out[0].error, /checksum/);
  assert.equal(db2.get('SELECT COUNT(*) AS n FROM renders').n, 0);
});

test('cloud batch: no token or a refused token fails clearly and renders here', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  const noToken = { has: () => false, get: async () => null };
  const err = await dispatchBatch({ db, secrets: noToken, settings, batchId }).catch((e) => e);
  assert.match(err.message, /No Kaggle API token[\s\S]*rendering on this PC instead/);
  assert.equal(getBatch(db, batchId).status, 'failed');
  assert.equal(jobsOf(db, 'content.render').length, 1);
});

// 9 Dec: 14 laptop renders failed "Uploaded narration is handled separately" on 8 videos: the fallback queued a render
// for a video still waiting for his voice recording. Such a video is held (like every other render request), not rendered.
test('cloud batch: the laptop fallback holds a video still waiting for its voice recording instead of rendering it', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true }, production: { voice: { provider: 'upload' } } });
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", item.id);
  const batchId = queueCloudRender(db, settings, item.id);
  const noToken = { has: () => false, get: async () => null };
  await dispatchBatch({ db, secrets: noToken, settings, batchId }).catch((e) => e);
  assert.equal(getBatch(db, batchId).status, 'failed');
  assert.equal(jobsOf(db, 'content.render').length, 0, 'no render is queued before the voice exists');
  assert.equal(getItem(db, item.id).state_reason, 'Waiting for your voice recording');
});

test('cloud batch: an account that has nearly used its Kaggle week gets nothing more; this PC renders, and the message says where to pick another', async () => {
  const { recordUsage } = await import('../src/cloud/accounts.js');
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true, weeklyGpuHours: 1 } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  const ago = (m) => new Date(Date.now() - m * 60_000).toISOString();
  recordUsage(db, { owner: 'grv', kind: 'render', ref: 'earlier', startedAt: ago(50), finishedAt: ago(10) });
  let uploads = 0;
  const kaggle = { whoami: async () => 'grv', uploadFile: async () => { uploads += 1; return 'tok'; } };
  const err = await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle }).catch((e) => e);
  assert.match(err.message, /grv has nearly used this week's free GPU[\s\S]*Operations → Costs[\s\S]*rendering on this PC instead/);
  assert.equal(uploads, 0, 'nothing uploaded');
  assert.equal(getBatch(db, batchId).status, 'failed');
  assert.equal(jobsOf(db, 'content.render').length, 1, 'this PC renders it');
});

test('cloud batch: a run on an account whose token is no longer saved is never read with another account\'s token: this PC renders, its files stay listed', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  db.run("UPDATE cloud_batches SET status = 'running', owner = 'badabhai', dataset_ref = 'badabhai/asm-job-x', kernel_ref = 'badabhai/asm-render-x', submitted_at = ?, sent_json = ? WHERE id = ?",
    nowIso(), JSON.stringify([{ contentId: c.contentId, versionId: getItem(db, c.contentId).current_version_id }]), batchId);
  // The one saved token is known to be another account (no Kaggle call is made here).
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('kaggle_account_owners', ?, ?)", JSON.stringify({ 1: { owner: 'grv', checkedAt: nowIso() } }), nowIso());
  const r = await pollBatch({ db, secrets: secretsStub, settings, batchId });
  assert.equal(r.failed, true);
  assert.match(r.reason, /No saved Kaggle token belongs to badabhai/);
  const b = getBatch(db, batchId);
  assert.equal(b.status, 'failed');
  assert.match(JSON.stringify(b.cleanupPending), /badabhai\/asm-job-x/, 'its files stay listed for cleanup');
  assert.equal(jobsOf(db, 'content.render').length, 1, 'this PC renders it');
});

const realRender = ffmpegVersion() && hasTar;
test('round trip: the packed code renders the video and the laptop files it like its own render', { skip: !realRender && 'needs FFmpeg and tar', timeout: 600_000 }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { motion: 'none', voice: { provider: 'upload' }, tighten: { enabled: false }, cleanup: { enabled: false }, sfx: { enabled: false } },
    hardware: { x264Preset: 'ultrafast' },
    presenter: { defaultMode: 'none' },
  });
  const work = tmp('roundtrip');
  const wav = path.join(work, 'voice.wav');
  const { ffmpeg } = locateFfmpeg();
  assert.equal(spawnSync(ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=14', '-ar', '48000', '-ac', '1', wav]).status, 0);
  const c = contentWithNarration(db, settings, fs.readFileSync(wav));
  db.run('UPDATE assets SET sha256 = ? WHERE id = ?', await sha256File(path.join(paths.uploads, `${c.assetId}.wav`)), c.assetId);

  const b = await buildCloudBundle({ db, settings, contentIds: [c.contentId], dir: path.join(work, 'bundle'), batchId: 'cb_roundtrip' });
  const jobDir = path.join(work, 'job');
  fs.mkdirSync(jobDir);
  assert.equal(spawnSync(TAR, ['-xf', b.file, '-C', jobDir]).status, 0);
  // Kaggle runs `npm ci`; here the packed code borrows this checkout's modules.
  fs.symlinkSync(checkoutModules(), path.join(jobDir, 'app', 'node_modules'), 'junction');
  const outDir = path.join(work, 'out');
  const cloudData = path.join(work, 'cloud-data');
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(jobDir, 'app', 'src', 'cloud', 'runner.mjs'), jobDir, outDir], {
      env: { ...process.env, ASM_DATA_DIR: cloudData, ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let errText = '';
    child.stderr.on('data', (d) => { errText += d; });
    child.on('close', (n) => resolve(n === 0 ? 0 : `${n}: ${errText.slice(-2000)}`));
  });
  assert.equal(code, 0);
  const results = JSON.parse(fs.readFileSync(path.join(outDir, 'results.json'), 'utf8'));
  assert.equal(results.batchId, 'cb_roundtrip');
  assert.equal(results.results[0].ok, true, results.results[0].error);

  const outcomes = await importCloudResults({ db, settings, outDir, sent: b.jobs, batchId: 'cb_roundtrip' });
  assert.equal(outcomes[0].status, 'imported', JSON.stringify(outcomes));
  const render = db.get('SELECT * FROM renders WHERE id = ?', outcomes[0].renderId);
  assert.ok(render.video_path.startsWith(paths.media) && fs.existsSync(render.video_path));
  assert.equal(await sha256File(render.video_path), render.video_sha256);
  assert.equal(getItem(db, c.contentId).state, 'rendered');
  // The cloud computed the same fingerprint this PC would: a later render request reuses it.
  assert.equal(canReuseRender(db, settings, c.contentId), true);
  const again = await renderContent({ db, secrets: null, settings, contentId: c.contentId });
  assert.equal(again.reused, true);
});

test('render requests go to the cloud only when it is on and a token is saved', async () => {
  const { createHandlers } = await import('../src/jobs/handlers.js');
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const ctx = { job: { id: 'job_test' }, log: () => {} };
  const on = createHandlers({ db, secrets: secretsStub, getSettings: () => settings });
  const r = await on['content.render']({ contentId: c.contentId }, ctx);
  assert.equal(r.cloud, true);
  assert.equal(getBatch(db, r.batchId).contentIds[0], c.contentId);
  // Without a token (or with cloud off) the request renders here as before.
  const noToken = createHandlers({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings });
  await assert.rejects(noToken['content.render']({ contentId: c.contentId, chain: false }, ctx), (e) => e.code !== undefined && !/cloud/i.test(e.message));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM cloud_batches').n, 1, 'no second batch');
});

test('import refuses a cloud result that misreports the voice, the length or a file', { skip: !ffmpegVersion() && 'needs FFmpeg' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, {});
  const c = contentWithNarration(db, settings);
  const run = async (patch) => {
    const dir = tmp('claims');
    const serve = finishedRun(dir, 'cb_claims', c.contentId, c.versionId);
    await serve();
    const file = path.join(dir, 'results.json');
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    r.results[0].render = { ...r.results[0].render, ...patch };
    fs.writeFileSync(file, JSON.stringify(r));
    return (await importCloudResults({ db, settings, outDir: dir, sent: [{ contentId: c.contentId, versionId: c.versionId }], batchId: 'cb_claims' }))[0];
  };
  assert.match((await run({ ttsProvider: 'kokoro' })).error, /voice/);
  assert.match((await run({ durationS: 30 })).error, /long/);
  assert.match((await run({ assetsJson: '[{"kind":"screenshot","assetId":"ast_notonthispc1"}]' })).error, /does not know/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM renders').n, 0);
  // A narration asset is rebuilt from this PC: the cloud cannot tick privacy or change rights.
  const ok = await run({ assetsJson: JSON.stringify([{ kind: 'audio_narration', assetId: c.assetId, usage_rights: 'licensed', privacy_checked: true, name: 'forged' }]) });
  assert.equal(ok.status, 'imported');
  const [a] = JSON.parse(db.get('SELECT assets_json FROM renders WHERE id = ?', ok.renderId).assets_json);
  assert.deepEqual([a.usage_rights, a.privacy_checked, a.name], ['owned', false, 'narration.wav']);
});

test('Kaggle client: only public https addresses, the token cut out of echoed errors, downloads capped', async () => {
  const { checkedUrl } = await import('../src/cloud/kaggle.js');
  for (const bad of ['http://storage.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost:8787/api', 'https://[::1]/x', 'https://intranet/x', 'file:///C:/x', 'nonsense']) {
    assert.throws(() => checkedUrl(bad), /will not use|not a URL/, bad);
  }
  assert.equal(checkedUrl('https://storage.googleapis.com/kaggle/x?sig=1'), 'https://storage.googleapis.com/kaggle/x?sig=1');

  const token = 'KGAT_echoed_back_9999';
  const echo = createKaggleClient({ token, fetchImpl: async () => new Response(JSON.stringify({ code: 400, message: `bad token ${token}` }), { status: 400, headers: { 'content-type': 'application/json' } }) });
  const err = await echo.datasetStatus({ owner: 'o', slug: 'asm-job-x' }).catch((e) => e);
  assert.match(err.message, /\[REDACTED\]/);
  assert.ok(!err.message.includes(token));

  const dest = path.join(tmp('cap'), 'big.bin');
  const big = createKaggleClient({ token: 'KGAT_x', fetchImpl: async () => new Response(new Uint8Array(5000)) });
  await assert.rejects(big.download('https://storage.googleapis.com/out/big.bin', dest, 1000), /larger than/);
  assert.ok(!fs.existsSync(dest), 'a refused download leaves no file');
  await assert.rejects(big.download('http://10.0.0.1/x', dest), /will not use/);
});

test('cloud batch: results made by other code are refused, and only this install\'s notebook is ever touched', { skip: !(hasTar && ffmpegVersion()) && 'needs tar and FFmpeg' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  const kaggle = fakeKaggle({ status: ['COMPLETE'] });
  kaggle.kernelOutput = finishedRun(tmp('other'), batchId, c.contentId, c.versionId, { codeHash: () => 'f'.repeat(64) });
  await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  const r = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal(r.failed, true);
  assert.match(getBatch(db, batchId).error, /not made by the code this PC sent/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM renders').n, 0);
  const mine = kernelName(db).slug;
  assert.ok(kaggle.seen.deleted.filter((d) => d.startsWith('kernel:')).every((d) => d === `kernel:${mine}`), 'never another notebook');
  assert.equal(kernelName(db).slug, mine, 'the notebook name is stable for this install');
});

test('cloud batch: Kaggle\'s 403 about a job file it is still creating means "wait", not "token refused"', { skip: !hasTar && 'needs tar' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  const kaggle = fakeKaggle({ status: ['RUNNING'] });
  let calls = 0;
  const refused = () => Object.assign(new Error('Kaggle refused the request (GetDatasetStatus: 403)'), { code: 'kaggle_auth' });
  kaggle.datasetStatus = async () => {
    calls += 1;
    if (calls < 3) throw refused();
    return 'READY';
  };
  await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal((await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle })).waiting, 'Kaggle is still creating it');
  await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal(getBatch(db, batchId).status, 'processing', 'still waiting, not failed');
  assert.equal((await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle })).started, true);
  // Long after submission, a 403 is a real refusal: the batch fails and renders here.
  db.run('UPDATE cloud_batches SET submitted_at = ? WHERE id = ?', new Date(Date.now() - 30 * 60_000).toISOString(), batchId);
  kaggle.kernelStatus = async () => { throw refused(); };
  const r = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal(r.failed, true);
  assert.equal(jobsOf(db, 'content.render').length, 1);
});

test('two videos of one batch that share a file: packed once, rendered both', { skip: !(hasTar && ffmpegVersion()) && 'needs tar and FFmpeg', timeout: 600_000 }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { motion: 'none', voice: { provider: 'upload' }, tighten: { enabled: false }, cleanup: { enabled: false }, sfx: { enabled: false } },
    hardware: { x264Preset: 'ultrafast' },
    presenter: { defaultMode: 'none' },
  });
  const work = tmp('shared');
  const wav = path.join(work, 'voice.wav');
  assert.equal(spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=200:duration=12', '-ar', '48000', '-ac', '1', wav]).status, 0);
  const a = contentWithNarration(db, settings, fs.readFileSync(wav));
  const b = contentWithNarration(db, settings, fs.readFileSync(wav));
  // One screenshot shown in both videos (as in a test copy of a video): one asset row, two scripts.
  const shot = newId('ast');
  const png = path.join(paths.uploads, `${shot}.png`);
  assert.equal(spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x334455:s=1080x1920', '-frames:v', '1', png]).status, 0);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, privacy_checked, content_id, created_at) VALUES (?, 'screenshot', ?, 'shot.png', 'x', 'user_upload', 'owned', 1, ?, ?)", shot, png, a.contentId, nowIso());
  for (const c of [a, b]) {
    const v = db.get('SELECT package_json FROM content_versions WHERE id = ?', c.versionId);
    const pkg = JSON.parse(v.package_json);
    pkg.scenes[1] = { ...pkg.scenes[1], visual: { type: 'media', assetId: shot, label: 'Real screenshot' } };
    db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), c.versionId);
  }
  const bundle = await buildCloudBundle({ db, settings, contentIds: [a.contentId, b.contentId], dir: path.join(work, 'bundle'), batchId: 'cb_shared01' });
  const names = spawnSync(TAR, ['-tf', bundle.file], { encoding: 'utf8', maxBuffer: 1e8 }).stdout.split(/\r?\n/).filter((n) => n.startsWith('files/'));
  assert.equal(names.filter((n) => n.includes(shot)).length, 1, 'the shared screenshot is packed once');
  assert.equal(names.length, 3, 'two narrations and one screenshot');
  const jobDir = path.join(work, 'job');
  fs.mkdirSync(jobDir);
  assert.equal(spawnSync(TAR, ['-xf', bundle.file, '-C', jobDir]).status, 0);
  fs.symlinkSync(checkoutModules(), path.join(jobDir, 'app', 'node_modules'), 'junction');
  const outDir = path.join(work, 'out');
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(jobDir, 'app', 'src', 'cloud', 'runner.mjs'), jobDir, outDir], { env: { ...process.env, ASM_DATA_DIR: path.join(work, 'cloud-data'), ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' }, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr.slice(-1500));
  const results = JSON.parse(fs.readFileSync(path.join(outDir, 'results.json'), 'utf8')).results;
  assert.deepEqual(results.map((x) => [x.ok, x.error ?? null]), [[true, null], [true, null]], 'no "UNIQUE constraint failed: assets.id"');
});

test('a real web page clip travels in the job (the capture and its word map) and renders there', { skip: !(hasTar && ffmpegVersion()) && 'needs tar and FFmpeg', timeout: 600_000 }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { motion: 'none', voice: { provider: 'upload' }, tighten: { enabled: false }, cleanup: { enabled: false }, sfx: { enabled: false } },
    hardware: { x264Preset: 'ultrafast' },
    presenter: { defaultMode: 'none' },
  });
  const work = tmp('page');
  const wav = path.join(work, 'voice.wav');
  assert.equal(spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=200:duration=12', '-ar', '48000', '-ac', '1', wav]).status, 0);
  const c = contentWithNarration(db, settings, fs.readFileSync(wav));
  const still = newId('ast');
  const png = path.join(paths.uploads, 'pages', `${still}.png`);
  fs.mkdirSync(path.dirname(png), { recursive: true });
  assert.equal(spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=900x600', '-frames:v', '1', png]).status, 0);
  const words = [['The', 40, 120, 40, 22, 0], ['tip', 90, 120, 36, 22, 0], ['was', 136, 120, 44, 22, 0], ['flagged', 190, 120, 80, 22, 0]];
  const meta = { url: 'https://example.com/a', finalUrl: 'https://example.com/a', title: 'A page', css: { w: 450, h: 300 }, scale: 2, y0: 0, docHeight: 300, truncated: false, words, blocks: [[30, 110, 300, 40]], images: [], fields: [], pii: [] };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, privacy_checked, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'example.com.png', 'x', 'web_capture', 'quoted', 1, ?, ?, ?)", still, png, c.contentId, nowIso(), JSON.stringify(meta));
  const v = db.get('SELECT package_json FROM content_versions WHERE id = ?', c.versionId);
  const pkg = JSON.parse(v.package_json);
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(setBroll(pkg, pkg.scenes[1].id, { kind: 'page', assetId: still, page: { marks: [{ text: 'The tip was flagged' }], stamps: [] } })), c.versionId);

  const bundle = await buildCloudBundle({ db, settings, contentIds: [c.contentId], dir: path.join(work, 'bundle'), batchId: 'cb_page01' });
  const names = spawnSync(TAR, ['-tf', bundle.file], { encoding: 'utf8', maxBuffer: 1e8 }).stdout.split(/\r?\n/).filter(Boolean);
  assert.ok(names.includes(`files/${still}.png`), 'the capture is packed');
  assert.ok(names.includes('app/src/media/page-motion.js') && names.includes('app/src/media/page-text.js'), 'the page motion code is packed');
  const packed = JSON.parse(fs.readFileSync(path.join(work, 'bundle', 'job.json'), 'utf8')).jobs[0].assets.find((a) => a.id === still);
  assert.deepEqual(JSON.parse(packed.meta_json).words, words, 'the word map travels with it');
  const jobDir = path.join(work, 'job');
  fs.mkdirSync(jobDir);
  assert.equal(spawnSync(TAR, ['-xf', bundle.file, '-C', jobDir]).status, 0);
  fs.symlinkSync(checkoutModules(), path.join(jobDir, 'app', 'node_modules'), 'junction');
  const outDir = path.join(work, 'out');
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(jobDir, 'app', 'src', 'cloud', 'runner.mjs'), jobDir, outDir], { env: { ...process.env, ASM_DATA_DIR: path.join(work, 'cloud-data'), ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' }, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr.slice(-1500));
  const [result] = JSON.parse(fs.readFileSync(path.join(outDir, 'results.json'), 'utf8')).results;
  assert.equal(result.ok, true, result.error);
  const timings = JSON.parse(result.render.timingsJson);
  assert.equal(timings.scenes[1].clip, 'page');
  assert.deepEqual(timings.pageNotes, [], 'every highlight was found on the page');
});

test('cloud batch: when both Kaggle GPUs are busy it waits for one, without counting errors', { skip: !(hasTar && ffmpegVersion()) && 'needs tar and FFmpeg' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  // Kaggle runs two GPU notebooks at a time; a third is refused (seen live, 4 Oct 2026).
  const fail = { saveKernel: new Error('Kaggle SaveKernel: Maximum batch GPU session count of 2 reached.') };
  const kaggle = fakeKaggle({ fail });
  await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  for (let i = 0; i < 12; i += 1) {
    const r = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
    assert.match(r.waiting ?? '', /free Kaggle GPU/, JSON.stringify(r));
  }
  assert.deepEqual([getBatch(db, batchId).status, getBatch(db, batchId).poll_errors], ['processing', 0], 'still waiting, no errors counted');
  assert.equal(jobsOf(db, 'content.render').length, 0, 'not sent to the laptop');
  fail.saveKernel = null; // a GPU is free again
  const started = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal(started.started, true);
  assert.equal(getBatch(db, batchId).status, 'running');
});

// 6–7 Oct 2026: batch cb_0muwu3vq67b2bb96afd stayed "collecting" for a day. Its first dispatch
// waited behind a running batch, the second wait reused the first wait's job key (a no-op), and
// later videos reused the batch's own finished key: no dispatch was ever queued again.
const pendingDispatch = (db, batchId) => db.get("SELECT id FROM jobs WHERE type = 'cloud.dispatch' AND status = 'queued' AND payload_json = ?", JSON.stringify({ batchId }));
const finishJobs = (db) => db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'cloud.dispatch' AND status = 'queued'");
const noKaggle = new Proxy({}, { get: (_, name) => async () => { throw new Error(`Kaggle must not be called (${String(name)})`); } });

test('cloud batch: waiting behind a running batch always schedules the next look', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, created_at, updated_at) VALUES ('cb_busy', 'kaggle', 'processing', '[]', ?, ?)", nowIso(), nowIso());
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  for (let wait = 1; wait <= 3; wait += 1) {
    finishJobs(db); // the worker ran the pending dispatch
    assert.deepEqual(await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: fakeKaggle() }), { waiting: 'cb_busy' });
    assert.ok(pendingDispatch(db, batchId), `wait ${wait}: a next dispatch is queued`);
  }
  assert.equal(getBatch(db, batchId).status, 'collecting');
});

test('cloud batch: a video added after the first dispatch ran still gets the batch sent', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const a = contentWithNarration(db, settings);
  const b = contentWithNarration(db, settings);
  const batchId = queueCloudRender(db, settings, a.contentId);
  assert.equal(queueCloudRender(db, settings, a.contentId), batchId);
  assert.equal(jobsOf(db, 'cloud.dispatch').length, 1, 'requests inside the delay share one dispatch');
  finishJobs(db); // that dispatch ran but the batch is still collecting (it waited)
  assert.equal(queueCloudRender(db, settings, b.contentId), batchId);
  assert.ok(pendingDispatch(db, batchId), 'a new dispatch is queued for the waiting batch');
});

test('cloud batch: an orphaned batch is picked up again; one idle for 12 h is closed without any upload', async () => {
  const { reviveOrphanBatches } = await import('../src/cloud/batches.js');
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  finishJobs(db); // the chain broke: no dispatch pending
  assert.equal(reviveOrphanBatches(db), 1);
  assert.ok(pendingDispatch(db, batchId));
  assert.equal(reviveOrphanBatches(db), 0, 'not twice while one is pending');
  // Untouched for 13 hours: its requests are old. Closed here; the unrendered video renders on this PC.
  db.run('UPDATE cloud_batches SET updated_at = ? WHERE id = ?', new Date(Date.now() - 13 * 3600_000).toISOString(), batchId);
  const r = await dispatchBatch({ db, secrets: secretsStub, settings, batchId, client: noKaggle });
  assert.equal(r.failed, true);
  assert.match(getBatch(db, batchId).error, /never sent: no activity since/);
  assert.deepEqual(r.fallback, [c.contentId]);
  // A video already rendered for its current version is not rendered again.
  const db2 = freshDb();
  const s2 = settingsFor(db2, { cloud: { enabled: true } });
  const d = contentWithNarration(db2, s2);
  const id2 = queueCloudRender(db2, s2, d.contentId);
  db2.run("INSERT INTO renders (id, content_id, version_id, status, created_at) VALUES ('rnd_done', ?, ?, 'succeeded', ?)", d.contentId, d.versionId, nowIso());
  db2.run('UPDATE cloud_batches SET updated_at = ? WHERE id = ?', new Date(Date.now() - 13 * 3600_000).toISOString(), id2);
  assert.deepEqual((await dispatchBatch({ db: db2, secrets: secretsStub, settings: s2, batchId: id2, client: noKaggle })).fallback, []);
});

test('cloud batch: with cloud rendering turned off, a waiting batch renders here instead of uploading', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const c = contentWithNarration(db, settings);
  db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", c.contentId);
  const batchId = queueCloudRender(db, settings, c.contentId);
  const off = settingsFor(db, { cloud: { enabled: false } });
  const r = await dispatchBatch({ db, secrets: secretsStub, settings: off, batchId, client: noKaggle });
  assert.equal(r.failed, true);
  assert.equal(getBatch(db, batchId).error, 'cloud rendering is turned off');
  assert.deepEqual(r.fallback, [c.contentId]);
});

// ── Fix 9: cloudSettings strips IndicF5 reference secrets ───────────────────

test('cloudSettings: strips indicf5RefText and indicf5RefAssetId from production.voice (Fix 9)', () => {
  // indicf5RefText is the creator's reference clip transcript.
  // indicf5RefAssetId is the asset ID of his reference clip.
  // Neither must travel to the cloud (Kaggle): the transcript goes in run_meta.json in the
  // dataset; the reference audio goes only in his own Kaggle dataset.
  const settings = {
    production: {
      voice: {
        provider: 'indicf5',
        indicf5RefText: 'Mera naam Gaurav hai.',
        indicf5RefAssetId: 'ast_abc123',
        piperExe: '',
        piperModel: '',
      },
    },
  };
  const cloud = cloudSettings(settings);
  assert.ok(!('indicf5RefText' in cloud.production.voice), 'indicf5RefText must be stripped from cloudSettings');
  assert.ok(!('indicf5RefAssetId' in cloud.production.voice), 'indicf5RefAssetId must be stripped from cloudSettings');
});

// 6 Dec security review: a file row from a restored backup that names another computer is refused before anything opens
// it (Windows would send his login hash to that host); the message names the file, never the path.
test('the job file refuses a file that points to another computer, before any disk call on it', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const c = contentWithNarration(db, settings);
  db.run('UPDATE assets SET path = ? WHERE id = ?', '\\\\attacker-host\\share\\narration.wav', c.assetId);
  const seen = [];
  const exists = fs.existsSync;
  fs.existsSync = (p) => { seen.push(String(p)); return exists(p); };
  try {
    await assert.rejects(
      () => buildCloudBundle({ db, settings, contentIds: [c.contentId], dir: tmp('bundle-network') }),
      (err) => {
        assert.equal(err.name, 'MissingRequirementError', `got ${err.name}: ${err.message}`);
        assert.match(err.message, /"narration\.wav" points to another computer/);
        assert.equal(err.message.includes('attacker-host'), false);
        return true;
      },
    );
  } finally {
    fs.existsSync = exists;
  }
  assert.deepEqual(seen.filter((p) => p.includes('attacker-host')), []);
});
