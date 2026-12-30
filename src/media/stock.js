// Free stock video for the clip half (Pexels: free for commercial use on YouTube/Instagram; API
// users must show a prominent link to Pexels and credit videographers where feasible — the
// app adds "Stock video: Pexels (pexels.com) — names" to the descriptions).
// Results are looked up again by id on the server before download, so a browser can never
// make the app fetch an arbitrary URL.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { overAssetIds } from '../content/edit-inserts.js';
import { goneFrom, holdsHisWords, saidPackage } from '../content/his-words.js';
import { IntegrationError, MissingRequirementError, conflict, invalid } from '../core/errors.js';
import { keywords, newId, nowIso, sha256File, truncate } from '../core/util.js';
import { probe } from './ffmpeg.js';

const API = 'https://api.pexels.com/v1/videos';
const ALLOWED_FILE_HOSTS = /(^|\.)pexels\.com$/i;
// Scenes that carry the explanation keep their diagram; stock suits the mood-setting ones.
const AUTO_ROLES = new Set(['hook', 'context']);

async function api(apiKey, pathAndQuery, fetchImpl) {
  if (!apiKey) throw new MissingRequirementError('No Pexels API key', 'Get a free key at pexels.com/api and paste it in Setup → Secrets → Pexels API key.');
  let res;
  try {
    res = await fetchImpl(`${API}${pathAndQuery}`, { headers: { Authorization: apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    throw new IntegrationError(`Pexels request failed: ${String(err.message).split(apiKey).join('[key]')}`, { retryable: true });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new IntegrationError(`Pexels: ${String(body?.error ?? `HTTP ${res.status}`).slice(0, 160)}`, {
      retryable: res.status === 429 || res.status >= 500,
      hint: res.status === 401 ? 'The Pexels key was rejected — check it in Setup → Secrets.' : res.status === 429 ? 'Pexels allows 200 requests per hour; try again later.' : null,
    });
  }
  return body;
}

/** Smallest MP4 that is at least 720 px on its short side (enough for a 1080-wide half). */
export function bestFile(video) {
  const files = (video.video_files ?? []).filter((f) => f.file_type === 'video/mp4' && f.link && f.width && f.height);
  const ok = files.filter((f) => Math.min(f.width, f.height) >= 720).sort((a, b) => a.width * a.height - b.width * b.height);
  return ok[0] ?? files.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
}

const summarise = (v) => ({
  id: String(v.id),
  pageUrl: v.url,
  image: v.image,
  duration: v.duration,
  width: v.width,
  height: v.height,
  author: v.user?.name ?? 'Pexels contributor',
  authorUrl: v.user?.url ?? null,
  file: bestFile(v),
});

export async function searchStock({ apiKey, query, orientation = 'portrait', perPage = 12, fetchImpl = (...a) => fetch(...a) }) {
  const q = String(query ?? '').trim().slice(0, 100);
  if (q.length < 2) throw invalid('Type what the clip should show, e.g. "student laptop night"');
  const body = await api(apiKey, `/search?query=${encodeURIComponent(q)}&orientation=${orientation}&per_page=${Math.min(30, perPage)}&size=medium`, fetchImpl);
  return (body.videos ?? []).map(summarise).filter((v) => v.file);
}

/** Look a video up by id (server side) and download its best file once. Returns the asset row. */
export async function downloadStock({ db, settings, apiKey, videoId, contentId = null, fetchImpl = (...a) => fetch(...a) }) {
  if (!/^\d{1,15}$/.test(String(videoId))) throw invalid('Unknown stock video');
  const name = `pexels-${videoId}.mp4`;
  const existing = db.get("SELECT * FROM assets WHERE kind = 'stock_video' AND original_name = ? ORDER BY created_at DESC LIMIT 1", name);
  if (existing && fs.existsSync(existing.path)) return existing;
  const video = summarise(await api(apiKey, `/videos/${videoId}`, fetchImpl));
  if (!video.file) throw new IntegrationError('This stock video has no usable MP4 file');
  const maxBytes = settings.stock.maxClipMB * 1024 * 1024;
  const dir = path.join(paths.uploads, 'stock');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  // A unique temp file per download: two picks of the same clip can never corrupt each other.
  const tmp = path.join(dir, `${name}.${newId('dl')}.part`);
  let durationS = 0;
  try {
    const res = await fetchAllowed(video.file.link, fetchImpl);
    if (!res.ok || !res.body) throw new IntegrationError(`Download failed (HTTP ${res.status})`, { retryable: true });
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new IntegrationError(`Clip is larger than ${settings.stock.maxClipMB} MB`, { hint: 'Pick a shorter clip, or raise the limit in Setup.' });
    let size = 0;
    const out = fs.createWriteStream(tmp, { flags: 'wx' });
    try {
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > maxBytes) throw new IntegrationError(`Clip is larger than ${settings.stock.maxClipMB} MB`);
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      }
      await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    } catch (err) {
      out.destroy();
      throw err;
    }
    // Only a real MP4 reaches FFmpeg (no playlists or other demuxer tricks).
    if (!isMp4(tmp)) throw new IntegrationError('The downloaded file is not an MP4 video');
    durationS = Number((await probe(tmp)).format?.duration);
    const raced = db.get("SELECT * FROM assets WHERE kind = 'stock_video' AND original_name = ? ORDER BY created_at DESC LIMIT 1", name);
    if (raced && fs.existsSync(raced.path)) return raced;
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  const id = newId('ast');
  // The length is kept: a clip without one cannot be said to fit in the place of a missing one.
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'stock_video', ?, ?, ?, 'pexels', ?, ?, 'licensed', ?, '["youtube","instagram"]', 0, 1, 0, ?, ?, ?)`,
    id, file, name, await sha256File(file), 'Pexels License — free to use and modify; no endorsement implied; people not shown in a bad light',
    truncate(`Video by ${video.author} on Pexels`, 200), truncate(video.pageUrl ?? '', 300), contentId, nowIso(),
    JSON.stringify(Number.isFinite(durationS) && durationS > 0 ? { durationS } : {})
  );
  return db.get('SELECT * FROM assets WHERE id = ?', id);
}

/** Follow redirects by hand, re-checking https + the Pexels host allow-list on every hop. */
async function fetchAllowed(link, fetchImpl, hops = 5) {
  let current = link;
  for (let i = 0; i <= hops; i += 1) {
    const url = new URL(current);
    if (url.protocol !== 'https:' || !ALLOWED_FILE_HOSTS.test(url.hostname)) throw new IntegrationError(`Refusing to download from ${url.hostname}`);
    const res = await fetchImpl(url.toString(), { redirect: 'manual', signal: AbortSignal.timeout(180_000) });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new IntegrationError('Redirect without a location');
      await res.body?.cancel?.();
      current = new URL(next, url).toString();
      continue;
    }
    return res;
  }
  throw new IntegrationError('Too many redirects');
}

function isMp4(file) {
  const fd = fs.openSync(file, 'r');
  const b = Buffer.alloc(12);
  fs.readSync(fd, b, 0, 12, 0);
  fs.closeSync(fd);
  return ['ftyp', 'moov', 'wide', 'mdat', 'free'].includes(b.toString('latin1', 4, 8));
}

/**
 * A search phrase for a scene: its on-screen words first, then the narration. `isGone`: what he left out, which may also be written on the screen. Put
 * together the words may say it again: then without the screen, then without the name of the video, and else none.
 */
function sceneQuery(scene, pkg, isGone) {
  const v = scene.visual;
  const onScreen = [v.headline, v.heading, v.label, ...(v.items ?? []), ...(v.steps ?? [])].filter((text) => text && !isGone(text)).join(' ');
  const topic = isGone(pkg.topic.title) ? [] : keywords(pkg.topic.title).slice(0, 1);
  const phrase = (shown, name) => {
    const words = keywords(`${shown} ${scene.narration}`).filter((w) => w.length > 2 && !/^(ai|you|your|this|that|with)$/.test(w));
    return [...new Set([...words.slice(0, 3), ...name])].slice(0, 4).join(' ');
  };
  return [phrase(onScreen, topic), phrase('', topic), phrase('', [])].find((text) => !isGone(text)) ?? '';
}

/**
 * The words the search box of each scene opens with. A search goes out of this PC: in a video made of his recording the text, the titles on it and
 * often its name are what he said, so the app makes no search words of them, and he types what the clip should show. In a video from a script: never
 * of a sentence he left out, and none at all when the app is not sure which those are.
 */
export function suggestedQueries(db, contentId, pkg) {
  const none = pkg.scenes.map(() => '');
  if (holdsHisWords(db, contentId)) return none;
  try {
    const isGone = goneFrom(db, contentId, pkg);
    return saidPackage(db, contentId, pkg).scenes.map((scene) => sceneQuery(scene, pkg, isGone));
  } catch (err) {
    if (err?.code !== 'words_unsure') throw err;
    return none;
  }
}

export function assertMayAutoPick(db, contentId) {
  if (holdsHisWords(db, contentId)) throw conflict('This video is made of your recording, so the app does not search for stock clips by itself', 'Nothing was sent to Pexels. Press "Find stock…" on a point and type what the clip should show.');
}

/** Credit line for the descriptions from the stock assets a package uses: clips behind a line, and Pexels files shown as a line or over his words. */
export function stockCredit(db, pkg) {
  const fromPexels = (id) => db.get("SELECT 1 AS yes FROM assets WHERE id = ? AND origin = 'pexels'", id);
  const ids = pkg.scenes.flatMap((s) => [
    s.broll?.kind === 'stock' ? s.broll.assetId : null,
    s.visual?.type === 'media' && fromPexels(s.visual.assetId) ? s.visual.assetId : null,
  ]).concat(overAssetIds(pkg).filter(fromPexels)).filter(Boolean);
  if (!ids.length) return null;
  const names = [...new Set(ids.map((id) => db.get('SELECT attribution FROM assets WHERE id = ?', id)?.attribution).filter(Boolean).map((a) => a.replace(/^Video by /, '').replace(/ on Pexels$/, '')))];
  return truncate(`Pexels (pexels.com)${names.length ? ` — ${names.join(', ')}` : ''}`, 200);
}

/** Pick a different, relevant stock clip for each mood-setting scene that has none yet. */
export async function autoPickStock({ db, settings, apiKey, pkg, contentId, fetchImpl, log = () => {} }) {
  assertMayAutoPick(db, contentId);
  const picks = {};
  // Pexels video ids already in this video (asset names are "pexels-<id>.mp4").
  const used = new Set(pkg.scenes.map((s) => (s.broll?.assetId ? db.get('SELECT original_name FROM assets WHERE id = ?', s.broll.assetId)?.original_name : null)).filter(Boolean).map((n) => n.replace(/^pexels-|\.mp4$/g, '')));
  // Never with a sentence of the script that he left out.
  const said = saidPackage(db, contentId, pkg);
  const isGone = goneFrom(db, contentId, pkg);
  for (const [i, scene] of pkg.scenes.entries()) {
    if (!AUTO_ROLES.has(scene.role) || scene.visual.type === 'media' || scene.broll) continue;
    const query = sceneQuery(said.scenes[i], pkg, isGone);
    if (!query) continue;
    const results = await searchStock({ apiKey, query, orientation: settings.stock.orientation, perPage: 8, fetchImpl });
    const choice = results.find((r) => !used.has(r.id) && r.duration >= 3);
    if (!choice) {
      log(`no stock clip found for "${query}"`);
      continue;
    }
    const asset = await downloadStock({ db, settings, apiKey, videoId: choice.id, contentId, fetchImpl });
    used.add(choice.id);
    picks[scene.id] = asset.id;
    log(`scene ${scene.id}: "${query}" → Pexels ${choice.id} by ${choice.author}`);
  }
  return picks;
}
