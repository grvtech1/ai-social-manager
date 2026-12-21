// The shot manifest `aipop.shot/1` (P06 contract A) and its reader. Pure: no file system, no database, no clock; every answer is frozen.
// tools/app/shot-manifest.mjs is the tools mirror (same names, same answers): test/fixtures/shot-manifest.vectors.json pins both.
//   canonicalJson(value) / shotDigest(value)   keys sorted at every level, no whitespace, UTF-8 (the form of content/timing-receipt.js, for any value) / its sha256 hex
//   opKeyOf({ contentId, versionId, lineId, textHash, masterSha256 })   sha256 of "promote|contentId|versionId|lineId|textHash|master.sha256"
//   readShot(manifest, ctx) -> frozen { verdict, reason }   the manifest read against the facts of the saved file and the line now
//     ctx = { contentId, textHash, secondsWanted, jobMode?, file: { where: 'ok'|'outside'|'missing', bytes, sha256, width, height, hasAudio, durationS } }
//     verdict 'verified' (reason null) | 'unverified' | 'stale' | 'gone', judged in this order, the first that fails answers:
//       schema -> unverified unknown_schema | other video -> unverified wrong_project | other words -> stale wrong_text | a job result that is not
//       `master` -> unverified proxy_not_master | file outside the uploads folder -> gone not_in_uploads, not there -> gone file_missing | other size ->
//       unverified wrong_size | other hash -> unverified digest_mismatch | not 1080x1920 or with audio or unknown -> unverified proxy_not_master |
//       voice length unknown -> unverified wrong_duration, more than one frame apart -> stale wrong_duration
//     Only the fields it judges are checked (the fixed literals of contract A, the ids it compares and the hash); the rest is the writer's (S4).
//   probeFacts(ffprobeJson) -> { width, height, hasAudio, durationS } of the file, all null when the probe says nothing usable
//   exactOf(meta) -> frozen { frames, fps, durationS } when `meta` (an asset's meta_json, text or parsed, or the asset row) holds a master manifest, else null
//   exactFor(meta, clipSeconds, beatSeconds) -> exactOf(meta) only when the file is the length of its beat to within one frame, else null
//   stemShaOf(meta) -> the 64-hex sound stem hash that manifest names, else null (the render's reading of a saved shot; the tools mirror does not carry them)
import { z } from 'zod';
import { sha256 } from '../core/util.js';

export const SHOT_SCHEMA = 'aipop.shot/1';
export const SHOT_ROUTES = Object.freeze(['3d-kit', 'stage-range', 'riso-still', 'riso-segment']);
/** The looks that can carry a saved shot, and the routes of the shots each one reads: a 3D line (the app's own shot, or a clip from one of his reels), a Paper drawing line (his own drawing). */
export const LOOK_ROUTES = Object.freeze({ '3d': Object.freeze(['3d-kit', 'stage-range']), riso: Object.freeze(['riso-still', 'riso-segment']) });
export const takesShot = (look) => Object.hasOwn(LOOK_ROUTES, look);
/** True when this saved shot is one the look reads. A 3D line reads every shot that is not a Paper route (a manifest of a route this build does not know is still judged, as unverified); Paper reads its two routes. */
export const fitsLook = (look, shot) => (look === 'riso' ? LOOK_ROUTES.riso.includes(shot?.origin?.route) : !LOOK_ROUTES.riso.includes(shot?.origin?.route));
const ONE_FRAME = 1 / 30 + 0.005; // one output frame plus the 0.01 s rounding of a length (three-d-rows.js)

const shotSchema = z.object({
  schema: z.literal(SHOT_SCHEMA),
  line: z.object({ contentId: z.string().min(1), textHash: z.string().min(1) }),
  master: z.object({
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().nonnegative(),
    fps: z.literal(30),
    width: z.literal(1080),
    height: z.literal(1920),
    firstPts: z.literal(0),
    hasAudio: z.literal(false),
  }),
  origin: z.object({ route: z.enum(SHOT_ROUTES), mode: z.literal('master') }),
  events: z.array(z.unknown()),
});

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export const shotDigest = (value) => sha256(canonicalJson(value));

