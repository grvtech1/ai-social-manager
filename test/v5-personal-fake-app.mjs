// Test helper (not a test): a small stand-in for the app's own answers for the Personalization group (the clip, the photo, the asset rows, the voice facts and
// the sample). Every call is logged. No real file, no real voice or photo, no network. `rules['METHOD /path']` can make one call throw (before it changes
// anything) or throw AFTER the app applied the change (an answer that was lost); `hold` can make a write wait so a second press can be tried while it runs.
export const RAW = 'RAW-WORDS-OF-THE-APP-SENTINEL <img src=x onerror=alert(1)> C:/Users/someone/secret.wav';
export const refusal = (code, status = 403) => Object.assign(new Error(RAW), { code, status });

export const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
export const WAV = bytes('RIFF', [1, 0, 0, 0], 'WAVE', [0, 0, 0, 0]);
export const MP3 = bytes('ID3', [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
export const PNG = bytes([0x89], 'PNG', [13, 10, 26, 10, 0, 0, 0, 13]);
export const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], [0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

/** The input a page hands to askSave: { file: { name, size, head }, body, stamp, words, consent }. */
export const clipInput = (over = {}) => ({ file: { name: 'my-own-name.wav', size: 4000, head: WAV }, body: { tag: 'fake-clip-file' }, stamp: 'a|1|1', words: 'hello there', consent: true, ...over });
export const photoInput = (over = {}) => ({ file: { name: 'me.png', size: 4000, head: PNG }, body: { tag: 'fake-photo-file' }, stamp: 'p|1|1', consent: true, ...over });

export function fakeApp({ clip = null, photoId = '', engine = 'kokoro', rules = {}, hold = null, windows = [{ name: 'Voice One', culture: 'en-US' }], modelReady = true, rig = { configured: true, rigDir: 'rig', rhubarbPath: 'tool' } } = {}) {
  const calls = [];
  const app = { clip, photoId, assets: [], seq: 0, engine };
  if (clip) app.assets.push({ id: clip.id, kind: 'voice_ref', voice_consent: clip.consent ?? 1 });
  if (photoId) app.assets.push({ id: photoId, kind: 'presenter_photo', voice_consent: 1, url: `/files/uploads/${photoId}.png` });
  const hooks = { onWrite: null };
  const pathOnly = (p) => p.split('?')[0];

  const rule = (method, path) => rules[`${method} ${pathOnly(path)}`];
  const gate = async (method, path, apply) => {
    const r = rule(method, path);
    if (method !== 'GET') { hooks.onWrite?.(method, path); if (hold) await hold; }
    if (r?.throw && !r.after) throw r.throw;
    const out = apply();
    if (r?.throw && r.after) throw r.throw;
    return out;
  };

  const handle = (method, path, body, file) => {
    const p = pathOnly(path);
    const q = new URL(path, 'http://example.test').searchParams;
    if (method === 'GET' && p === '/api/settings/voice-ref') return app.clip ? { ready: true, assetId: app.clip.id, name: RAW, createdAt: '2026-12-08T10:00:00Z', transcript: app.clip.words } : { ready: false, assetId: null, name: null, createdAt: null, transcript: '' };
    if (method === 'GET' && p === '/api/assets') return app.assets.map((a) => ({ ...a, path: 'C:/Users/someone/secret/file', original_name: RAW, meta_json: '{}', platforms: [] }));
    if (method === 'GET' && p === '/api/settings') return { settings: { presenter: { photoAssetId: app.photoId }, production: { voice: { provider: app.engine } } }, brandMemory: {}, problems: [] };
    if (method === 'GET' && p === '/api/voices/kokoro') return { voices: [{ id: 'af_heart' }], modelReady };
    if (method === 'GET' && p === '/api/voices') return windows;
    if (method === 'GET' && p === '/api/presenter/animated/status') return rig;
    if (method === 'POST' && p === '/api/voices/kokoro/preview') return { url: '/files/media/previews/kokoro_af_heart_110.wav' };
    if (method === 'POST' && p === '/api/settings/voice-ref') {
      app.seq += 1;
      const id = `ast_ref${app.seq}`;
      app.assets = app.assets.filter((a) => a.id !== app.clip?.id);
      app.assets.unshift({ id, kind: 'voice_ref', voice_consent: q.get('voice_consent') === '1' ? 1 : 0 });
      app.clip = { id, words: q.get('transcript') };
      return { assetId: id, name: RAW, createdAt: '2026-12-22T10:00:00Z', transcript: q.get('transcript') };
    }
    if (method === 'DELETE' && p === '/api/settings/voice-ref') { app.assets = app.assets.filter((a) => a.id !== app.clip?.id); app.clip = null; return { cleared: true }; }
    if (method === 'POST' && p === '/api/assets') {
      app.seq += 1;
      const id = `ast_pic${app.seq}`;
      app.assets.unshift({ id, kind: q.get('kind'), voice_consent: q.get('voice_consent') === '1' ? 1 : 0, url: `/files/uploads/${id}.png` });
      return { id, url: `/files/uploads/${id}.png`, path: 'C:/Users/someone/secret/file' };
    }
    if (method === 'PUT' && p === '/api/settings') { app.photoId = body?.presenter?.photoAssetId ?? app.photoId; return { ok: true }; }
    throw refusal('not_found', 404);
  };

  const request = async (method, path, body) => {
    calls.push([method, path, body === undefined ? undefined : structuredClone(body)]);
    return gate(method, path, () => handle(method, path, body));
  };
  const upload = async (method, path, file, opts) => {
    calls.push(['UPLOAD', method, path, file, opts]);
    return gate(method, path, () => handle(method, path, undefined, file));
  };
  const writes = () => calls.filter((c) => (c[0] === 'UPLOAD') || (c[0] !== 'GET'));
  return { app, request, upload, calls, hooks, writes, reads: () => calls.filter((c) => c[0] === 'GET').map((c) => c[1]) };
}
