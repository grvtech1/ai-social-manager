// Import only inline provider bytes, or an explicitly owned gs:// prefix through an injected reader.
// Model-supplied HTTP URLs are never fetched. Originals and the generator's pixels/watermark are untouched.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { conflict, invalid } from '../../core/errors.js';
import { sha256, sha256File } from '../../core/util.js';
import { probeMp4 } from '../../media/ffmpeg.js';
import { paths } from '../../config.js';
import { insideDir } from '../../core/safe-paths.js';

const MAX_BYTES = 64 * 1024 ** 2;

async function exposeCompleteFile(from, to) {
  // Windows scanners can briefly keep a new MP4 open. Retrying the same owned rename never re-downloads it.
  for (let attempt = 0; ; attempt += 1) {
    try { fs.renameSync(from, to); return; } catch (err) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(err.code) || attempt >= 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt));
    }
  }
}

function noLinks(file) {
  let at = path.resolve(file);
  for (;;) {
    if (fs.existsSync(at) && fs.lstatSync(at).isSymbolicLink()) throw invalid('Veo derivatives cannot be written through a linked folder');
    const next = path.dirname(at);
    if (next === at) break;
    at = next;
  }
}

function inlineBytes(value, maxBytes) {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(maxBytes / 3) * 4
    || value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value)) throw invalid('The Veo MP4 is missing, oversized or incorrectly encoded');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > maxBytes || bytes.toString('base64') !== value) throw invalid('The Veo MP4 is oversized or incorrectly encoded');
  return bytes;
}

function completeMp4(bytes) {
  let offset = 0;
  const boxes = new Set();
  while (offset < bytes.length) {
    if (bytes.length - offset < 8) throw invalid('The Veo MP4 has a truncated container');
    let size = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (bytes.length - offset < 16) throw invalid('The Veo MP4 has a truncated container');
      const large = bytes.readBigUInt64BE(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('The Veo MP4 has an invalid container size');
      size = Number(large); header = 16;
    } else if (size === 0) size = bytes.length - offset;
    if (size < header || offset + size > bytes.length) throw invalid('The Veo MP4 is truncated or has an invalid container size');
    if (!offset && type !== 'ftyp') throw invalid('The Veo output does not have an MP4 file header');
    boxes.add(type); offset += size;
  }
  if (!boxes.has('moov') || !boxes.has('mdat')) throw invalid('The Veo MP4 is missing its media or index');
}

function frameRate(value) {
  const m = /^(\d+)\/(\d+)$/.exec(String(value ?? ''));
  if (!m || !Number(m[2])) return null;
  return { num: Number(m[1]), den: Number(m[2]) };
}

function checkedMetadata(p, intent) {
  const videos = (p?.streams ?? []).filter((x) => x.codec_type === 'video');
  if (videos.length !== 1 || !p.format?.format_name?.split(',').some((x) => x === 'mp4' || x === 'mov')) throw invalid('The Veo output is not a readable single-video MP4');
  const v = videos[0];
  const duration = Number(p.format.duration);
  if (!Number.isFinite(duration) || Math.abs(duration - intent.durationSeconds) > 0.35) throw invalid('The Veo clip duration does not cover its native shot');
  const expected = intent.aspectRatio === '9:16' ? 9 / 16 : 16 / 9;
  const short = intent.resolution === '1080p' ? 1080 : 720;
  if (!Number.isInteger(v.width) || !Number.isInteger(v.height) || Math.abs(v.width / v.height - expected) > 0.01
    || Math.min(v.width, v.height) !== short) throw invalid('The Veo clip dimensions do not match the authorized aspect ratio and resolution');
  const fps = frameRate(v.avg_frame_rate ?? v.r_frame_rate);
  if (!fps || Math.abs(fps.num / fps.den - 24) > 0.02) throw invalid('The Veo clip has an unexpected frame rate');
  return { duration, width: v.width, height: v.height, fps, hasAudio: (p.streams ?? []).some((x) => x.codec_type === 'audio') };
}