export const opKeyOf = ({ contentId, versionId, lineId, textHash, masterSha256 }) => sha256(`promote|${contentId}|${versionId}|${lineId}|${textHash}|${masterSha256}`);

const answer = (verdict, reason = null) => Object.freeze({ verdict, reason });
const VERIFIED = answer('verified');

export function readShot(manifest, ctx) {
  const parsed = shotSchema.safeParse(manifest);
  if (!parsed.success) return answer('unverified', 'unknown_schema');
  const { line, master } = parsed.data;
  const now = ctx ?? {};
  const file = now.file ?? {};
  if (now.contentId !== line.contentId) return answer('unverified', 'wrong_project');
  if (now.textHash !== line.textHash) return answer('stale', 'wrong_text');
  if (now.jobMode != null && now.jobMode !== 'master') return answer('unverified', 'proxy_not_master');
  if (file.where === 'outside') return answer('gone', 'not_in_uploads');
  if (file.where !== 'ok') return answer('gone', 'file_missing');
  if (file.bytes !== master.bytes) return answer('unverified', 'wrong_size');
  if (file.sha256 !== master.sha256) return answer('unverified', 'digest_mismatch');
  if (file.width !== 1080 || file.height !== 1920 || file.hasAudio !== false) return answer('unverified', 'proxy_not_master');
  if (!Number.isFinite(now.secondsWanted) || !Number.isFinite(file.durationS)) return answer('unverified', 'wrong_duration');
  return Math.abs(file.durationS - now.secondsWanted) <= ONE_FRAME ? VERIFIED : answer('stale', 'wrong_duration');
}

// What the render reads from a saved shot (P07 S10). `meta` is an asset's `meta_json` (the text, or parsed) or the asset row itself.
// The reader's verdict (hash, size, the line) is Apply's work; the render only needs to know the file is a master manifest.
function shotOf(meta) {
  let value = meta;
  if (value && typeof value === 'object' && 'meta_json' in value) value = value.meta_json;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const shot = value?.shot;
  return shotSchema.safeParse(shot).success ? shot : null;
}

const positive = (n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);

/** A saved master is played exactly (never slowed, bounced or looped): frozen { frames, fps, durationS } (a length the manifest lacks is null), else null. */
export function exactOf(meta) {
  const shot = shotOf(meta);
  return shot ? Object.freeze({ frames: positive(shot.master.frames), fps: 30, durationS: positive(shot.master.durationS) }) : null;
}

/**
 * exactOf, but only for a master that is the length of its beat (the voice of its line, as rendered) to within one frame either way: a master
 * that is shorter or longer than that (a voice longer than the estimate Apply judged, an editor-trimmed copy) plays as an ordinary clip.
 */
export function exactFor(meta, clipSeconds, beatSeconds) {
  const known = [clipSeconds, beatSeconds].every((n) => Number.isFinite(n) && n > 0);
  return known && Math.abs(clipSeconds - beatSeconds) <= ONE_FRAME ? exactOf(meta) : null;
}

/** The sha256 (64 hex) of the sound stem the manifest names, else null. */
export function stemShaOf(meta) {
  const sha = shotOf(meta)?.sound?.stemSha256;
  return typeof sha === 'string' && /^[0-9a-f]{64}$/.test(sha) ? sha : null;
}

export function probeFacts(info) {
  const streams = Array.isArray(info?.streams) ? info.streams : [];
  const video = streams.find((s) => s?.codec_type === 'video');
  const seconds = Number(info?.format?.duration);
  return Object.freeze({
    width: Number.isInteger(video?.width) ? video.width : null,
    height: Number.isInteger(video?.height) ? video.height : null,
    hasAudio: video ? streams.some((s) => s?.codec_type === 'audio') : null,
    durationS: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
  });
}
