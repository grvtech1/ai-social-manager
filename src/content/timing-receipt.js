// The timing receipt (Slice 1A): it binds a final MP4 (sha256) to the exact timeline that cut was made on, with a render identity.
// timingCanonical / timingSha256 / verifyReceipt are the app's copy of AI-PopUp-work/tools/app/timing-receipt.mjs (the app cannot
// import the tools repo). The canonical form v1 is byte-identical in Stage core/receipt.js, reels/engine/timing_receipt.py, the
// tools and here: test/timing-receipt.test.js pins the shared known-answer vector. Change all four together or none.
//   JSON, keys sorted, no whitespace, UTF-8 (non-ASCII not escaped), every time in whole microseconds = floor(seconds * 1e6 + 0.5),
//   scenes in timeline order named by the receipt's IDs:
//   {"captions":[{"endUs","startUs","words":[{"startUs","text"}]}],"durationUs","fps","scenes":[{"endUs","id","startUs"}],"v":1}
import crypto from 'node:crypto';

const us = (seconds) => Math.floor(seconds * 1e6 + 0.5);

export function timingCanonical({ fps, durationS, scenes, captions }, sceneIds) {
  return JSON.stringify({
    captions: captions.map((c) => ({ endUs: us(c.end), startUs: us(c.start), words: c.words.map((w) => ({ startUs: us(w.start), text: w.text })) })),
    durationUs: us(durationS),
    fps,
    scenes: scenes.map((s, i) => ({ endUs: us(s.end), id: sceneIds[i], startUs: us(s.start) })),
    v: 1,
  });
}

export const timingSha256 = (timeline, sceneIds) => crypto.createHash('sha256').update(timingCanonical(timeline, sceneIds), 'utf8').digest('hex');

/** timeline: { fps, durationS, scenes, captions, receipt }; videoSha: the hash of the MP4. Throws on any mismatch; returns a copy of the receipt. */
export function verifyReceipt(timeline, videoSha) {
  const r = timeline.receipt;
  const reject = (why) => { throw new Error(`render receipt: ${why}`); };
  if (!r || typeof r !== 'object' || r.receiptVersion !== 1) reject('expected receiptVersion 1');
  if (r.gatesFailed === true) reject('the last full run failed its gates; fix the reel and re-run check.mjs --full until it passes');
  if (r.receiptError !== undefined) reject(`the passing run could not write its receipt (${r.receiptError}); re-run check.mjs --full`);
  if (r.videoSha256 !== videoSha) reject('it was made for a different MP4 (the file changed after the render, or this is another cut\'s receipt)');
  if (typeof r.renderId !== 'string' || !r.renderId) reject('no render identity (renderId)');
  if (r.fps !== timeline.fps) reject('its fps differs from the timeline');
  if (r.range !== null) reject('range must be null (a finished-reel receipt binds the whole file)');
  const ids = r.sceneIds;
  if (!Array.isArray(ids) || ids.length !== timeline.scenes.length || ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    reject('scene mapping missing or incomplete (one distinct shot ID per scene, in timeline order)');
  }
  if (timingSha256(timeline, ids) !== r.timelineSha256) {
    reject('the timeline differs from the cut it was made for (edited after the render, another cut\'s timeline, or scenes mapped in another order)');
  }
  return { receiptVersion: 1, videoSha256: r.videoSha256, timelineSha256: r.timelineSha256, renderId: r.renderId, fps: r.fps, range: null, sceneIds: [...ids] };
}

/**
 * The timeline a filed render's receipt was made on, from its stored timings, or null when it has no receipt. A native 3D render
 * keeps it whole (engineTimeline: the engine's segments); a Stage import keeps the cut's scenes in timings.scenes and the rest in importTimeline.
 */
export function receiptTimeline(timings) {
  if (!timings?.timingReceipt) return null;
  if (timings.engineTimeline) {
    const { fps, durationS, scenes, captions } = timings.engineTimeline;
    return { fps, durationS, scenes, captions };
  }
  const t = timings.importTimeline ?? {};
  return { fps: t.fps, durationS: t.durationS, scenes: timings.scenes ?? [], captions: t.captions ?? [] };
}

/** Re-check a filed render's receipt against the MP4 hash: { ok, receipt } (receipt null = a legacy render without one) or { ok: false, why }. */
export function verifyRenderReceipt(timings, videoSha) {
  const timeline = receiptTimeline(timings);
  if (!timeline) return { ok: true, receipt: null };
  try {
    return { ok: true, receipt: verifyReceipt({ ...timeline, receipt: timings.timingReceipt }, videoSha) };
  } catch (err) {
    return { ok: false, why: err.message };
  }
}
