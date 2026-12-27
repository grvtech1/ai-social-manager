// Split-screen video: one continuous presenter strip on top (your photo with gentle motion and
// a live voice waveform, or your camera / AI-avatar clip cropped to your face) and the clip
// half below (stock clip, screen recording, or the scene's animated visual), stacked into the
// 1080×1920 master before captions and the progress bar are burned in.
import fs from 'node:fs';
import path from 'node:path';
import { BT709, HDR, readColours, TO_BT709, toneMap } from './encoder.js';
import { ffmpeg, probe } from './ffmpeg.js';
import { escXml, FACE_FEATHER, svgToPng } from './slides.js';
import { lookFilter, measureLook } from './look.js';
import { bounceForRender, MAX_BOUNCE_S } from './bounce.js';
import { styleOfSettings } from './card-style.js';

const FPS = 30;

/**
 * Build the ffmpeg filter-complex source string for a sequence overlay input.
 *
 * M3 / golden: sequences WITHOUT a `frames` field (beats, pop-ups, motion cards) produce
 * exactly the same string as the original formula — no tpad regression.
 * Sequences WITH `frames` (move sequences) add tpad=stop_mode=clone so the shorter PNG set
 * (span_frames + 1 hold) extends to the overlay's end time without writing hold-copy PNGs.
 *
 * Exported so the golden regression test can verify byte-identical output for existing overlays.
 *
 * @param {{ sequence: { frames?: number }, start: number, end: number }} o  overlay spec
 * @param {number} inputIdx  ffmpeg input stream index for this overlay
 * @param {number} fps       frames per second (normally 30)
 * @returns {string}
 */
export function sequenceFilterStr(o, inputIdx, fps) {
  const writtenDur = o.sequence.frames != null
    ? o.sequence.frames / fps
    : (o.end - o.start);
  const holdSec = Math.max(0, (o.end - o.start) - writtenDur);
  const tpadFilter = holdSec > 0.001
    ? `tpad=stop_mode=clone:stop_duration=${holdSec.toFixed(3)},`
    : '';
  return `[${inputIdx}:v]format=rgba,${tpadFilter}setpts=N/${fps}/TB+${o.start.toFixed(3)}/TB`;
}
// Every intermediate encode (presenter, compose, scenes, studio) is encoded again later: crf 12, not 16 (Phase 3.3a,
// VMAF against review 104's lossless base: with the medium crf 18 final it scores 85.4 vs 84.8; files a little larger,
// deleted after the render; AI-PopUp-work/rechecks/encode-chain/).
export const INTERMEDIATE_CRF = 12;
export const SEG = ['-c:v', 'libx264', '-preset', 'superfast', '-crf', String(INTERMEDIATE_CRF), '-r', String(FPS), '-g', String(FPS / 2), '-bf', '2', '-pix_fmt', 'yuv420p', '-an'];
const even = (n) => Math.round(n / 2) * 2;
const hex = (c) => `0x${c.slice(1)}`;

/**
 * A small label pill shown on AI footage ("AI avatar" on avatar clips, "AI-generated" on AI
 * B-roll), in addition to the platform labels. Returns { file, w, h }.
 */
