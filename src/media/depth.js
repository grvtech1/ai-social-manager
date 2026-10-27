// Polish + depth (editor plan Phase 3.2, review 104's deeper look): his own room softly out of focus behind him, a
// touch darker and cooler, so he stands out from it as with a camera focused on his face; him on top with his light
// polish (look.js). Nothing is generated or replaced: the room is his own, only blurred, and his face gets the polish
// alone (the "Look" rule in CLAUDE.md). Background blur is one of the effects YouTube lists as needing no disclosure.
//
// His matte comes from the studio's cut-out (matte.js cutOut: MODNet on this PC, the full-resolution RVM in the cloud
// render), and the clip is cached with the studio clips under their one budget. The room is blurred normalised,
// blur(room x sure) / blur(sure), where "sure" is the room for certain: the finished matte at most ROOM_ALPHA there,
// and a few pixels clear of him (his soft outline, in the matte and in the camera's own picture, mixes him into the
// wall). It is an average of the room alone, so his darker outline does not smear into the wall as a shadow round
// him: on a test clip the wall beside him came out 5.5 levels darker with a plain blur, 0.4 with this
// (AI-PopUp-work/rechecks/depth/halo-check.mjs). Where no room is near (inside him, or a patch the matte is unsure of)
// the plain blur fills in; without it such a patch turned black. The weighting is done at full size, the blur at a
// quarter (it is blurred anyway: 16x fewer pixels). On his 6 Oct take the matte took ~3.4 s and the rest ~4 s per
// second of video (depth-probe.mjs there). A real lens blurs before the sensor, so its out-of-focus room still has the
// camera's grain: a fine grain goes back on the blurred room (without it the room looks pasted in, and its smooth
// gradients band in the published encode).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { ffmpeg } from './ffmpeg.js';
import { cutOut, cutOutInput, edgeFor, edgesFor, matteEngine, MATTE_SUFFIX, pruneStudioCache, shownSize } from './matte.js';
import { INTERMEDIATE_CRF } from './split.js';
import { IntegrationError } from '../core/errors.js';
import { canonicalJson, sha256, sha256File } from '../core/util.js';

// Part of the render fingerprint and of the cache key: a changed recipe makes the clip again.
export const DEPTH_VERSION = 1;
// The blur (sigma in pixels of a 1920-high picture), the room's shade (x0.93: 7% darker), its cooler white balance
// (red and blue gains: on his 6 Oct wall what the probe's mid-tone balance gave, and the same at every brightness;
// the mid-tone balance did nothing to a light wall) and the grain put back on it (the studio's grain for a photo
// backdrop, matte.js).
export const DEPTH = Object.freeze({ blur: 5, shade: 0.93, cool: Object.freeze({ r: 0.99, b: 1.012 }), grain: 5 });
// The room for certain: the finished matte at most this (of 255; a hazy matte's faint room still counts), then this
// many pixels of a 1920-high picture clear of him.
const ROOM_ALPHA = 24;
const ROOM_CLEAR = 3;
// How much of the room's own average is used, from the blurred weight B (0-255) at a pixel: none under 2 (no room
// near), all from 16 up; the plain blur makes up the rest.
const TRUST = 'if(gt(val,2),min(255,(val-2)*18),0)';
const FPS = 30; // as the studio clips (matte.js)
// Depth is made for a short video's clip (his videos run up to 3 minutes): a longer clip would hold the laptop for an
// hour or more on every render, so it keeps the light polish instead, and QC says why.
export const DEPTH_MAX_SECONDS = 300;

/** Everything that shapes a cached depth clip: the recording, the look measured on it, the recipe and the cut-out. */
export const depthCacheInput = (videoHash, look, engine = 'modnet') => ({ kind: 'depth', videoHash, look, room: DEPTH, version: DEPTH_VERSION, ...cutOutInput(engine) });
export const depthCacheKey = (videoHash, look, engine = 'modnet') => sha256(canonicalJson(depthCacheInput(videoHash, look, engine))).slice(0, 32);

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * The filter graph for a W×H clip (inputs: 0 = the clip, 1 = its matte): the room blurred, shaded, cooled and grained;
 * him, polished by `look`, laid over it through the matte, finished as the studio finishes it (`edge`). `keepMatte`
 * also gives the finished matte as [mo].
 */
