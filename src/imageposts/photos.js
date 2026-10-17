// Real photos for image posts from Wikimedia Commons (17 Oct, his ask: "better visuals, real pictures"): free licences
// only, with the credit line each licence asks for. All network calls go through the injected fetchImpl, so tests never
// touch the network. Security review (17 Oct) rules: Wikimedia's own hosts only, https, no other port, on every hop;
// a strict licence allow-list checked against its licence link; credits that pass the slide rules; downloads that can
// never crash the app or be left behind half-written; a picture cache that only ever deletes its own files.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { paths } from '../config.js';
import { IntegrationError, invalid, conflict } from '../core/errors.js';
import { htmlToText, newId, nowIso, sha256File } from '../core/util.js';
import { slideLineOk } from './spec.js';

// Wikimedia asks every client for a User-Agent that says who is asking (their bot policy): the public channel only.
export const PHOTO_USER_AGENT = 'AIPopUpSocialManager/1.0 (local app of the AI PopUp channel; https://www.youtube.com/@aipop_up)';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';

// Hosts for thumbs and description pages; downloads only from the two file servers.
const WIKIMEDIA_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org', 'commons.wikimedia.org']);
const DOWNLOAD_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
// The renderer's limits for a picture (src/imageposts/media.js) and the shapes a slide can show well.
const MAX_SIDE = 8000;
const MAX_PIXELS = 40e6;
const MAX_ASPECT = 3;
const MIN_LONG_SIDE = 1080;

// Valid file title: "File:" prefix, then up to 240 chars without special chars, ending .jpg/.jpeg/.png
const TITLE_RE = /^File:[^\n\r#<>[\]{}|]{1,240}\.(jpe?g|png)$/i;
const THUMB_NAME = /^[0-9a-f]{64}\.(jpg|png)$/;
// Characters a slide refuses that HTML text can still carry: C1 controls, zero-width and direction overrides, non-characters.
const HIDDEN = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩﻿￾￿]/g;

/** At most n characters, never cutting an emoji or other pair in half. */
function cut(text, n) {
  const chars = Array.from(String(text ?? ''));
  return chars.length <= n ? chars.join('') : `${chars.slice(0, Math.max(1, n - 1)).join('')}…`;
}

/** An https link on one of `hosts`, on the standard port. */
function onHosts(link, hosts) {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && !u.port && hosts.has(u.hostname);
  } catch {
    return false;
  }
}

// Read the first 16 bytes of a file and return 'jpeg', 'png', or null.
// Inlined from web/http.js sniffMedia to avoid loading the HTTP server framework here.
function sniffType(file) {
  const fd = fs.openSync(file, 'r');
  const b = Buffer.alloc(16);
  try {
    fs.readSync(fd, b, 0, 16, 0);
  } finally {
    fs.closeSync(fd); // always: on Windows an open handle would also block deleting the temp file
  }
  if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  return null;
}

// ── allowedLicense ────────────────────────────────────────────────────────────

// The exact licence names a post may use (a page's licence text is edited by anyone on Commons: anything else, or any
// extra word, is refused) and the licence link each must point to when the page gives one.
const LICENCES = [
  { name: /^cc0(?: 1\.0)?(?: universal)?$/, link: /^https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/?/ },
  { name: /^(?:public domain|pd|pd-[a-z0-9][a-z0-9.-]{0,30}|no restrictions)$/, link: null },
  // (4.0 has no country versions; 1.0-3.0 may name one, never "nc", "nd" or "sa", which read as other licences)
  { name: /^cc by(?:-sa)? (?:4\.0|[1-3]\.[05](?: (?!nc$|nd$|sa$)(?:[a-z]{2}|igo|scotland))?)$/, link: /^https:\/\/creativecommons\.org\/licenses\/by(?:-sa)?\/[1-4]\.[05]\/?/ },
];