export function labelTagPng(dir, settings, label, name) {
  const style = styleOfSettings(settings);
  const w = Math.round(label.length * 17 + 64);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="60"><rect width="${w}" height="60" rx="30" fill="${style.ink}" fill-opacity="0.72"/><text x="${w / 2}" y="40" font-family="Inter" font-size="28" font-weight="700" fill="#ffffff" text-anchor="middle">${escXml(label)}</text></svg>`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, svgToPng(svg));
  return { file, w, h: 60 };
}
const avatarTagPng = (dir, settings) => labelTagPng(dir, settings, 'AI avatar', 'tag_avatar.png').file;

/** Fill W×H (cover), cropping around `focus` of the source height (0.5 = centre). */
export const coverCrop = (w, h, focus) => `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})/2:(ih-${h})*${focus.toFixed(3)}`;

// The face centre lands at FACE_AT of the presenter height — below the platform's top buttons.
export const FACE_AT = 0.56;
/** Fill W×H and place the face centre (faceY of the source height) at `at` of the frame. */
const faceCrop = (w, h, faceY, at = FACE_AT) => `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})/2:'max(0\\,min(ih-${h}\\,ih*${faceY.toFixed(3)}-${Math.round(h * at)}))'`;

/**
 * The push-down of a face that sits high (`place` from facePlacement), done inside the studio
 * instead: how far to move you down in the clip's own pixels (`ih` tall), and where your face
 * centre then is (0–1 of the clip height).
 */
/**
 * His look for a camera clip (src/media/look.js): the face (at `faceY` of the clip's height, where the video frames
 * it from) and the wall measured on the clip as recorded, and the filters fitted to them. { filter, face, background }.
 */
export async function presenterLook({ dir, sourceFile, faceY, total }) {
  const { iw, ih } = await displaySize(sourceFile);
  const frameFilter = `${await toSdr(sourceFile)}scale=out_range=tv`;
  const measured = await measureLook({ file: sourceFile, frameFilter, w: iw, h: ih, faceY, duration: total, cwd: dir });
  // No frame measured (a clip too short, frames that would not decode): the clip stays as recorded, not half-polished.
  if (!Number.isFinite(measured.face)) throw new Error('no frame of the clip could be measured');
  return { ...measured, filter: lookFilter(measured) };
}

/** The filters that bring an HDR clip into BT.709 light before anything else reads it; none for any other. */
async function toSdr(file) {
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  return HDR.has(v?.color_transfer) ? `${toneMap(v)},` : '';
}

export function studioLift(place, ih, faceY) {
  const lift = Math.round(place.shift / place.scale / 2) * 2;
  return { lift, faceY: lift ? faceY + lift / ih : faceY };
}

/**
 * Your presenter track: the photo with gentle motion, or the camera / avatar clip cropped to your
 * face. `cutTimes`: where the jump cuts fall (the punch-in alternates on them too). `alpha`: the
 * file is your matte, and goes through exactly the same crop and zooms (kept as exact grey), so it
 * lines up with the picture frame for frame.
 */
export async function encodePresenter({ dir, settings, pkg, asset, sourceFile = null, total, narrationWav, frame, sceneStarts = [], cutTimes = [], faceAt = FACE_AT, shift = 0, faceY: faceAtY = null, out: outName = 'presenter.mp4', alpha = false, look = null }) {
  const out = path.join(dir, outName);
  const mode = pkg.presenter.mode;
  // `faceY`: where the face is in `sourceFile` when that differs from the package (moved in the studio).
  const faceY = faceAtY ?? pkg.presenter.focusY ?? settings.presenter.focusY;
  const w = 1080;
  const h = frame.presH;
  const frames = Math.max(1, Math.round(total * FPS));
  const dur = total.toFixed(3);
  // You below the clip (split order "clipTop"): the bottom of your part is under the platform's caption and buttons.
  const below = frame.order === 'clipTop';
  if (mode === 'photo') {
    // Slow push-in on the photo (4 %), plus a waveform of the narration so it reads as speech (not when you are
    // below the clip: the bottom of your part is under the platform's caption, the top under the seam caption).
    const bigW = even(w * 1.1);
    const bigH = even(h * 1.1);
    const zoom = `[0:v]${faceCrop(bigW, bigH, faceY, faceAt)},setsar=1,zoompan=z='1+0.04*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${w}x${h}:fps=${FPS},format=yuv420p[p]`;
    const waveOn = settings.presenter.speakingIndicator && !below;
    const wave = waveOn
      ? `;[1:a]aresample=48000,showwaves=s=560x90:mode=cline:rate=${FPS}:colors=${hex(settings.brand.colors.accent)}:scale=sqrt,colorkey=0x000000:0.2:0.1[wv];[p][wv]overlay=(W-w)/2:H-h-26:shortest=1,${TO_BT709},${BT709}[v]`
      : `;[p]${TO_BT709},${BT709}[v]`;
    const audioIn = waveOn ? ['-i', narrationWav] : [];
    await ffmpeg(['-loop', '1', '-framerate', String(FPS), '-t', dur, '-i', asset.path, ...audioIn, '-filter_complex', zoom + wave, '-map', '[v]', ...SEG, '-t', dur, out], { cwd: dir, timeoutMs: 20 * 60_000 });
    return out;
  }
  // Camera or AI-avatar clip (already jump-cut when pauses were trimmed): crop to the face,
  // hold the last frame if it is a little short, and punch in on every other point — the
  // classic talking-head edit that hides cuts and keeps the eye moving. The face is placed at
  // faceAt of the height (pushed down or cropped), so the punch-in grows around that point.
  const src = sourceFile ?? asset.path;
  const sdr = alpha ? '' : await toSdr(src);
  const punch = settings.presenter.jumpZoom ? jumpZoom(w, h, punchBoundaries(sceneStarts, cutTimes), total, Math.round(faceAt * h)) : '';
  // Phone clips are often full-range: convert to standard range before the cards go on top (a
  // matte keeps its exact 0–255). His look (src/media/look.js), when chosen, polishes the picture in this same
  // pass, never the matte.
  const polish = look && !alpha ? `,${look}` : '';
  const hold = `${alpha ? 'format=gray,' : 'scale=out_range=tv,'}setsar=1,fps=${FPS},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${dur}${polish}`;
  const inputs = ['-i', src];
  let graph;
  if (shift) {
    // Face too high for the cards: push the picture down; the gap on top is a blurred, darker
    // copy of the frame, blended in through a feathered edge.
    const mask = path.join(dir, 'face_mask.png');
    fs.writeFileSync(mask, svgToPng(featherMaskSvg(w, h - shift)));
    inputs.push('-framerate', String(FPS), '-i', path.basename(mask));
    graph = `[0:v]${sdr}scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})/2:0,${hold},split=2[f][g];`
      + `[g]scale=${w / 10}:${h / 10},boxblur=6:2,scale=${w}:${h},eq=brightness=-0.1:saturation=0.85[bg];`
      + `[1:v]format=gray,loop=loop=${frames - 1}:size=1:start=0,setpts=N/${FPS}/TB[m];`
      + `[f]crop=${w}:${h - shift}:0:0,format=rgba[fc];[fc][m]alphamerge[fg];`
      + `[bg][fg]overlay=0:${shift}:shortest=1${punch},format=yuv420p`;
  } else {
    graph = `[0:v]${sdr}${faceCrop(w, h, faceY, faceAt)},${hold}${punch},format=${alpha ? 'gray' : 'yuv420p'}`;
  }
  if (mode === 'avatar' && !alpha) {
    const tag = avatarTagPng(dir, settings);
    // Under the platform's top icons on top; just under the seam caption when you are below the clip.
    const y = below ? 96 : Math.min(h - 80, settings.production.safeArea.top + 24);
    const tagInput = shift ? 2 : 1; // after the clip (0) and, when pushed down, the mask (1)
    inputs.push('-i', tag);
    graph += `[c];[c][${tagInput}:v]overlay=${settings.production.safeArea.left}:${y},format=yuv420p`;
  }
  const seg = alpha ? [...SEG.filter((x) => x !== 'yuv420p' && x !== '-pix_fmt'), '-pix_fmt', 'gray'] : SEG;
  const tagged = alpha ? graph : `${graph},${TO_BT709},${BT709}`;
  await ffmpeg([...inputs, '-filter_complex', `${tagged}[v]`, '-map', '[v]', ...seg, '-t', dur, out], { cwd: dir, timeoutMs: 20 * 60_000 });
  return out;
}

