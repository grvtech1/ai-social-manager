// R3-PORT-4: a shared fixture for the reel engine route tests (not a test file). A real test database, real folders (a reels
// folder with one reel, a scratch folder), the real router with the engine routes registered, and a FAKE engine runner.
// `call` runs a handler the way src/server.js does (the thrown AppError becomes the JSON error the browser would get).
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { freshDb } from './helpers.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerEngineReels } from '../src/web/api-engine-reels.js';
import { stableReelId } from '../src/jobs/engine-reels.js';

export const SPEC = {
  version: 1, title: 'T', fps: 30, duration: 24, size: [1080, 1920], scratch: 'C:/tmp/bijli-scratch-full',
  timeline: 'stage/timeline.json', sources: 'research/sources.md',
  audio: { voice: 'voice/vo.wav', mix: 'audio/mix.wav' },
  mouth: { vo: 'voice/vo.wav', schedule: 'audio/mouth-sched.json' },
  scenes: { A: 'scenes/a.js', B: 'scenes/b.js' },
  beats: [{ id: 'b1', a: 0, b: 12, scene: 'A' }, { id: 'b2', a: 12, b: 24, scene: 'B' }],
};
export const FILES = {
  'stage/timeline.json': '{"dur":24}', 'research/sources.md': '# s', 'voice/vo.wav': 'RIFF-voice', 'audio/mix.wav': 'RIFF-mix', 'audio/mouth-sched.json': '{"cues":[1]}',
  'scenes/a.js': "import { h } from './lib/h.js';\nexport default { id: 'A' };\n", 'scenes/lib/h.js': 'export const h = 1;\n', 'scenes/b.js': "export default { id: 'B' };\n",
  'notes.txt': 'private notes, never copied', 'app-import.json': '{"package":{}}',
};
export const GOOD = { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '' };

export function mockReq(method, body, { headers = {}, viaPhone = false } = {}) {
  const r = new Readable({ read() {} });
  if (body !== undefined) r.push(Buffer.from(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)));
  r.push(null);
  return Object.assign(r, { method, headers, viaPhone });
}

export class MockRes extends Writable {
  constructor() {
    super();
    this.status = null;
    this.headers = {};
    this.chunks = [];
  }
  writeHead(status, headers = {}) {
    this.status = status;
    this.headers = headers;
    this.headersSent = true;
  }
  _write(chunk, _enc, cb) {
    this.chunks.push(Buffer.from(chunk));
    cb();
  }
  get buffer() {
    return Buffer.concat(this.chunks);
  }
  get json() {
    return JSON.parse(this.buffer.toString('utf8'));
  }
}

const settle = (res) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('the response was never finished')), 5000);
  const done = () => { clearTimeout(timer); resolve(); };
  if (res.writableFinished) done();
  else res.once('finish', done);
});

export function world(t, { enabled = true, spec = SPEC, files = FILES, project = 'bijli', extraOpts = {} } = {}) {
  const db = freshDb('api-engine-reels');
  updateSettings(db, { engineReels: { enabled } }, 'test');
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-route-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const reelsRoot = path.join(base, 'reels');
  const projectDir = path.join(reelsRoot, project);
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(projectDir, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  fs.writeFileSync(path.join(projectDir, 'reel.spec.json'), JSON.stringify(spec));
  const w = { db, base, reelsRoot, projectDir, scratch, runs: [], behave: {} };
  w.specFile = path.join(projectDir, 'reel.spec.json');
  w.realProject = fs.realpathSync.native(projectDir);
  w.reelId = stableReelId(w.realProject, 'reel.spec.json');
  w.realSpec = path.join(w.realProject, 'reel.spec.json');
  w.realImport = path.join(w.realProject, 'app-import.json');
  w.run = async (o) => {
    const rec = { options: o.options, specFile: o.specFile, reelId: o.reelId, timeoutMs: o.timeoutMs, config: o.config, tool: o.tool, spec: JSON.parse(fs.readFileSync(o.specFile, 'utf8')), snapExists: fs.existsSync(path.dirname(o.specFile)) };
    w.runs.push(rec);
    if (w.behave.dry) return w.behave.dry(o, rec);
    o.log('Estimate: about 4.5 min for 2700 frames', { progress: { done: 0, toRender: 2, percent: 0 } }, 'info');
    return { result: { ...GOOD, windows: { total: 3, cached: 1, rendered: 0 } }, exitCode: 0, progress: {}, tail: [] };
  };
  const router = createRouter();
  w.router = router;
  // `worker` is read when a route runs (like server.js, where ctx.worker is the real worker): a test sets w.worker after the world exists.
  registerEngineReels(router, { db, getSettings: () => getSettings(db), get worker() { return w.worker; } }, { _reelsRoot: reelsRoot, _tools: { reelEngineScratchDir: scratch }, _env: {}, _run: w.run, _freeMB: () => 100_000, _dirs: { mediaDir: path.join(base, 'media'), systemDir: base }, ...extraOpts });
  w.setEnabled = (on) => updateSettings(db, { engineReels: { enabled: on } }, 'test');
  w.call = async (method, url, body, extra = {}) => {
    const u = new URL(url, 'http://127.0.0.1:8787');
    const req = mockReq(method, body, extra);
    const res = new MockRes();
    const m = router.match(method, u.pathname);
    if (!m) {
      res.writeHead(404, {});
      res.end('{"ok":false}');
      await settle(res);
      return res;
    }
    try {
      await m.handler(req, res, m.params, u);
    } catch (err) {
      fail(res, err);
    }
    await settle(res);
    return res;
  };
  w.jobs = () => db.all("SELECT * FROM jobs WHERE type = 'engine.reels' ORDER BY created_at, id").map((j) => ({ ...j, payload: JSON.parse(j.payload_json) }));
  w.body = { projectDir, specFile: w.specFile };
  return w;
}