/** True only for licences that permit reuse on social media with credit (and, when given, a matching licence link). */
export function allowedLicense(shortName, { nonFree = false, url = '' } = {}) {
  if (nonFree) return false;
  const s = String(shortName ?? '').trim().toLowerCase();
  const rule = LICENCES.find((l) => l.name.test(s));
  if (!rule) return false;
  // (Commons writes these links with http, https or none: "//creativecommons.org/…")
  const link = String(url ?? '').trim().replace(/^\/\//, 'https://').replace(/^http:/i, 'https:');
  // A public-domain mark may link anywhere (or nowhere); a CC licence must link to that licence, if it links at all.
  return !link || !rule.link || rule.link.test(link);
}

// ── plainArtist ───────────────────────────────────────────────────────────────

/** Strip HTML tags and decode entities from an artist field; return '' if the result is a URL. */
export function plainArtist(html) {
  if (!html) return '';
  // htmlToText handles tag stripping, entity decoding, and whitespace collapsing.
  const text = cut(htmlToText(String(html), 200).replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim(), 60);
  if (!text) return '';
  // A URL is not a useful author name — the credit line must not contain links.
  if (/^https?:\/\//i.test(text) || /^www\./i.test(text)) return '';
  return text;
}

// ── creditLine ────────────────────────────────────────────────────────────────

// What a slide's credit may not carry (src/imageposts/spec.js slideLine): emoji, a web address.
const CREDIT_JUNK = /\p{Extended_Pictographic}|(https?:\/\/|www\.)\S*|\b[\w-]+\.(com|net|org|io|ai|in|co|app|dev|xyz|info|me|ly|gg|site|online|shop|link|top|biz|us|uk)\/\S*/giu;
const tidy = (s) => String(s ?? '').replace(HIDDEN, ' ').replace(CREDIT_JUNK, ' ').replace(/\s+/g, ' ').replace(/^[\s,;:()-]+|[\s,;:(-]+$/g, '').trim();

/** The credit line the licence asks for, at most 90 characters (an author's emoji or web address left out). */
export function creditLine({ artist: rawArtist, license: rawLicense }) {
  const artist = tidy(rawArtist);
  const license = cut(tidy(rawLicense), 30);
  if (!artist) return `Photo: Wikimedia Commons, ${license}`;
  const tail = `, ${license} · Wikimedia Commons`;
  // Shorten only the artist — the licence must stay readable.
  return `Photo: ${cut(artist, Math.max(1, 90 - 'Photo: '.length - tail.length))}${tail}`;
}

// ── Commons API helpers ───────────────────────────────────────────────────────

function extractAuthor(meta) {
  const artistName = plainArtist(meta.Artist?.value ?? '');
  const creditText = plainArtist(meta.Credit?.value ?? '');
  // "Own work" is not a real author; skip it.
  return artistName || (/^own work$/i.test(creditText) ? '' : creditText);
}

/** A shape a slide shows well and the renderer can open: not a long strip, not too big a picture. */
function sizeOk(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (Math.max(w, h) < MIN_LONG_SIDE) return false;
  return Math.max(w, h) / Math.max(1, Math.min(w, h)) <= MAX_ASPECT;
}

function filterPage(page) {
  const info = page.imageinfo?.[0];
  if (!info) return false;
  if (!['image/jpeg', 'image/png'].includes(info.mime)) return false;
  if (!sizeOk(info.width, info.height)) return false;
  const meta = info.extmetadata ?? {};
  const license = meta.LicenseShortName?.value ?? '';
  const nonFree = meta.NonFree?.value === 'true';
  if (!allowedLicense(license, { nonFree, url: meta.LicenseUrl?.value ?? '' })) return false;
  const artist = extractAuthor(meta);
  if (!artist) return false;
  // Both thumbUrl and page must live on Wikimedia's own hosts, https on the standard port.
  if (!onHosts(info.thumburl, WIKIMEDIA_HOSTS) || !onHosts(info.descriptionurl, WIKIMEDIA_HOSTS)) return false;
  // A credit the slide rules would refuse is never offered.
  return slideLineOk(creditLine({ artist, license }), 90);
}

function shapePage(page) {
  const info = page.imageinfo[0];
  const meta = info.extmetadata ?? {};
  const license = meta.LicenseShortName?.value ?? '';
  const artist = extractAuthor(meta);
  return {
    title: page.title,
    page: info.descriptionurl,
    thumbUrl: info.thumburl,
    width: info.width,
    height: info.height,
    mime: info.mime,
    license,
    licenseUrl: meta.LicenseUrl?.value ?? '',
    artist,
    credit: creditLine({ artist, license }),
    description: cut(htmlToText(meta.ImageDescription?.value ?? '', 300).replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim(), 140),
    restrictions: cut(String(meta.Restrictions?.value ?? '').replace(HIDDEN, ' ').trim(), 80),
  };
}

async function commonsGet(params, fetchImpl) {
  const url = `${COMMONS_API}?${params}`;
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { 'User-Agent': PHOTO_USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new IntegrationError(`Wikimedia Commons request failed: ${err.message}`, { retryable: true });
  }
  if (!res.ok) {
    throw new IntegrationError(`Wikimedia Commons: HTTP ${res.status}`, {
      retryable: res.status === 429 || res.status >= 500,
    });
  }
  return res.json().catch(() => {
    throw new IntegrationError('Wikimedia Commons returned unexpected data', { retryable: true });
  });
}

const META_FILTER = 'LicenseShortName|UsageTerms|AttributionRequired|LicenseUrl|Artist|Credit|ImageDescription|DateTimeOriginal|NonFree|Restrictions';

// ── searchCommonsPhotos ───────────────────────────────────────────────────────

/**
 * Search Wikimedia Commons for freely-licensed photos. Returns at most `limit` results,
 * sorted best first, each with a ready-to-use credit line.
 */
export async function searchCommonsPhotos({ query, limit = 12, thumbWidth = 330, fetchImpl = fetch }) {
  const q = String(query ?? '').trim().slice(0, 100);
  if (q.length < 2) throw invalid('Type what the photo should show, e.g. "Tesla Roadster"');

  // Ask for more than needed because filters will remove some results.
  const ask = Math.min(limit * 3, 50);
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `${q} filetype:bitmap`,
    gsrlimit: String(ask),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: String(thumbWidth),
    iiextmetadatafilter: META_FILTER,
  });

  const body = await commonsGet(params, fetchImpl);
  const pages = body?.query?.pages ?? [];

  return pages
    .filter(filterPage)
    .sort((a, b) => (a.index ?? 999) - (b.index ?? 999))
    .slice(0, limit)
    .map(shapePage);
}

// ── commonsPhoto ──────────────────────────────────────────────────────────────

/**
 * Fetch metadata for one file from Commons, re-validating everything server-side.
 * Returns null when the file is missing or does not pass the licence/author filters.
 */
export async function commonsPhoto({ title, width = 1920, fetchImpl = fetch }) {
  if (!TITLE_RE.test(title)) throw invalid(`Invalid Wikimedia Commons file title: must start with "File:" and end with .jpg or .png`);

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    titles: title,
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: String(width),
    iiextmetadatafilter: META_FILTER,
  });

  const body = await commonsGet(params, fetchImpl);
  const pages = body?.query?.pages ?? [];
  const page = pages[0];
  if (!page || page.missing) return null;
  if (!filterPage(page)) return null;

  const info = page.imageinfo[0];
  // Wikimedia's own resized copy when the original is wider than asked (or too big for the renderer); the original
  // only when it is small enough to use as it is.
  const small = (info.width ?? 0) < width && Math.max(info.width, info.height) <= MAX_SIDE && info.width * info.height <= MAX_PIXELS;
  const imageUrl = small ? info.url : info.thumburl;
  if (!onHosts(imageUrl, DOWNLOAD_HOSTS)) return null;

  return { ...shapePage(page), imageUrl };
}

