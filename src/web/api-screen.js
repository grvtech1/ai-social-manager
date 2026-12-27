// Screen tutorial API: read scan state, trigger a scan, toggle keep on privacy items.
//
// GET  /api/assets/:id/screen              → { state, screen, cleanUrl, stale, drawn, redraw: { video, again } }
// POST /api/assets/:id/screen/scan         → { queued, jobId }
// POST /api/assets/:id/screen/items/:iid   { keep: boolean, at } → { queued, jobId } | { unchanged }; 409 when `at` is
//                                          not the time of the look the list is from (a new look numbers them again)
//
// All laptop-only (phone.js PHONE_BLOCKED list blocks these writes).
import path from 'node:path';
import { paths } from '../config.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { isDrawn, screenMeta, screenRerenderTarget } from '../media/screen-analyze.js';
import { mediaUrl, ok, readJson } from './http.js';

// itemId: p followed by 1–4 digits (e.g. p1, p12, p1234).
const ITEM_ID_RE = /^p\d{1,4}$/;

// Keys that belong only to the internal analysis and must not leave the API.
const INTERNAL_SCREEN_KEYS = new Set(['blurs', 'opts']);
const INTERNAL_ITEM_KEYS = new Set(['keys']);

/** Strip internal fields from the screen meta before sending to the client. */
function publicScreen(sc, dataDir) {
  if (!sc) return null;
  const { blurs: _b, opts: _o, ...rest } = sc;
  const privacy = rest.privacy ? {
    ...rest.privacy,
    blurs: undefined, // drop blurs
    items: (rest.privacy.items ?? []).map((it) => {
      const { keys: _k, ...pub } = it;
      return pub;
    }),
  } : rest.privacy;
  // Remove undefined keys
  if (privacy && 'blurs' in privacy) delete privacy.blurs;
  return { ...rest, privacy };
}

/** The state of the most recent screen.analyze job for an asset. */
function jobState(db, assetId) {
  const job = db.get(
    "SELECT status FROM jobs WHERE type = 'screen.analyze' AND payload_json LIKE ? ORDER BY created_at DESC LIMIT 1",
    `%${assetId}%`
  );
  if (!job) return 'none';
  if (job.status === 'queued' || job.status === 'paused') return 'queued';
  if (job.status === 'running') return 'running';
  if (job.status === 'succeeded') return 'done';
  return 'failed';
}