export function depthGraph({ W, H, edge, look, keepMatte = false }) {
  const { erode, cut, gain, blur } = edge;
  const [w, h] = [even(W / 4), even(H / 4)];
  const sigma = ((DEPTH.blur * H) / 1920 / 4).toFixed(3);
  const clear = Math.max(1, Math.round((ROOM_CLEAR * H) / 1920));
  const times = (k = 1) => (DEPTH.shade * k).toFixed(4);
  const shade = `lutrgb=r='val*${times(DEPTH.cool.r)}':g='val*${times()}':b='val*${times(DEPTH.cool.b)}'`;
  const small = `scale=${w}:${h}:flags=area,gblur=sigma=${sigma}`;
  return [
    `[1:v]${'erosion,'.repeat(erode)}scale=${W}:${H}:flags=bicubic,framerate=fps=${FPS},lut=y='clip((val-${cut})*${gain},0,255)',gblur=sigma=${blur},format=gray,split=${keepMatte ? '3[ma][mw][mo]' : '2[ma][mw]'}`,
    // The room for certain (255) and the rest (0): the same weights for the room and for its divisor.
    `[mw]lut=y='if(gt(val,${ROOM_ALPHA}),0,255)'${',erosion'.repeat(clear)},format=gbrp,split=2[wa][wb]`,
    `[0:v]scale=${W}:${H}:out_color_matrix=bt709:out_range=tv,format=yuv444p,setsar=1,fps=${FPS},settb=1/${FPS},setpts=N,split=2[r0][f0]`,
    '[r0]scale=in_color_matrix=bt709:in_range=tv:out_range=full,format=gbrp,split=2[rf][rp]',
    `[rf][wa]blend=all_mode=multiply,${small}[rb]`,
    `[rp]${small}[rplain]`,
    `[wb]${small},split=2[wq][wt]`,
    `[rb][wq]blend=all_expr='if(gt(B,2),min(255,A*255/B),A)'[rn]`,
    `[wt]lutrgb=r='${TRUST}':g='${TRUST}':b='${TRUST}'[trust]`,
    `[rplain][rn][trust]maskedmerge,${shade}[rs]`,
    `[rs]scale=${W}:${H}:flags=bicubic:out_color_matrix=bt709:out_range=tv,format=yuv444p,noise=c0s=${DEPTH.grain}:c0f=t+u[bg]`,
    // Him with his polish, in studio range as the presenter encode applies it.
    `[f0]${look},scale=out_color_matrix=bt709:out_range=tv,format=yuv444p[fp]`,
    '[fp][ma]alphamerge[fg]',
    '[bg][fg]overlay=0:0:format=yuv444:shortest=1,format=yuv420p[v]',
  ].join(';');
}

/**
 * His clip with the room out of focus, through his matte (`edge`: the studio's finish for it): same size, 30 fps, the
 * sound kept. `matteOut`: the finished matte too, frame for frame with the clip (text can then sit behind him).
 */