// ── downloadPhoto ─────────────────────────────────────────────────────────────

/** Bytes pass until `maxBytes`; then the download stops with a plain error. */
function byteCap(maxBytes) {
  let size = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length;
      if (size > maxBytes) done(new IntegrationError(`The photo is larger than ${Math.round(maxBytes / 1e6)} MB`));
      else done(null, chunk);
    },
  });
}

/** Follow redirects manually, refusing any hop that leaves the Wikimedia download hosts; stream into `tmpFile`. */
async function fetchWithRedirects(startUrl, fetchImpl, maxBytes, tmpFile, timeoutMs) {
  let current = startUrl;
  for (let hop = 0; hop <= 5; hop += 1) {
    const parsed = new URL(current);
    if (!onHosts(parsed.toString(), DOWNLOAD_HOSTS)) {
      throw new IntegrationError(`Refusing to download from ${parsed.hostname}`);
    }

    // Wikimedia's file servers also ask for a User-Agent that says who is asking (else they may answer 403).
    const res = await fetchImpl(parsed.toString(), { redirect: 'manual', headers: { 'User-Agent': PHOTO_USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });

    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new IntegrationError('Redirect without a location');
      await res.body?.cancel?.();
      current = new URL(next, parsed).toString();
      continue;
    }

    if (!res.ok || !res.body) {
      throw new IntegrationError(`Download failed (HTTP ${res.status})`, { retryable: res.status >= 500 });
    }

    const cl = Number(res.headers.get('content-length') ?? 0);
    if (cl > maxBytes) {
      await res.body?.cancel?.();
      throw new IntegrationError(`The photo is larger than ${Math.round(maxBytes / 1e6)} MB`);
    }

    // pipeline: an error on any side (the network, the size cap, the disk: full, locked) ends the download with that
    // error instead of an unhandled stream error that would stop the whole app; the file handle is closed either way.
    const out = fs.createWriteStream(tmpFile, { flags: 'wx' });
    try {
      await pipeline(Readable.fromWeb(res.body), byteCap(maxBytes), out);
    } finally {
      if (!out.closed) await new Promise((resolve) => { out.once('close', resolve); out.destroy(); });
    }
    return;
  }
  throw new IntegrationError('Too many redirects');
}

