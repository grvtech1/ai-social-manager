// Shared set-up for the "Instagram straight to Meta" tests: one local server stands in for graph.facebook.com (/fb),
// graph.instagram.com (/ig) and rupload.facebook.com (/rup). Nothing here ever contacts Meta.
import fs from 'node:fs';
import http from 'node:http';

export const PAGE = '111';
export const IG_ID = '17840001';                 // the linked account's id on graph.facebook.com
const IG_LOGIN_ID = '42';                        // the same account's id with the Instagram Login token
export const PAGE_TOKEN = 'fb-token';
export const LINK = 'https://able-baker-charlie-delta.trycloudflare.com';
const URI_NEEDED = { http: 400, json: { error: { message: 'The parameter video_url is required', code: 100 } } };

/** What the simulated Meta answers; every test starts from these. `fb` is the direct way, `ig` today's way. */
const fresh = () => ({
  calls: [], uploads: [], received: 0, dropAfter: null, uploadAnswer: null, transferred: undefined, phase: 'in_progress', statusFails: null,
  fb: { create: null, status: 'FINISHED', published: false, publish: null, media: null, search: null, refused: null, detail: null },
  ig: { create: null, status: 'FINISHED', recent: [{ id: 'ig-media-1', shortcode: 'DIRECT1', permalink: 'https://www.instagram.com/reel/DIRECT1/' }], recentFails: null },
  photos: { answer: null, size: [1080, 1920], sizeFails: null, made: [], deleted: [], stuck: [], gone: [], deleteFails: false, address: null },
});
export const meta = fresh();
export const resetMeta = () => Object.assign(meta, fresh());

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const [, host, , first, second] = url.pathname.split('/');
  const chunks = [];
  const send = (json, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
  const answer = (a, ok) => (a ? send(a.json, a.http) : send(ok));
  if (host === 'rup') {
    const entry = { offset: Number(req.headers.offset), size: Number(req.headers.file_size), length: Number(req.headers['content-length']), auth: req.headers.authorization, bytes: 0 };
    meta.uploads.push(entry);
    meta.calls.push('rup.upload');
    const drop = meta.dropAfter;
    req.on('data', (c) => {
      entry.bytes += c.length;
      if (drop !== null && entry.bytes >= drop) { meta.dropAfter = null; meta.received = entry.offset + drop; req.destroy(); }
    });
    req.on('error', () => {});
    req.on('end', () => { if (meta.uploadAnswer) return answer(meta.uploadAnswer); meta.received = entry.offset + entry.bytes; return send({ success: true }); });
    return;
  }
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const body = /multipart/.test(req.headers['content-type'] ?? '') ? {} : Object.fromEntries(new URLSearchParams(raw.toString()));
    const token = body.access_token ?? url.searchParams.get('access_token');
    const call = (name) => meta.calls.push({ name: `${host}.${name}`, body, token, user: first });
    const fields = url.searchParams.get('fields') ?? '';
    const side = meta[host];
    if (second === 'photos') { call('photo'); if (meta.photos.answer) return answer(meta.photos.answer); const id = String(9000 + meta.photos.made.length); meta.photos.made.push(id); return send({ id }); }
    if (req.method === 'DELETE') { call('delete'); if (meta.photos.gone.includes(first) || meta.photos.stuck.includes(first)) return send({ error: { message: 'Unsupported delete request. Object does not exist', code: 100, error_subcode: 33 } }, 400); if (meta.photos.deleteFails) return send({ error: { message: 'no', code: 100 } }, 500); meta.photos.deleted.push(first); return send({ success: true }); }
    if (fields === 'images') { call('images'); if (meta.photos.gone.includes(first)) return send({ error: { message: 'Unsupported get request. Object does not exist', code: 100, error_subcode: 33 } }, 400); const [w, h] = meta.photos.size; return answer(meta.photos.sizeFails, { id: first, images: [{ width: 320, height: 400, source: 'https://pictures.example/small.jpg' }, { width: w, height: h, source: meta.photos.address ?? `https://pictures.example/${first}.jpg` }] }); }
    if (first === 'me') { call('me'); return send({ user_id: IG_LOGIN_ID }); }
    if (second === 'media_publish') {
      call('publish');
      const said = typeof side.publish === 'function' ? side.publish(side) : side.publish;
      if (said?.lost) { side.published = said.lost === 'made'; return req.socket.destroy(); }
      if (said) return answer(said);
      side.published = true;
      return send({ id: `${host}-media-1` });
    }
    if (second === 'media' && req.method === 'POST') { call('create'); const said = typeof side.create === 'function' ? side.create(body) : side.create ?? (host === 'ig' && !body.video_url && !body.image_url && body.media_type === 'REELS' ? URI_NEEDED : null); return answer(said, { id: `${host}-ctr-${meta.calls.length}` }); }
    if (second === 'media') { call('recent'); if (side.recentLate) { side.recentLate -= 1; return send({ data: [] }); } return answer((typeof side.recentFails === 'function' ? side.recentFails() : side.recentFails) ?? side.search, { data: side.recent ?? (side.published ? [{ id: `${host}-media-1`, caption: meta.caption, permalink: 'https://www.instagram.com/reel/DIRECT1/', timestamp: new Date().toISOString() }] : []) }); }
    if (second === 'content_publishing_limit') { call('quota'); return send({ data: [{ quota_usage: side.used ?? 0, config: { quota_total: 100 } }] }); }
    if (fields.includes('video_status')) { call('arrived'); return answer(meta.statusFails, { id: first, video_status: { uploading_phase: { status: meta.phase, bytes_transferred: meta.transferred === undefined ? meta.received : meta.transferred } } }); }
    if (fields.startsWith('status_code')) { call('status'); if (side.refused) return answer(side.refused); const code = side.published ? 'PUBLISHED' : side.status; return send({ status_code: code, status: side.detail ?? code }); }
    call('media');
    return answer(side.media, { id: first, permalink: 'https://www.instagram.com/reel/DIRECT1/', shortcode: 'DIRECT1', timestamp: new Date().toISOString() });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
server.unref();
const base = `http://127.0.0.1:${server.address().port}`;
Object.assign(process.env, { ASM_TEST_FB_GRAPH: `${base}/fb`, ASM_TEST_IG_GRAPH: `${base}/ig`, ASM_TEST_IG_RUPLOAD: `${base}/rup`, ASM_TEST_IG_POLL_MS: '5' });

// Imported only now: the platform modules read their addresses once, when they load.
export const { reelPost, postRow, jobsOf, captionOf, saveRaw, secrets, approveWithNewCover } = await import('./reel-publish-world.js');
const { publishPost } = await import('../src/publishing/publisher.js');
const { saveAccount } = await import('../src/publishing/oauth.js');
const { claimNext } = await import('../src/jobs/queue.js');

export const named = (name) => meta.calls.filter((c) => c.name === name);
export const calledOn = (host) => meta.calls.filter((c) => c.name?.startsWith(`${host}.`)).map((c) => c.name);

/** The two accounts as the app stores them when the direct way is possible; `patch` changes the Facebook row. */
export function connectDirect(db, patch = {}) {
  saveAccount(db, 'instagram', { status: 'connected', account_id: IG_LOGIN_ID, account_name: 'my_page', scopes: ['instagram_business_content_publish'] });
  saveAccount(db, 'facebook', { status: 'connected', account_id: PAGE, account_name: 'My Page', scopes: ['pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish'], details: { instagram: { id: IG_ID, username: 'My_Page' } }, ...patch });
}

/** A temporary link that counts how often it is opened. */
export function countingTunnel() {
  const tunnel = { opened: 0, open: 0, available: () => true, acquire: async () => { tunnel.opened += 1; tunnel.open += 1; return { origin: LINK, release: () => { tunnel.open -= 1; } }; } };
  return tunnel;
}

/** An approved video with an Instagram post waiting; the direct way is possible unless `account` says otherwise. */
export async function directPost(name, { account = {} } = {}) {
  resetMeta();
  const ctx = await reelPost(name);
  connectDirect(ctx.db, account);
  meta.caption = captionOf(ctx.db, ctx.postId);
  const render = ctx.db.get('SELECT * FROM renders WHERE id = ?', ctx.approval.render_id);
  ctx.size = fs.statSync(render.video_path).size;
  return { ...ctx, tunnel: countingTunnel(), logs: [] };
}

/** Run the next queued publish job of the post the way the worker does. */
export async function publishNow(ctx) {
  const job = claimNext(ctx.db, 'test-worker', 60_000, new Date(Date.now() + 86_400_000));
  if (job?.type !== 'publish.post') throw new Error(`Expected a publish job, got ${job?.type ?? 'none'}`);
  const outcome = await publishPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job, tunnel: ctx.tunnel, log: (m) => ctx.logs.push(m) }).then((result) => ({ result }), (error) => ({ error }));
  ctx.db.run("UPDATE jobs SET status = ? WHERE id = ? AND status = 'running'", outcome.error ? 'failed' : 'succeeded', job.id);
  return outcome;
}
export const sessionOf = (ctx) => JSON.parse(postRow(ctx.db, ctx.postId).upload_session_json ?? 'null');