export function registerScreen(router, ctx) {
  const { db, getSettings, log } = ctx;
  const dataDir = paths.data;

  // ---- GET /api/assets/:id/screen ------------------------------------------

  router.get('/api/assets/:id/screen', (req, res, params) => {
    const asset = db.get('SELECT * FROM assets WHERE id = ?', params.id);
    if (!asset || asset.kind !== 'screen_recording') throw notFound('Screen recording');

    const settings = getSettings();
    const meta = parseJson(asset.meta_json, {});
    const sc = meta.screen ?? null;

    // cleanUrl: only when a local file exists (not shipped)
    let cleanUrl = null;
    if (sc?.clean?.file && !sc.clean.shipped) {
      cleanUrl = mediaUrl(dataDir, sc.clean.file);
    }

    // idle.seconds = total seconds of idle/busy runs ≥ 1.2 s
    const idleSecs = sc?.activity
      ? sc.activity.reduce((s, [a, b, kind]) => (kind === 'idle' || kind === 'busy') && (b - a) >= 1.2 ? s + (b - a) : s, 0)
      : 0;

    // Build the public screen shape, excluding blurs/keys/opts and absolute paths.
    let publicSc = null;
    if (sc) {
      const privacy = {
        status: sc.privacy?.status,
        frames: sc.privacy?.frames,
        items: (sc.privacy?.items ?? []).map(({ id, kind, label, t0, t1, keep }) => ({ id, kind, label, t0, t1, keep })),
      };
      publicSc = {
        at: sc.at,
        video: sc.video,
        privacy,
        camera: sc.camera ? { stabilized: sc.camera.stabilized } : undefined,
        idle: { seconds: Math.round(idleSecs * 100) / 100 },
        clean: sc.clean ? { blurred: sc.clean.blurred, stabilized: sc.clean.stabilized } : null,
        // How many clicks the zoom can follow (the panel shows a count; positions stay on the server).
        cursor: sc.cursor ? { clicks: sc.cursor.clicks?.length ?? 0 } : null,
      };
    }

    // stale: the scan was made for another file or with other settings (a word added to "Always blur"), or its clean copy is gone.
    const stale = Boolean(sc) && screenMeta(asset, settings) === null;
    const { video, again } = screenRerenderTarget(db, params.id);
    // drawn: false = a choice of his is not in the hidden copy (it waits, or making it failed).
    ok(res, { state: jobState(db, params.id), screen: publicSc, cleanUrl, stale, drawn: !sc || isDrawn(sc), redraw: { video, again } });
  });

  // ---- POST /api/assets/:id/screen/scan ------------------------------------

  router.post('/api/assets/:id/screen/scan', async (req, res, params) => {
    const asset = db.get('SELECT * FROM assets WHERE id = ?', params.id);
    if (!asset || asset.kind !== 'screen_recording') throw notFound('Screen recording');

    const job = enqueue(db, {
      type: 'screen.analyze',
      payload: { assetId: params.id, force: true, rerender: true },
      idempotencyKey: `screen:${params.id}`,
      allowRepeat: true,
      maxAttempts: 2,
    });

    db.audit('owner', 'asset.screen_scan', params.id);
    log?.info?.(`screen: scan queued for ${params.id} (job ${job.id})`);
    ok(res, { queued: true, jobId: job.id });
  });

  // ---- POST /api/assets/:id/screen/items/:itemId ---------------------------

  router.post('/api/assets/:id/screen/items/:itemId', async (req, res, params) => {
    const { itemId } = params;

    // Validate itemId format.
    if (!ITEM_ID_RE.test(itemId)) throw invalid('Item id must be p followed by 1–4 digits (e.g. p1, p12)');

    // The body first: nothing is awaited between reading the record and writing it.
    const body = await readJson(req, 4096);
    if (!body || typeof body.keep !== 'boolean') throw invalid('"keep" must be a boolean');

    const asset = db.get('SELECT * FROM assets WHERE id = ?', params.id);
    if (!asset || asset.kind !== 'screen_recording') throw notFound('Screen recording');

    const meta = parseJson(asset.meta_json, {});
    const sc = meta.screen;
    if (!sc) throw notFound('Screen analysis');
    if (body.at !== sc.at) throw conflict('The recording was looked through again since this list was made. Read the new list, then choose.');

    const items = sc.privacy?.items ?? [];
    const item = items.find((it) => it.id === itemId);
    if (!item) throw notFound(`Privacy item ${itemId}`);

    // An item from a scan before values had their own key cannot be told apart from others: scan again first.
    if (!item.vk) throw invalid('Scan this recording again first, then choose');
    // Unchanged: the keep state is already as requested. "Not private" frees this value only (kind + vk), never
    // every value sharing its masked label.
    const keep = sc.keep ?? [];
    const sameValue = (k) => k.kind === item.kind && k.vk === item.vk;
    const alreadyKept = keep.some(sameValue);
    // Unchanged only when the drawn copy agrees too: a choice whose redraw failed is pressed again.
    if (body.keep === alreadyKept && Boolean(item.keep) === body.keep) {
      ok(res, { unchanged: true });
      return;
    }

    // Update the keep list (immutable: build a new array).
    const others = keep.filter((k) => !sameValue(k));
    const newKeep = body.keep ? [...others, { kind: item.kind, vk: item.vk }] : others;

    const updatedMeta = { ...meta, screen: { ...sc, keep: newKeep } };
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify(updatedMeta), params.id);
    db.audit('owner', 'asset.screen_keep', params.id);

    // Enqueue a reblur job so the clean file is re-generated without a full re-scan.
    const job = enqueue(db, {
      type: 'screen.analyze',
      payload: { assetId: params.id, reblur: true, rerender: true },
      idempotencyKey: `screen:keep:${params.id}:${itemId}`,
      allowRepeat: true,
      maxAttempts: 2,
    });

    log?.info?.(`screen: keep changed for ${params.id} item ${itemId} → ${body.keep} (job ${job.id})`);
    ok(res, { queued: true, jobId: job.id });
  });
}