/**
 * Download a photo from a Wikimedia host to `dest`.
 * Uses a unique .part file while streaming; the .part is always cleaned up.
 */
export async function downloadPhoto({ url, dest, maxBytes = 15_000_000, fetchImpl = fetch, timeoutMs = 180_000 }) {
  const tmp = `${dest}.${newId('dl')}.part`;
  try {
    await fetchWithRedirects(url, fetchImpl, maxBytes, tmp, timeoutMs);
    const type = sniffType(tmp);
    if (type !== 'jpeg' && type !== 'png') {
      throw new IntegrationError('The download is not a JPEG or PNG picture');
    }
    const { size: bytes } = fs.statSync(tmp);
    fs.renameSync(tmp, dest);
    return { file: dest, type, bytes };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ── withLocalThumbs ───────────────────────────────────────────────────────────

/** Run at most `concurrency` async tasks at a time. */
async function withConcurrency(tasks, concurrency) {
  const out = new Array(tasks.length).fill(null);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      // eslint-disable-next-line no-await-in-loop
      out[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  return out;
}

function thumbCacheName(url, type) {
  const hash = crypto.createHash('sha256').update(url).digest('hex');
  return `${hash}.${type === 'png' ? 'png' : 'jpg'}`;
}

/**
 * Keep the newest `keep` copies. Only this cache's own files are ever deleted (a regular file named like a copy, or a
 * temp file older than an hour), and nothing at all when the folder itself is a link (a junction to another folder).
 */
function pruneDir(dir, keep) {
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return;
    const hourAgo = Date.now() - 3600_000;
    const entries = fs.readdirSync(dir)
      .map((name) => {
        try {
          const file = path.join(dir, name);
          const st = fs.lstatSync(file);
          if (!st.isFile()) return null;
          const stalePart = name.endsWith('.part') && st.mtimeMs < hourAgo;
          return THUMB_NAME.test(name) || stalePart ? { file, mtime: st.mtimeMs, stalePart } : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const copies = entries.filter((e) => !e.stalePart).sort((a, b) => b.mtime - a.mtime); // newest first
    for (const { file } of [...entries.filter((e) => e.stalePart), ...copies.slice(keep)]) fs.rmSync(file, { force: true });
  } catch { /* dir gone or unreadable — not fatal */ }
}

/**
 * Add `thumbFile` (local cached path or null) to each result.
 * Downloads at most 4 at a time; one failure never fails the whole set.
 * The copies live under data/media: the dashboard serves only media/, exports/ and uploads/ (src/server.js).
 */
export async function withLocalThumbs(
  results,
  { dir = path.join(paths.media, 'photo-search'), fetchImpl = fetch, keep = 300 } = {}
) {
  if (!results.length) return [];
  fs.mkdirSync(dir, { recursive: true });

  const withFiles = await withConcurrency(
    results.map((r) => async () => {
      // A copy made earlier, whichever type it turned out to be (its time refreshed, so pruning keeps what is shown).
      const asJpg = path.join(dir, thumbCacheName(r.thumbUrl, 'jpeg'));
      const asPng = path.join(dir, thumbCacheName(r.thumbUrl, 'png'));
      const ready = [asJpg, asPng].find((f) => fs.existsSync(f));
      if (ready) {
        try {
          const now = new Date();
          fs.utimesSync(ready, now, now);
        } catch { /* a copy in use is still a copy */ }
        return { ...r, thumbFile: ready };
      }
      // The extension from the metadata first; the file's own bytes decide (the server sends the type by extension).
      const guess = r.mime === 'image/png' ? asPng : asJpg;
      try {
        const { type } = await downloadPhoto({ url: r.thumbUrl, dest: guess, maxBytes: 2_000_000, fetchImpl, timeoutMs: 15_000 });
        const right = type === 'png' ? asPng : asJpg;
        if (right !== guess) fs.renameSync(guess, right);
        return { ...r, thumbFile: right };
      } catch {
        return { ...r, thumbFile: null };
      }
    }),
    4
  );

  pruneDir(dir, keep);
  return withFiles;
}

// ── addCommonsPhoto ───────────────────────────────────────────────────────────

/**
 * Add a Wikimedia Commons photo as an asset. Re-validates everything server-side.
 * Returns the asset row plus `credit` (the credit line the licence requires) and `reused` (the same file was added
 * before, so nothing was downloaded now).
 */
export async function addCommonsPhoto(db, { title, fetchImpl = fetch, width = 1920 }) {
  const photo = await commonsPhoto({ title, width, fetchImpl });
  if (!photo) {
    throw conflict(
      'This photo cannot be used',
      'It is gone from Wikimedia Commons, its licence does not allow reuse, or its size or shape does not fit a slide.'
    );
  }
  const credit = creditLine({ artist: photo.artist, license: photo.license });

  // Reuse an existing asset if we already have the file on disk.
  const existing = db.get(
    "SELECT * FROM assets WHERE kind = 'image' AND origin = 'wikimedia' AND original_name = ? ORDER BY created_at DESC LIMIT 1",
    title
  );
  if (existing && fs.existsSync(existing.path)) return { ...existing, credit, reused: true };

  // Download the image to a new unique file.
  const id = newId('ast');
  const ext = photo.mime === 'image/png' ? 'png' : 'jpg';
  const filePath = path.join(paths.uploads, `${id}.${ext}`);
  fs.mkdirSync(paths.uploads, { recursive: true });

  await downloadPhoto({ url: photo.imageUrl, dest: filePath, fetchImpl });

  const sha256 = await sha256File(filePath);
  const rightsNote = cut(`${photo.page}${photo.restrictions ? ` · restrictions: ${photo.restrictions}` : ''}`, 300);

  db.run(
    `INSERT INTO assets
       (id, kind, path, original_name, sha256, origin, license, attribution,
        usage_rights, rights_note, platforms_allowed_json, voice_consent,
        illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'image', ?, ?, ?, 'wikimedia', ?, ?, 'cc', ?,
             '["youtube","instagram"]', 0, 0, 0, NULL, ?, ?)`,
    id,
    filePath,
    title.slice(0, 240),
    sha256,
    photo.license,
    credit,
    rightsNote,
    nowIso(),
    JSON.stringify({
      source: 'wikimedia',
      page: photo.page,
      artist: photo.artist,
      licenseUrl: photo.licenseUrl,
      width: photo.width,
      height: photo.height,
    })
  );

  db.audit('owner', 'asset.photo', id, { title, license: photo.license });

  const row = db.get('SELECT * FROM assets WHERE id = ?', id);
  return { ...row, credit, reused: false };
}

/** A photo this request brought that ended up unused (the post refused it): its file and row go, nothing else. */
export function removePhotoAsset(db, asset) {
  if (!asset?.id || asset.reused || asset.origin !== 'wikimedia') return;
  const inUploads = path.resolve(String(asset.path ?? '')).startsWith(path.resolve(paths.uploads) + path.sep);
  if (inUploads) fs.rmSync(asset.path, { force: true });
  db.run("DELETE FROM assets WHERE id = ? AND origin = 'wikimedia'", asset.id);
}