/** The picture size as shown: phone clips are often stored sideways with a rotation flag. */
export async function displaySize(file) {
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  const rot = Number(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0);
  return Math.abs(rot) % 180 === 90 ? { iw: v.height, ih: v.width } : { iw: v.width, ih: v.height };
}

/** White (keep) with a soft fade over the top edge, as the alpha of the pushed-down picture. */
function featherMaskSvg(w, h) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>`
    + `<rect width="${w}" height="${h}" fill="#fff"/><rect width="${w}" height="${FACE_FEATHER}" fill="url(#g)"/></svg>`;
}

export const MIN_SHOT = 1.4; // seconds: a new point without a jump cut waits at least this long for its change
const CUT_SHOT = 0.8; // seconds: a jump cut may change sooner, the picture jumps there anyway

/**
 * Where the picture alternates between normal and punched in: every jump cut (the zoom hides it, the way an editor
 * would), never two within CUT_SHOT; then every new point that is MIN_SHOT away from every change. A cut wins.
 */
export function punchBoundaries(sceneStarts, cutTimes = []) {
  const sorted = (times) => times.map((t) => Math.round(t * 1000) / 1000).sort((a, b) => a - b);
  const [starts, cuts] = [sorted(sceneStarts), sorted(cutTimes)];
  const first = sorted([...starts, ...cuts]).slice(0, 1);
  const jumps = cuts.reduce((kept, t) => (t - kept.at(-1) >= CUT_SHOT ? [...kept, t] : kept), first);
  return sorted(starts.reduce((kept, t) => (kept.every((k) => Math.abs(t - k) >= MIN_SHOT) ? [...kept, t] : kept), jumps));
}

// The punch-in on every other shot. 7 % read as a glitch ("the subject stutters", in two
// reviews); 12 % reads as a deliberate reframe.
export const JUMP_ZOOM = 0.12;

/** The stretches [from, to] the punch-in zooms: every other shot. */
export function punchRanges(boundaries, total) {
  const ranges = [];
  for (let i = 1; i < boundaries.length; i += 2) ranges.push([boundaries[i], boundaries[i + 1] ?? total]);
  return ranges;
}

/**
 * Punch in JUMP_ZOOM during every other shot (time-based), around the face: centred across and
 * at `cy` (the face's height in the picture) down, so your face grows in place instead of sliding
 * down under the captions. A fixed-size zoomed copy is cut in over the picture for those shots; a
 * scale whose size changed mid-stream left crop's centre at its first-frame value, and the zoom
 * grew from the top-left corner.
 */
export function jumpZoom(w, h, sceneStarts, total, cy = h / 2) {
  const ranges = punchRanges(sceneStarts, total);
  if (!ranges.length) return '';
  const on = ranges.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+');
  const zw = Math.round((w * (1 + JUMP_ZOOM)) / 2) * 2;
  const zh = Math.round((h * (1 + JUMP_ZOOM)) / 2) * 2;
  const x = Math.round((zw - w) / 2);
  const y = Math.min(zh - h, Math.max(0, Math.round((cy * zh) / h - cy)));
  return `,split=2[jn][jz];[jz]scale=${zw}:${zh},crop=${w}:${h}:${x}:${y}[jzc];[jn][jzc]overlay=0:0:enable='${on}'`;
}

/**
 * The whole picture fitted inside w×h over a darker, soft fill of itself: nothing is cut, so a
 * generator's corner watermark (Veo marks clips made on the Pro plan) stays on screen.
 * The optional `k` suffix makes the internal split labels unique when several fit overlays are
 * used in one composeFace filter graph (clashing labels corrupt the graph).
 * `share`: how much of w×h the picture itself takes (1: as large as fits).
 */
export const fitOverFill = (w, h, k = '', share = 1) => `split=2[ff${k}][fb${k}];[fb${k}]${coverCrop(w, h, 0.5)},boxblur=24:2,eq=brightness=-0.18:saturation=0.8[fbg${k}];`
  + `[ff${k}]scale=${Math.round(w * share)}:${Math.round(h * share)}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2[ffg${k}];[fbg${k}][ffg${k}]overlay=(W-w)/2:(H-h)/2`;

// An AI clip shorter than its point plays slower to fill it, up to this much (one slow shot, never a jump back to
// its start); a longer point loops it as before.
export const AI_STRETCH_MAX = 1.6;
// How many frames a saved 3D shot may be held on its last frame: it plays exactly only within one frame of its beat (shot-manifest.js exactFor).
const EXACT_HOLD_FRAMES = 1;
// Joined to its neighbours it fills a slot of whole frames (frame-cuts.js), which for a 60-frame shot under a 2.038 s beat is sometimes 62.
const JOINED_HOLD_FRAMES = 2;

/**
 * How an AI clip of `clipSeconds` fills a point of `duration`:
 *   { slow: 1 }              — clip already covers the point
 *   { slow: k }              — slowed by k to fill it (k ≤ AI_STRETCH_MAX)
 *   { bounce: true, slow: k } — bounced clip slowed to fill it
 *   { bounce: true, loop: true } — bounced clip looped (bounced version still too short)
 *   { loop: true }            — clip too long to bounce safely; plain loop as before
 *
 * Clips longer than MAX_BOUNCE_S are never bounced: reversing them holds too
 * many frames in RAM.  Callers use bounceForRender and fall back to the loop
 * when it gives no file (refused for size, or the reverse failed).
 *
 * `exact` (a saved 3D shot, whose sound stem is laid against its frames): never slowed, bounced or looped, so always
 * { slow: 1 }.  A shot a frame short of its point is held on its last frame by the encode (tpad); a longer one is cut.
 */
export function aiFill(clipSeconds, duration, { exact = false } = {}) {
  if (exact || !(clipSeconds > 0) || duration <= clipSeconds) return { slow: 1 };
  const k = duration / clipSeconds;
  // 1 % over so the slowed clip lasts the whole point (the encode trims it at exactly duration).
  if (k <= AI_STRETCH_MAX) return { slow: Math.ceil(k * 1.01 * 1000) / 1000 };
  // The clip is too short even at max stretch.  Try the bounced version (≈ 2× duration):
  // a bounce ends on its own first frame, so a loop of the bounced clip is jump-free.
  if (clipSeconds <= MAX_BOUNCE_S) {
    const kBounced = duration / (clipSeconds * 2);
    // Long enough already: as made (never faster — sped-up motion looks wrong); the encode ends it with the point.
    if (kBounced <= 1) return { bounce: true, slow: 1 };
    if (kBounced <= AI_STRETCH_MAX) return { bounce: true, slow: Math.ceil(kBounced * 1.01 * 1000) / 1000 };
    return { bounce: true, loop: true };
  }
  // Clip too long to reverse safely: fall back to today's plain loop.
  return { loop: true };
}

/**
 * A stock clip filling the clip half (looped if shorter than the scene). `fit` shows it whole
 * instead (AI clips: their watermark is never cropped away); such a clip a little shorter than its point plays slower
 * to fill it (aiFill).
 */
/** `from`: where in the clip to start (seconds; the cold open of a screen recording), else its start. */
export async function encodeStockClip({ dir, index, asset, duration, frame, tag = null, fit = false, exact = false, from = 0, signal, log = () => {} }) {
  let out = path.join(dir, `clip_${index}.mp4`);
  const w = 1080;
  const h = frame.clipH;
  // A soft dark band along the seam keeps the caption readable over busy footage: at the top of the clip half,
  // or at its bottom when the clip is on top.
  const bandH = frame.seamBand ?? Math.round((frame.top ?? 0) * 1.4);
  const band = frame.split && bandH > 0 ? `,drawbox=x=0:y=${frame.order === 'clipTop' ? h - bandH : 0}:w=iw:h=${bandH}:color=black@0.35:t=fill` : '';
  const probed = await probe(asset.path).catch(() => null);
  const clipDur = Number(probed?.format?.duration);
  let fill = fit || exact ? aiFill(clipDur, duration, { exact }) : { loop: true };
  // When bounce is indicated, create the ping-pong clip once into the render dir.
  // If the reverse is refused (too long or too big) or fails, fall back to today's plain loop.
  let clipPath = asset.path;
  if (fill.bounce) {
    const bounced = await bounceForRender(asset.path, path.join(dir, `bounce_${index}.mp4`), { signal, log });
    if (bounced.file) {
      clipPath = bounced.file;
    } else {
      fill = { loop: true };
      // A reverse that failed (memory, the time limit): written under another name, so the stage cache keeps no
      // plain-loop copy as this clip (cachedStage keeps only `out`) and the next render tries the reverse again.
      if (bounced.failed) out = path.join(dir, `clip_${index}_loop.mp4`);
    }
  }
  const slow = fill.slow && fill.slow !== 1 ? `setpts=${fill.slow}*PTS,` : '';
  // A saved 3D shot a frame or two short of its slot holds its last frame for them (render.js plays a master exactly only when it is within a
  // frame of its beat); a longer one is cut by -t.
  const hold = exact ? `tpad=stop_mode=clone:stop=${JOINED_HOLD_FRAMES},` : '';
  const base = `[0:v]${readColours(probed)}${slow}${fit ? fitOverFill(w, h) : coverCrop(w, h, 0.5)},setsar=1,fps=${FPS},${hold}scale=out_range=tv:out_color_matrix=bt709${band},format=yuv420p`;
  // An AI clip carries its "AI-generated" tag for as long as it is on screen.
  const graph = tag ? `${base}[c];[1:v]format=rgba[t];[c][t]overlay=${tag.x}:${tag.y},${TO_BT709},${BT709}[v]` : `${base},${BT709}[v]`;
  // Never past what the file holds (a short recording plays from its start and loops, like any clip).
  const start = Number.isFinite(clipDur) ? Math.max(0, Math.min(from, clipDur - duration)) : 0;
  const inputs = [...(start > 0 ? ['-ss', start.toFixed(3)] : []), ...(fill.loop ? ['-stream_loop', '-1', '-t', (duration + 0.5).toFixed(3)] : []), '-i', clipPath, ...(tag ? ['-i', tag.file] : [])];
  await ffmpeg([...inputs, '-filter_complex', graph, '-map', '[v]', ...SEG, '-t', duration.toFixed(3), out], { cwd: dir, timeoutMs: 10 * 60_000, signal });
  return out;
}

/**
 * The clip half of a point that shows your face full frame in a face-first video with split
 * points: never seen (the split picture only plays during split points), it keeps the clip
 * track continuous.
 */
export async function encodeGapClip({ dir, index, duration, frame, signal }) {
  const out = path.join(dir, `clip_${index}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=1080x${frame.clipH}:r=${FPS}:d=${duration.toFixed(3)}`, '-vf', BT709, ...SEG, '-t', duration.toFixed(3), out], { cwd: dir, timeoutMs: 5 * 60_000, signal });
  return out;
}

/** Concatenate clip-half segments, stack them with the presenter (under it, or over it: frame.order), draw the seam line. */
export async function stackSplit({ dir, presenterFile, clipFiles, settings, frame, total, out = 'video.mp4' }) {
  fs.writeFileSync(path.join(dir, 'clips.txt'), clipFiles.map((f) => `file '${path.basename(f)}'`).join('\n'), 'utf8');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'clips.txt', '-c', 'copy', 'clips.mp4'], { cwd: dir });
  // A faint seam line: the track of the progress bar, which finalMux draws in the accent.
  // The segments carry different colour tags (an untagged blank, a Veo clip tagged smpte170m, a
  // recording tagged bt709). A tag change would rebuild the filter graph mid-track, restarting
  // STARTPTS at 0: frames were dropped and later clips played early. The graph is never rebuilt.
  const stack = frame.order === 'clipTop' ? '[b][a]' : '[a][b]';
  const seamY = frame.seamY ?? frame.presH;
  await ffmpeg(
    ['-i', path.basename(presenterFile), '-reinit_filter', '0', '-i', 'clips.mp4',
      '-filter_complex', `[0:v]setpts=PTS-STARTPTS,${TO_BT709}[a];[1:v]setpts=PTS-STARTPTS[b];${stack}vstack=inputs=2,drawbox=x=0:y=${seamY - 3}:w=iw:h=6:color=white@0.22:t=fill,format=yuv420p,${BT709}[v]`,
      '-map', '[v]', ...SEG, '-t', total.toFixed(3), out],
    { cwd: dir, timeoutMs: 20 * 60_000 }
  );
  return path.join(dir, out);
}

// Layout changes slide (seconds, eased in and out), as in a hand edit (15 Oct): a split point's
// clip half rises from the bottom, a full-screen clip rises over your face; both leave the same way.
export const SLIDE = 0.4;
const ease = (p) => `if(lt(${p}\\,0.5)\\,4*pow(${p}\\,3)\\,1-pow(2-2*${p}\\,3)/2)`;
/**
 * An FFmpeg expression of t: 0 outside [a, b], else 1, eased up from 0 over its first SLIDE s (`rise`) and
 * back down over its last (`fall`). Without either it simply cuts in and out.
 */
const slideOf = (a, b, { rise = true, fall = true, seconds = null } = {}) => {
  const on = `between(t\\,${a.toFixed(3)}\\,${b.toFixed(3)})`;
  const d = (seconds ?? slideFor(a, b, rise && fall)).toFixed(3);
  const ends = [rise ? `(t-${a.toFixed(3)})/${d}` : null, fall ? `(${b.toFixed(3)}-t)/${d}` : null].filter(Boolean);
  if (!ends.length) return on;
  return `${on}*${ease(`clip(${ends.length === 2 ? `min(${ends[0]}\\,${ends[1]})` : ends[0]}\\,0\\,1)`)}`;
};

/**
 * An overlay's own slide. A hard side has none and is open half a frame before the frame it changes on; the other side
 * slides exactly as it would have (`hard.span`: the overlay's times before it was made hard).
 */
function slideOfOverlay({ start, end, hard = {} }, ends) {
  const [from, to] = hard.span ?? [start, end];
  return slideOf(
    hard.in === undefined ? from : (hard.in - 0.5) / FPS,
    hard.out === undefined ? to : (hard.out - 0.5) / FPS,
    { rise: ends.rise && hard.in === undefined, fall: ends.fall && hard.out === undefined, seconds: slideFor(from, to, ends.rise && ends.fall) },
  );
}

/**
 * The colour tags of `file` as a filter. A drawn part holds the same numbers as the picture it was drawn from, so it is
 * laid wearing that picture's tags: with tags of its own the overlay would convert it, and the part would show.
 */
export async function colourTags(file) {
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video') ?? {};
  return `setparams=range=${v.color_range ?? 'unknown'}:colorspace=${v.color_space ?? 'unknown'}:color_primaries=${v.color_primaries ?? 'unknown'}:color_trc=${v.color_transfer ?? 'unknown'}`;
}

/**
 * Drawn effect parts over the stream `from`: frame k of a part on frame startFrame + k, and only there.
 * `tags`: colourTags of the picture under them. Returns { files (inputs from number `firstInput` on, in this order), chain,
 * label (the stream that comes out) }.
 */
export function layParts(footage, from, firstInput, tags) {
  const chain = footage.flatMap(({ startFrame, frames }, n) => [
    `[${firstInput + n}:v]${tags},settb=1/${FPS},setpts=N+${startFrame}[fx${n}]`,
    `[${n ? `laid${n - 1}` : from}][fx${n}]overlay=0:0:eof_action=pass:repeatlast=0:enable='between(n,${startFrame},${startFrame + frames - 1})'[laid${n}]`,
  ]);
  return { files: footage.map((f) => f.file), chain, label: footage.length ? `laid${footage.length - 1}` : from };
}

/**
 * How long a slide takes in a window [a, b]: SLIDE, or less in a short window so it still arrives and holds (a third of
 * the window when it both rises and falls, half when only one). A split point of 0.6 s never showed his window (18 Oct).
 */
export const slideFor = (a, b, both = true) => Math.max(0.05, Math.min(SLIDE, (b - a) / (both ? 3 : 2)));

/** Back-to-back split points are one window: nothing slides between them. */
function joinWindows(windows) {
  return [...windows].sort((p, q) => p[0] - q[0]).reduce((out, [a, b]) => {
    const last = out.at(-1);
    return last && a - last[1] < 0.05 ? [...out.slice(0, -1), [last[0], Math.max(last[1], b)]] : [...out, [a, b]];
  }, []);
}

/**
 * Back-to-back sliding overlays (full-screen cutaways and what rides on them) are one window: only the first
 * rises and only the last falls; the changes between them are clean cuts. Each card sliding down and the next
 * sliding up showed your face between two cards (17 Oct, review 102). Returns, per overlay, { rise, fall }
 * (null for an overlay that does not slide).
 */
export function slideEnds(overlays) {
  const windows = joinWindows(overlays.filter((o) => o.slide).map((o) => [o.start, o.end]));
  return overlays.map((o) => {
    if (!o.slide) return null;
    const w = windows.find(([a, b]) => o.start >= a - 1e-6 && o.end <= b + 1e-6);
    return w ? { rise: o.start - w[0] < 0.05, fall: w[1] - o.end < 0.05 } : { rise: true, fall: true };
  });
}

/** The row of the face centre in a w×h picture cover-cropped from an iw×ih clip as faceCrop places it. */
function faceRow({ iw, ih, w, h, faceY, at }) {
  const sh = ih * Math.max(w / iw, h / ih);
  return faceY * sh - Math.max(0, Math.min(sh - h, faceY * sh - Math.round(h * at)));
}

/**
 * How far your full-frame picture moves as a split point comes in, so your face slides into your
 * window instead of jumping there: from its row in the full frame (pushed down `shift` px when it
 * sat high) to its row in the window. Up into the top window ("faceTop"), or down into the bottom
 * one ("clipTop", the window starting at 1920 - presH). Never more than the clip half covers.
 */
export function splitLift({ iw, ih, faceY, presH, shift = 0, fullAt = FACE_AT, windowAt = FACE_AT, order = 'faceTop' }) {
  const full = shift ? faceY * ih * Math.max(1080 / iw, 1920 / ih) + shift : faceRow({ iw, ih, w: 1080, h: 1920, faceY, at: fullAt });
  const inWindow = faceRow({ iw, ih, w: 1080, h: presH, faceY, at: windowAt }) + (order === 'clipTop' ? 1920 - presH : 0);
  const move = order === 'clipTop' ? inWindow - full : full - inWindow;
  return Math.round(Math.max(0, Math.min(1920 - presH, move)));
}

/**
 * Face-first layout: your full-frame clip with timed overlays on top: floating visual cards (one
 * per reveal step), word-timed pop-ups and the hook line. Layers, bottom to top:
 *   the clip → `behind` overlays (text set behind you) → you again, cut out with `matteFile` →
 *   the other overlays → `splitFile` during `splitWindows` (a point shown split: you on top, its
 *   demo below).
 * Without a matte, `behind` overlays are simply drawn on top. A split point slides in: your frame
 * moves up `splitLift` px as the clip half (below `splitPresH`) rises, and the top window takes over
 * in one cut once the slide is done (fading it in over your moving frame showed two faces at once).
 * An overlay with `slide` rises from the bottom over its first SLIDE s and slides down over its last;
 * back-to-back sliding overlays are one window (slideEnds).
 * @param overlays [{ file, x, y, start, end, fadeIn, slide?, layer?, video?, sequence?: { pattern }, hard?: { in?, out? } }]
 *   hard: the frame this overlay arrives or leaves on with no slide (a whip crosses that change, footage-effects.js).
 * @param footage [{ file, startFrame, frames }] drawn effect parts, laid on your picture under every card (never behind you).
 */
export async function composeFace({ dir, presenterFile, overlays, total, matteFile = null, splitFile = null, splitWindows = [], splitPresH = 960, splitLift: lift = 0, splitOrder = 'faceTop', footage = [] }) {
  const inputs = ['-i', path.basename(presenterFile)];
  const depth = Boolean(matteFile) && overlays.some((o) => o.layer === 'behind');
  if (depth) inputs.push('-i', path.basename(matteFile));
  const first = inputs.filter((x) => x === '-i').length;
  // Each card PNG is decoded once and repeated in memory for its own window only (timestamps
  // shifted to its start); outside the window the overlay passes your clip through untouched.
  // (Looping the PNG inputs for the whole video decoded every card 30× a second: ~12× slower.)
  // Video overlays (AI clips shown as full-screen cutaways) are read only for their own window,
  // looped if shorter than the point they illustrate. A pop-up's entrance is a short numbered
  // image sequence, played once from its start.
  for (const o of overlays) {
    // A saved 3D shot (exact, always fit) is read once as made: held on its last frame below, never looped.
    if (o.video) inputs.push(...(o.exact && o.fit ? ['-i', o.file] : ['-stream_loop', '-1', '-t', (o.end - o.start + 0.5).toFixed(3), '-i', o.file]));
    else if (o.sequence) inputs.push('-framerate', String(FPS), '-start_number', '0', '-i', o.sequence.pattern);
    else inputs.push('-framerate', String(FPS), '-i', path.basename(o.file));
  }
  const splitInput = splitFile ? first + overlays.length : -1;
  if (splitFile) inputs.push('-i', path.basename(splitFile));
  const footageInput = inputs.filter((x) => x === '-i').length;
  const tags = footage.length ? await colourTags(presenterFile) : null;
  const behind = depth ? overlays.filter((o) => o.layer === 'behind') : [];
  const ordered = depth ? [...behind, ...overlays.filter((o) => o.layer !== 'behind')] : overlays;
  const parts = [depth ? '[0:v]setpts=PTS-STARTPTS,split=2[b0][you0]' : '[0:v]setpts=PTS-STARTPTS[b0]'];
  if (depth) parts.push('[1:v]setpts=PTS-STARTPTS,format=gray[mat]', '[you0][mat]alphamerge[you]');
  const ends = slideEnds(overlays);
  let label = 'b0';
  // The parts go on after the text behind you and you, before the first card (on your cut-out they would show you twice).
  const layFootage = () => {
    const laid = layParts(footage, label, footageInput, tags);
    inputs.push(...laid.files.flatMap((file) => ['-i', path.basename(file)]));
    parts.push(...laid.chain);
    label = laid.label;
  };
  ordered.forEach((o, k) => {
    if (k === behind.length) layFootage();
    const i = overlays.indexOf(o);
    const n = Math.max(1, Math.round((o.end - o.start) * FPS));
    const fade = o.fadeIn && !o.slide ? `,fade=in:st=${o.start.toFixed(3)}:d=0.18:alpha=1` : '';
    const source = o.video
      // An AI clip (fit: true) is shown whole over a soft blurred fill so its corner watermark
      // is never cropped away.  Pages and motion cards keep the cover crop (edge-to-edge by design).
      // o.slow (> 1): slow the clip before scaling so a bounced clip fills the point without looping.
      ? o.fit
        ? `[${first + i}:v]${o.slow && o.slow !== 1 ? `setpts=${o.slow}*PTS,` : ''}${fitOverFill(1080, 1920, i)},setsar=1,fps=${FPS},scale=out_range=tv,format=yuva420p,${o.exact ? `tpad=stop_mode=clone:stop=${EXACT_HOLD_FRAMES},` : ''}trim=duration=${(o.end - o.start).toFixed(3)},setpts=PTS-STARTPTS+${o.start.toFixed(3)}/TB`
        : `[${first + i}:v]${o.slow && o.slow !== 1 ? `setpts=${o.slow}*PTS,` : ''}scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=${FPS},scale=out_range=tv,format=yuva420p,trim=duration=${(o.end - o.start).toFixed(3)},setpts=PTS-STARTPTS+${o.start.toFixed(3)}/TB`
      : o.sequence
        ? sequenceFilterStr(o, first + i, FPS)
        : `[${first + i}:v]format=rgba,loop=loop=${n - 1}:size=1:start=0,setpts=N/${FPS}/TB+${o.start.toFixed(3)}/TB`;
    parts.push(`${source}${fade}[o${i}]`);
    const y = o.slide ? `'${Math.round(o.y)}+1920*(1-${slideOfOverlay(o, ends[i])})'` : Math.round(o.y);
    parts.push(`[${label}][o${i}]overlay=x=${Math.round(o.x)}:y=${y}:eof_action=pass:repeatlast=0[b${k + 1}]`);
    label = `b${k + 1}`;
    // Once the text behind you is laid, you go back on top of it (through your matte).
    if (depth && k + 1 === behind.length) {
      parts.push(`[${label}][you]overlay=0:0:shortest=1[bp]`);
      label = 'bp';
    }
  });
  if (behind.length === ordered.length) layFootage();
  if (splitFile && splitWindows.length) {
    // Each window reads only its own part of the split picture: your window (on in one cut between the slides) and
    // the clip half. "faceTop": the clip half rises from the bottom and your frame moves up into the top window;
    // "clipTop": the clip half comes down from the top and your frame moves down into the bottom window.
    const windows = joinWindows(splitWindows);
    const clipH = 1920 - splitPresH;
    const clipTop = splitOrder === 'clipTop';
    const youY = clipTop ? clipH : 0;
    parts.push(`[${splitInput}:v]setpts=PTS-STARTPTS,split=${windows.length}${windows.map((_, w) => `[sp${w}]`).join('')}`);
    windows.forEach(([a, b], w) => {
      // A window from the first frame (the cold open) is already open: the clip is what the viewer sees
      // first, so it only slides out.
      const rise = a > 0.05;
      const e = slideOf(a, b, { rise });
      parts.push(`[sp${w}]trim=start=${a.toFixed(3)}:end=${b.toFixed(3)},split=2[st${w}][sb${w}]`);
      parts.push(`[st${w}]crop=1080:${splitPresH}:0:${youY}[you${w}]`);
      parts.push(`[sb${w}]crop=1080:${clipH}:0:${clipTop ? 0 : splitPresH}[half${w}]`);
      if (lift > 0) {
        parts.push(`[${label}]split=2[m${w}][n${w}]`, `[m${w}][n${w}]overlay=x=0:y='${clipTop ? '' : '-'}${lift}*${e}':enable='between(t\\,${a.toFixed(3)}\\,${b.toFixed(3)})'[up${w}]`);
        label = `up${w}`;
      }
      const halfY = clipTop ? `-${clipH}*(1-${e})` : `${splitPresH}+${clipH}*(1-${e})`;
      parts.push(`[${label}][half${w}]overlay=x=0:y='${halfY}':eof_action=pass:repeatlast=0[hb${w}]`);
      const s = slideFor(a, b, rise);
      parts.push(`[hb${w}][you${w}]overlay=x=0:y=${youY}:enable='between(t\\,${(rise ? a + s : a).toFixed(3)}\\,${(b - s).toFixed(3)})':eof_action=pass:repeatlast=0[sw${w}]`);
      label = `sw${w}`;
    });
  }
  parts.push(`[${label}]format=yuv420p[v]`);
  // A long overlay chain goes in a script file (Windows caps the command line at 32k characters).
  const script = path.join(dir, 'face_filter.txt');
  fs.writeFileSync(script, parts.join(';'), 'utf8');
  await ffmpeg([...inputs, '-/filter_complex', 'face_filter.txt', '-map', '[v]', ...SEG, '-t', total.toFixed(3), 'video.mp4'], { cwd: dir, timeoutMs: 30 * 60_000 });
  return path.join(dir, 'video.mp4');
}

/** A still for the cover (with its size): the photo itself, or a frame ~1 s into the clip (with the video's look). */
export async function presenterStill({ dir, pkg, asset, sourceFile = null, look = null }) {
  let file = asset.path;
  if (pkg.presenter.mode !== 'photo') {
    // The clip as used in the video (cut, or with its studio background), else the upload; polished like the video
    // when it has the look (PLAYBOOK §19: covers from polished frames).
    file = path.join(dir, 'cover_src.png');
    const sdr = await toSdr(sourceFile ?? asset.path);
    const vf = sdr || look ? ['-vf', `${sdr}scale=out_range=tv${look ? `,${look}` : ''}`] : [];
    await ffmpeg(['-ss', '1', '-i', sourceFile ?? asset.path, ...vf, '-frames:v', '1', file], { cwd: dir, timeoutMs: 60_000 });
  }
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  return { file, width: v.width, height: v.height };
}