export function createVeoImporter({ outputRoot, probeMedia = probeMp4, maxBytes = MAX_BYTES,
  allowedStoragePrefixes = [], readOwnedObject } = {}) {
  if (typeof outputRoot !== 'string' || !path.isAbsolute(outputRoot) || !insideDir(paths.data, outputRoot)
    || !Number.isInteger(maxBytes) || maxBytes < 1024 || maxBytes > 128 * 1024 ** 2) throw invalid('Choose a bounded derivative folder inside this app data directory');
  const root = path.resolve(outputRoot);
  for (const prefix of allowedStoragePrefixes) if (!/^gs:\/\/[a-z0-9][a-z0-9._-]{1,221}\/[a-zA-Z0-9/_-]*\/$/.test(prefix)) throw invalid('Choose an owned storage prefix, including its final slash');

  return async function importVeoOutput({ attempt, video }) {
    if (!attempt || !/^veo_[a-zA-Z0-9_-]{1,80}$/.test(attempt.id) || !attempt.operationName || !attempt.intent) throw invalid('The Veo output needs its durable generation attempt');
    if (video?.mimeType !== 'video/mp4') throw invalid('The Veo output has an unexpected MIME type');
    let bytes;
    if (video.bytesBase64Encoded) {
      if (video.gcsUri || video.url || video.uri) throw invalid('The Veo output names conflicting sources');
      bytes = inlineBytes(video.bytesBase64Encoded, maxBytes);
    } else if (video.gcsUri) {
      const uri = video.gcsUri;
      if (typeof uri !== 'string' || !/^gs:\/\/[a-z0-9][a-z0-9._-]{1,221}\/[a-zA-Z0-9/_.-]+\.mp4$/.test(uri)
        || uri.split('/').some((p) => p === '..' || p === '.') || !allowedStoragePrefixes.some((prefix) => uri.startsWith(prefix))
        || typeof readOwnedObject !== 'function' || video.url || video.uri) throw invalid('The Veo output is not in an explicitly owned storage prefix');
      // Reader must enforce the same byte/time limits; the result is checked again before any write.
      const controller = new AbortController();
      let timer;
      try {
        bytes = await Promise.race([
          readOwnedObject(uri, { maxBytes, timeoutMs: 60_000, signal: controller.signal }),
          new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(invalid('The owned Veo output download timed out')); }, 60_000); }),
        ]);
      } finally { clearTimeout(timer); controller.abort(); }
      if (!Buffer.isBuffer(bytes) || bytes.length > maxBytes) throw invalid('The owned Veo output exceeds its download limit');
    } else throw invalid('Veo did not return an importable MP4; arbitrary video URLs are not accepted');
    if (bytes.length < 32 || bytes.toString('ascii', 4, 8) !== 'ftyp') throw invalid('The Veo output does not have an MP4 file header');
    completeMp4(bytes);
    const hash = sha256(bytes);
    const candidateId = `vcan_${sha256(attempt.id).slice(0, 24)}`;
    noLinks(root);
    fs.mkdirSync(root, { recursive: true });
    const dir = path.join(root, attempt.id);
    noLinks(dir);
    fs.mkdirSync(dir, { recursive: true });
    const final = path.join(dir, 'candidate.mp4');
    const pending = path.join(dir, `candidate-${crypto.randomBytes(8).toString('hex')}.partial.mp4`);
    noLinks(final);
    let file = pending;
    try {
      if (fs.existsSync(final)) {
        if (await sha256File(final) !== hash) throw conflict('This attempt already has a different imported output', 'Keep its evidence and reconcile the provider result.');
        file = final;
      } else fs.writeFileSync(pending, bytes, { flag: 'wx' });
      const media = checkedMetadata(await probeMedia(file), attempt.intent);
      if (file === pending) {
        // The durable import lease serializes this attempt across workers. Rename exposes only a complete, probed file.
        if (fs.existsSync(final)) {
          if (await sha256File(final) !== hash) throw conflict('A different Veo output was imported concurrently');
        } else await exposeCompleteFile(pending, final);
      }
      return { id: candidateId, attemptId: attempt.id, path: final, sha256: hash, ...media,
        status: 'needs-review', selected: false, generatedAudioMuted: true,
        label: 'AI-generated illustration', provider: 'google-cloud', model: attempt.intent.model,
        sourceRange: { in: 0, out: media.duration },
        provenance: { operationName: attempt.operationName, intentDigest: attempt.digest,
          promptHash: sha256(attempt.intent.prompt), references: attempt.intent.references.map(({ assetId, sha256: h }) => ({ assetId, sha256: h })),
          watermarkPreserved: true, disclosureRequired: true } };
    } finally {
      // Only this invocation's new partial is removed. Existing candidates and all source media remain intact.
      if (fs.existsSync(pending)) fs.unlinkSync(pending);
    }
  };
}
