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
import { z } from 'zod';
import { sha256 } from '../core/util.js';

export const SHOT_SCHEMA = 'aipop.shot/1';
export const SHOT_ROUTES = Object.freeze(['3d-kit', 'stage-range', 'riso-still', 'riso-segment']);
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