export async function composeDepth({ dir, video, matte, out, look, edge = 'normal', engine = 'modnet', matteOut = null }) {
  const { info, v, W, H } = await shownSize(video);
  if (['smpte2084', 'arib-std-b67'].includes(v.color_transfer)) throw new IntegrationError('Depth needs an SDR recording', { hint: 'Export an SDR version of this HDR clip, or choose the light polish.' });
  const edges = edgesFor(engine);
  const seconds = Number(info.format?.duration);
  const timed = Number.isFinite(seconds) && seconds > 0;
  const t = timed ? ['-t', seconds.toFixed(3)] : [];
  // ~4.7 s of work per second of clip on the laptop: room for three times that, never under 30 minutes.
  const timeoutMs = Math.max(30 * 60_000, timed ? Math.round(seconds * 15_000) : 0);
  // This stage runs before the presenter's normal encoder budget and also writes a matte.
  // Unbounded decoder/filter/two-encoder pools can exhaust the laptop's commit memory even
  // with only one job running. Keep the same full-size recipe and CRFs with bounded pools.
  await ffmpeg(['-threads', '2', '-i', video, '-threads', '2', '-i', matte, '-filter_complex_threads', '2', '-filter_complex', depthGraph({ W, H, edge: edges[edge] ?? edges.normal, look, keepMatte: Boolean(matteOut) }), '-map', '[v]', '-map', '0:a?',
    '-c:v', 'libx264', '-threads', '2', '-preset', 'superfast', '-crf', String(INTERMEDIATE_CRF), '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'copy', '-shortest', ...t, out,
    ...(matteOut ? ['-map', '[mo]', '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'superfast', '-crf', '10', '-pix_fmt', 'gray', ...t, matteOut] : [])], { cwd: dir, timeoutMs });
  return out;
}

/**
 * His clip with the room out of focus and the polish (`look`, the filter measured on this clip) on him, cached by the
 * clip's content and that look: a re-render with the same cuts reuses it, and a cached clip needs no model. Returns the
 * clip's path (its finished matte beside it, studioMatteOf), or null when the model is missing and may not be
 * downloaded here: the video then keeps the light polish alone.
 */
export async function depthClip({ dir, video, look, log = () => {} }) {
  if (!look) throw new TypeError('depthClip needs the look measured on the clip');
  const cacheDir = path.join(paths.data, 'cache', 'studio');
  fs.mkdirSync(cacheDir, { recursive: true });
  const hash = await sha256File(video);
  const cachedFor = (engine) => path.join(cacheDir, `${depthCacheKey(hash, look, engine)}.mp4`);
  const ready = cachedFor(matteEngine());
  if (fs.existsSync(ready)) {
    log('depth: reusing the out-of-focus room made earlier for this clip');
    try {
      fs.utimesSync(ready, new Date(), new Date()); // "last used" decides which clips the cache gives up first
    } catch (err) {
      log(`depth cache: could not mark the clip as used (${String(err.message).slice(0, 120)})`, null, 'warn');
    }
    return ready;
  }
  const seconds = Number((await shownSize(video)).info.format?.duration);
  if (seconds > DEPTH_MAX_SECONDS) throw new IntegrationError(`depth is for clips up to ${DEPTH_MAX_SECONDS / 60} minutes, this one runs ${(seconds / 60).toFixed(1)}`, { hint: 'Choose the light polish for a long video.' });
  const matte = path.join(dir, 'depth_matte.mkv');
  const started = Date.now();
  let made = null;
  try {
    const cut = await cutOut({ video, out: matte, label: 'depth', log });
    if (!cut) return null;
    const cached = cachedFor(cut.engine);
    const tmp = `${cached.slice(0, -'.mp4'.length)}.part.mp4`;
    const tmpMatte = `${tmp}${MATTE_SUFFIX}`;
    try {
      const edge = edgeFor(cut.r);
      if (edge !== 'normal') log(`depth: the room behind you is bright (${cut.r.roomLuma} against ${cut.r.youLuma}), edge trimmed further in`);
      await composeDepth({ dir, video, matte, out: tmp, look, edge, engine: cut.engine, matteOut: tmpMatte });
      // The notes and the matte go in before the clip: a clip in the cache always has both beside it.
      fs.writeFileSync(`${cached}.json`, JSON.stringify({ kind: 'depth', depth: DEPTH_VERSION, youLuma: cut.r.youLuma ?? null, roomLuma: cut.r.roomLuma ?? null, edge, cutout: cut.engine }));
      fs.renameSync(tmpMatte, cached + MATTE_SUFFIX);
      fs.renameSync(tmp, cached);
      made = { cached, frames: cut.r.frames ?? null };
    } finally {
      fs.rmSync(tmp, { force: true });
      fs.rmSync(tmpMatte, { force: true });
      // A clip that did not make it into the cache leaves no notes or matte of its own there.
      if (!fs.existsSync(cached)) for (const f of [`${cached}.json`, cached + MATTE_SUFFIX]) fs.rmSync(f, { force: true });
    }
  } finally {
    fs.rmSync(matte, { force: true });
  }
  log(`depth: ${made.frames ?? 'all'} frames cut out, your room softly out of focus behind you, in ${Math.round((Date.now() - started) / 1000)}s`);
  // Housekeeping only: a failure here must not cost the render it follows.
  try {
    const pruned = pruneStudioCache(cacheDir);
    if (pruned.removed) log(`studio cache: removed ${pruned.removed} older clip(s), ${Math.round(pruned.freedBytes / 1e6)} MB freed`);
  } catch (err) {
    log(`studio cache: clean-up skipped (${String(err.message).slice(0, 120)})`, null, 'warn');
  }
  return made.cached;
}
