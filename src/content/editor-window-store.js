// Editor 2c: the one section preview kept per video — media/<id>/window-preview/<key>.mp4 with window.json beside it
// (its key, the requests it answers, where it sits in the clip). A new preview replaces the last only once it is
// made; a failed one leaves the last as it was. Answers name the file by its /files/ address, never by its folder.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { mediaUrl } from '../web/http.js';
import { insideDir } from '../core/safe-paths.js';
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';

const SIDECAR = 'window.json';
const KEY = /^[0-9a-f]{64}$/;
// The requests (start hints) one kept preview answers at once: a few, the newest last.
const MAX_REQUESTS = 20;

/** This video's preview folder (inside the media folder, or refused). */
export function windowDir(contentId) {
  const dir = path.join(paths.media, String(contentId), 'window-preview');
  if (!insideDir(paths.media, path.join(dir, 'x'))) throw invalid('This video cannot have a section preview');
  return dir;
}

function readSidecar(dir) {
  try {
    return parseJson(fs.readFileSync(path.join(dir, SIDECAR), 'utf8'), null);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function writeSidecar(dir, value) {
  const tmp = path.join(dir, `${SIDECAR}.part`);
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, path.join(dir, SIDECAR));
}

/** What a preview may say it shows differently from the full render (editor-window-preview.js). */
export const APPROXIMATE = Object.freeze(['layout of the first point']);

/** A number read back from window.json, or null. */
const num = (x) => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);

/** The kept preview { key, requestKeys, from, to, seconds, approximate, url }, or null (none, or its file is gone). */
export function readKept(contentId) {
  const dir = windowDir(contentId);
  const side = readSidecar(dir);
  if (!side || !KEY.test(String(side.key ?? ''))) return null;
  const file = path.join(dir, `${side.key}.mp4`);
  if (!fs.existsSync(file)) return null;
  const requestKeys = Array.isArray(side.requestKeys) ? side.requestKeys.filter((k) => KEY.test(String(k))) : [];
  const approximate = Array.isArray(side.approximate) ? side.approximate.filter((a) => APPROXIMATE.includes(a)) : [];
  return { key: side.key, requestKeys, from: num(side.from), to: num(side.to), seconds: num(side.seconds), approximate, url: mediaUrl(paths.data, file) };
}

const withRequest = (keys, requestKey) => [...keys.filter((k) => k !== requestKey), requestKey].slice(-MAX_REQUESTS);

/** The kept preview also answers `requestKey` from now on. */
export function rememberRequest(contentId, requestKey) {
  const dir = windowDir(contentId);
  const side = readSidecar(dir);
  if (!side) return;
  writeSidecar(dir, { ...side, requestKeys: withRequest(Array.isArray(side.requestKeys) ? side.requestKeys : [], requestKey) });
}

/**
 * Keep `file` (a finished preview) as the video's section preview under `key`, then drop the one it replaces.
 * Returns readKept().
 */
export function keepPreview(contentId, { key, requestKey, from, to, seconds, approximate = [], file }) {
  if (!KEY.test(String(key))) throw invalid('A section preview needs its key');
  const dir = windowDir(contentId);
  fs.mkdirSync(dir, { recursive: true });
  const kept = path.join(dir, `${key}.mp4`);
  fs.renameSync(file, kept);
  writeSidecar(dir, { key, requestKeys: [requestKey], from, to, seconds, approximate });
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.mp4') && name !== `${key}.mp4`) fs.rmSync(path.join(dir, name), { force: true });
  }
  return readKept(contentId);
}
