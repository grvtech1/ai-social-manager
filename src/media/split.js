// Split-screen video: one continuous presenter strip on top (your photo with gentle motion and
// a live voice waveform, or your camera / AI-avatar clip cropped to your face) and the clip
// half below (stock clip, screen recording, or the scene's animated visual), stacked into the
// 1080×1920 master before captions and the progress bar are burned in.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';
import { FACE_FEATHER, svgToPng } from './slides.js';

const FPS = 30;
export const SEG = ['-c:v', 'libx264', '-preset', 'superfast', '-crf', '16', '-r', String(FPS), '-g', String(FPS / 2), '-bf', '2', '-pix_fmt', 'yuv420p', '-an'];
const even = (n) => Math.round(n / 2) * 2;
const hex = (c) => `0x${c.slice(1)}`;

/**
 * A small label pill shown on AI footage ("AI avatar" on avatar clips, "AI-generated" on AI
 * B-roll), in addition to the platform labels. Returns { file, w, h }.
 */
export function labelTagPng(dir, settings, label, name) {
  const c = settings.brand.colors;
  const w = Math.round(label.length * 17 + 64);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="60"><rect width="${w}" height="60" rx="30" fill="${c.background}" fill-opacity="0.72"/><text x="${w / 2}" y="40" font-family="Inter" font-size="28" font-weight="700" fill="${c.text}" text-anchor="middle">${label}</text></svg>`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, svgToPng(svg));
  return { file, w, h: 60 };
}
const avatarTagPng = (dir, settings) => labelTagPng(dir, settings, 'AI avatar', 'tag_avatar.png').file;

/** Fill W×H (cover), cropping around `focus` of the source height (0.5 = centre). */
const coverCrop = (w, h, focus) => `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})/2:(ih-${h})*${focus.toFixed(3)}`;

// The face centre lands at FACE_AT of the presenter height — below the platform's top buttons.
export const FACE_AT = 0.56;
/** Fill W×H and place the face centre (faceY of the source height) at `at` of the frame. */
const faceCrop = (w, h, faceY, at = FACE_AT) => `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})/2:'max(0\\,min(ih-${h}\\,ih*${faceY.toFixed(3)}-${Math.round(h * at)}))'`;

/**
 * The push-down of a face that sits high (`place` from facePlacement), done inside the studio
 * instead: how far to move you down in the clip's own pixels (`ih` tall), and where your face
 * centre then is (0–1 of the clip height).
 */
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
export async function encodePresenter({ dir, settings, pkg, asset, sourceFile = null, total, narrationWav, frame, sceneStarts = [], cutTimes = [], faceAt = FACE_AT, shift = 0, faceY: faceAtY = null, out: outName = 'presenter.mp4', alpha = false }) {
  const out = path.join(dir, outName);
  const mode = pkg.presenter.mode;
  // `faceY`: where the face is in `sourceFile` when that differs from the package (moved in the studio).
  const faceY = faceAtY ?? pkg.presenter.focusY ?? settings.presenter.focusY;
  const w = 1080;
  const h = frame.presH;
  const frames = Math.max(1, Math.round(total * FPS));
  const dur = total.toFixed(3);
  if (mode === 'photo') {
    // Slow push-in on the photo (4 %), plus a waveform of the narration so it reads as speech.
    const bigW = even(w * 1.1);
    const bigH = even(h * 1.1);
    const zoom = `[0:v]${faceCrop(bigW, bigH, faceY)},setsar=1,zoompan=z='1+0.04*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${w}x${h}:fps=${FPS},format=yuv420p[p]`;
    const wave = settings.presenter.speakingIndicator
      ? `;[1:a]aresample=48000,showwaves=s=560x90:mode=cline:rate=${FPS}:colors=${hex(settings.brand.colors.accent)}:scale=sqrt,colorkey=0x000000:0.2:0.1[wv];[p][wv]overlay=(W-w)/2:H-h-26:shortest=1,format=yuv420p[v]`
      : ';[p]null[v]';
    const audioIn = settings.presenter.speakingIndicator ? ['-i', narrationWav] : [];
    await ffmpeg(['-loop', '1', '-framerate', String(FPS), '-t', dur, '-i', asset.path, ...audioIn, '-filter_complex', zoom + wave, '-map', '[v]', ...SEG, '-t', dur, out], { cwd: dir, timeoutMs: 20 * 60_000 });
    return out;
  }
  // Camera or AI-avatar clip (already jump-cut when pauses were trimmed): crop to the face,
  // hold the last frame if it is a little short, and punch in on every other point — the
  // classic talking-head edit that hides cuts and keeps the eye moving. The face is placed at
  // faceAt of the height (pushed down or cropped), so the punch-in grows around that point.
  const src = sourceFile ?? asset.path;
  const punch = settings.presenter.jumpZoom ? jumpZoom(w, h, punchBoundaries(sceneStarts, cutTimes), total, Math.round(faceAt * h)) : '';
  // Phone clips are often full-range: convert to standard range before the cards go on top (a
  // matte keeps its exact 0–255).
  const hold = `${alpha ? 'format=gray,' : 'scale=out_range=tv,'}setsar=1,fps=${FPS},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${dur}`;
  const inputs = ['-i', src];
  let graph;
  if (shift) {
    // Face too high for the cards: push the picture down; the gap on top is a blurred, darker
    // copy of the frame, blended in through a feathered edge.
    const mask = path.join(dir, 'face_mask.png');
    fs.writeFileSync(mask, svgToPng(featherMaskSvg(w, h - shift)));
    inputs.push('-framerate', String(FPS), '-i', path.basename(mask));
    graph = `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})/2:0,${hold},split=2[f][g];`
      + `[g]scale=${w / 10}:${h / 10},boxblur=6:2,scale=${w}:${h},eq=brightness=-0.1:saturation=0.85[bg];`
      + `[1:v]format=gray,loop=loop=${frames - 1}:size=1:start=0,setpts=N/${FPS}/TB[m];`
      + `[f]crop=${w}:${h - shift}:0:0,format=rgba[fc];[fc][m]alphamerge[fg];`
      + `[bg][fg]overlay=0:${shift}:shortest=1${punch},format=yuv420p`;
  } else {
    graph = `[0:v]${faceCrop(w, h, faceY, faceAt)},${hold}${punch},format=${alpha ? 'gray' : 'yuv420p'}`;
  }
  if (mode === 'avatar' && !alpha) {
    const tag = avatarTagPng(dir, settings);
    const y = Math.min(h - 80, settings.production.safeArea.top + 24);
    const tagInput = shift ? 2 : 1; // after the clip (0) and, when pushed down, the mask (1)
    inputs.push('-i', tag);
    graph += `[c];[c][${tagInput}:v]overlay=${settings.production.safeArea.left}:${y},format=yuv420p`;
  }
  const seg = alpha ? [...SEG.filter((x) => x !== 'yuv420p' && x !== '-pix_fmt'), '-pix_fmt', 'gray'] : SEG;
  await ffmpeg([...inputs, '-filter_complex', `${graph}[v]`, '-map', '[v]', ...seg, '-t', dur, out], { cwd: dir, timeoutMs: 20 * 60_000 });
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

const MIN_SHOT = 1.4; // seconds: a punch-in never lasts (or waits) less than this

/**
 * Where the picture alternates between normal and punched in: every new point and every jump cut
 * (the zoom hides the cut, the way an editor would), never two changes within MIN_SHOT.
 */
export function punchBoundaries(sceneStarts, cutTimes = []) {
  const all = [...new Set([...sceneStarts, ...cutTimes].map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
  return all.reduce((kept, t) => (!kept.length || t - kept.at(-1) >= MIN_SHOT ? [...kept, t] : kept), []);
}

// The punch-in on every other shot. 7 % read as a glitch ("the subject stutters", in two
// reviews); 12 % reads as a deliberate reframe.
export const JUMP_ZOOM = 0.12;

/**
 * Punch in JUMP_ZOOM during every other shot (time-based), around the face: centred across and
 * at `cy` (the face's height in the picture) down, so your face grows in place instead of sliding
 * down under the captions. A fixed-size zoomed copy is cut in over the picture for those shots; a
 * scale whose size changed mid-stream left crop's centre at its first-frame value, and the zoom
 * grew from the top-left corner.
 */
export function jumpZoom(w, h, sceneStarts, total, cy = h / 2) {
  const ranges = [];
  for (let i = 1; i < sceneStarts.length; i += 2) ranges.push([sceneStarts[i], sceneStarts[i + 1] ?? total]);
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
 */
const fitOverFill = (w, h) => `split=2[ff][fb];[fb]${coverCrop(w, h, 0.5)},boxblur=24:2,eq=brightness=-0.18:saturation=0.8[fbg];`
  + `[ff]scale=${w}:${h}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2[ffg];[fbg][ffg]overlay=(W-w)/2:(H-h)/2`;

/**
 * A stock clip filling the clip half (looped if shorter than the scene). `fit` shows it whole
 * instead (AI clips: their watermark is never cropped away).
 */
export async function encodeStockClip({ dir, index, asset, duration, frame, tag = null, fit = false }) {
  const out = path.join(dir, `clip_${index}.mp4`);
  const w = 1080;
  const h = frame.clipH;
  // A soft dark band under the seam keeps the caption readable over busy footage.
  const band = frame.top > 0 ? `,drawbox=x=0:y=0:w=iw:h=${Math.round(frame.top * 1.4)}:color=black@0.35:t=fill` : '';
  const base = `[0:v]${fit ? fitOverFill(w, h) : coverCrop(w, h, 0.5)},setsar=1,fps=${FPS},scale=out_range=tv${band},format=yuv420p`;
  // An AI clip carries its "AI-generated" tag for as long as it is on screen.
  const graph = tag ? `${base}[c];[1:v]format=rgba[t];[c][t]overlay=${tag.x}:${tag.y},format=yuv420p[v]` : `${base}[v]`;
  const inputs = ['-stream_loop', '-1', '-t', (duration + 0.5).toFixed(3), '-i', asset.path, ...(tag ? ['-i', tag.file] : [])];
  await ffmpeg([...inputs, '-filter_complex', graph, '-map', '[v]', ...SEG, '-t', duration.toFixed(3), out], { cwd: dir, timeoutMs: 10 * 60_000 });
  return out;
}

/**
 * The clip half of a point that shows your face full frame in a face-first video with split
 * points: never seen (the split picture only plays during split points), it keeps the clip
 * track continuous.
 */
export async function encodeGapClip({ dir, index, duration, frame }) {
  const out = path.join(dir, `clip_${index}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=1080x${frame.clipH}:r=${FPS}:d=${duration.toFixed(3)}`, ...SEG, '-t', duration.toFixed(3), out], { cwd: dir, timeoutMs: 5 * 60_000 });
  return out;
}

/** Concatenate clip-half segments, stack under the presenter, draw the seam line. */
export async function stackSplit({ dir, presenterFile, clipFiles, settings, frame, total, out = 'video.mp4' }) {
  fs.writeFileSync(path.join(dir, 'clips.txt'), clipFiles.map((f) => `file '${path.basename(f)}'`).join('\n'), 'utf8');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'clips.txt', '-c', 'copy', 'clips.mp4'], { cwd: dir });
  // A faint seam line: the track of the progress bar, which finalMux draws in the accent.
  // The segments carry different colour tags (an untagged blank, a Veo clip tagged smpte170m, a
  // recording tagged bt709). A tag change would rebuild the filter graph mid-track, restarting
  // STARTPTS at 0: frames were dropped and later clips played early. The graph is never rebuilt.
  await ffmpeg(
    ['-i', path.basename(presenterFile), '-reinit_filter', '0', '-i', 'clips.mp4',
      '-filter_complex', `[0:v]setpts=PTS-STARTPTS[a];[1:v]setpts=PTS-STARTPTS[b];[a][b]vstack=inputs=2,drawbox=x=0:y=${frame.presH - 3}:w=iw:h=6:color=white@0.22:t=fill,format=yuv420p[v]`,
      '-map', '[v]', ...SEG, '-t', total.toFixed(3), out],
    { cwd: dir, timeoutMs: 20 * 60_000 }
  );
  return path.join(dir, out);
}

// Layout changes slide (seconds, eased in and out), as in a hand edit (15 Oct): a split point's
// clip half rises from the bottom, a full-screen clip rises over your face; both leave the same way.
export const SLIDE = 0.4;
const ease = (p) => `if(lt(${p}\\,0.5)\\,4*pow(${p}\\,3)\\,1-pow(2-2*${p}\\,3)/2)`;
/** An FFmpeg expression of t: 0 outside [a, b], eased up to 1 over its first SLIDE s and back down over its last. */
const slideOf = (a, b) => `between(t\\,${a.toFixed(3)}\\,${b.toFixed(3)})*${ease(`clip(min((t-${a.toFixed(3)})/${SLIDE}\\,(${b.toFixed(3)}-t)/${SLIDE})\\,0\\,1)`)}`;

/** Back-to-back split points are one window: nothing slides between them. */
function joinWindows(windows) {
  return [...windows].sort((p, q) => p[0] - q[0]).reduce((out, [a, b]) => {
    const last = out.at(-1);
    return last && a - last[1] < 0.05 ? [...out.slice(0, -1), [last[0], Math.max(last[1], b)]] : [...out, [a, b]];
  }, []);
}

/** The row of the face centre in a w×h picture cover-cropped from an iw×ih clip as faceCrop places it. */
function faceRow({ iw, ih, w, h, faceY, at }) {
  const sh = ih * Math.max(w / iw, h / ih);
  return faceY * sh - Math.max(0, Math.min(sh - h, faceY * sh - Math.round(h * at)));
}

/**
 * How far your full-frame picture moves up as a split point comes in, so your face slides into the
 * top window instead of jumping there: from its row in the full frame (pushed down `shift` px when
 * it sat high) to its row in the window. Never more than the rising clip half covers.
 */
export function splitLift({ iw, ih, faceY, presH, shift = 0, fullAt = FACE_AT, windowAt = FACE_AT }) {
  const full = shift ? faceY * ih * Math.max(1080 / iw, 1920 / ih) + shift : faceRow({ iw, ih, w: 1080, h: 1920, faceY, at: fullAt });
  const inWindow = faceRow({ iw, ih, w: 1080, h: presH, faceY, at: windowAt });
  return Math.round(Math.max(0, Math.min(1920 - presH, full - inWindow)));
}

/**
 * Face-first layout: your full-frame clip with timed overlays on top: floating visual cards (one
 * per reveal step), word-timed pop-ups and the hook line. Layers, bottom to top:
 *   the clip → `behind` overlays (text set behind you) → you again, cut out with `matteFile` →
 *   the other overlays → `splitFile` during `splitWindows` (a point shown split: you on top, its
 *   demo below).
 * Without a matte, `behind` overlays are simply drawn on top. A split point slides in: your frame
 * moves up `splitLift` px as the clip half (below `splitPresH`) rises and your top window fades in.
 * An overlay with `slide` rises from the bottom over its first SLIDE s and slides down over its last.
 * @param overlays [{ file, x, y, start, end, fadeIn, slide?, layer?, video?, sequence?: { pattern } }]
 */
export async function composeFace({ dir, presenterFile, overlays, total, matteFile = null, splitFile = null, splitWindows = [], splitPresH = 960, splitLift: lift = 0 }) {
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
    if (o.video) inputs.push('-stream_loop', '-1', '-t', (o.end - o.start + 0.5).toFixed(3), '-i', o.file);
    else if (o.sequence) inputs.push('-framerate', String(FPS), '-start_number', '0', '-i', o.sequence.pattern);
    else inputs.push('-framerate', String(FPS), '-i', path.basename(o.file));
  }
  const splitInput = splitFile ? first + overlays.length : -1;
  if (splitFile) inputs.push('-i', path.basename(splitFile));
  const behind = depth ? overlays.filter((o) => o.layer === 'behind') : [];
  const ordered = depth ? [...behind, ...overlays.filter((o) => o.layer !== 'behind')] : overlays;
  const parts = [depth ? '[0:v]setpts=PTS-STARTPTS,split=2[b0][you0]' : '[0:v]setpts=PTS-STARTPTS[b0]'];
  if (depth) parts.push('[1:v]setpts=PTS-STARTPTS,format=gray[mat]', '[you0][mat]alphamerge[you]');
  let label = 'b0';
  ordered.forEach((o, k) => {
    const i = overlays.indexOf(o);
    const n = Math.max(1, Math.round((o.end - o.start) * FPS));
    const fade = o.fadeIn && !o.slide ? `,fade=in:st=${o.start.toFixed(3)}:d=0.18:alpha=1` : '';
    const source = o.video
      ? `[${first + i}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=${FPS},scale=out_range=tv,format=yuva420p,trim=duration=${(o.end - o.start).toFixed(3)},setpts=PTS-STARTPTS+${o.start.toFixed(3)}/TB`
      : o.sequence
        ? `[${first + i}:v]format=rgba,setpts=N/${FPS}/TB+${o.start.toFixed(3)}/TB`
        : `[${first + i}:v]format=rgba,loop=loop=${n - 1}:size=1:start=0,setpts=N/${FPS}/TB+${o.start.toFixed(3)}/TB`;
    parts.push(`${source}${fade}[o${i}]`);
    const y = o.slide ? `'${Math.round(o.y)}+1920*(1-${slideOf(o.start, o.end)})'` : Math.round(o.y);
    parts.push(`[${label}][o${i}]overlay=x=${Math.round(o.x)}:y=${y}:eof_action=pass:repeatlast=0[b${k + 1}]`);
    label = `b${k + 1}`;
    // Once the text behind you is laid, you go back on top of it (through your matte).
    if (depth && k + 1 === behind.length) {
      parts.push(`[${label}][you]overlay=0:0:shortest=1[bp]`);
      label = 'bp';
    }
  });
  if (splitFile && splitWindows.length) {
    // Each window reads only its own part of the split picture: the top window (fading in and out)
    // and the clip half below it (rising and falling); your frame moves up under them.
    const windows = joinWindows(splitWindows);
    const clipH = 1920 - splitPresH;
    parts.push(`[${splitInput}:v]setpts=PTS-STARTPTS,split=${windows.length}${windows.map((_, w) => `[sp${w}]`).join('')}`);
    windows.forEach(([a, b], w) => {
      const e = slideOf(a, b);
      const out = (b - SLIDE).toFixed(3);
      parts.push(`[sp${w}]trim=start=${a.toFixed(3)}:end=${b.toFixed(3)},split=2[st${w}][sb${w}]`);
      parts.push(`[st${w}]crop=1080:${splitPresH}:0:0,format=yuva420p,fade=t=in:st=${a.toFixed(3)}:d=${SLIDE}:alpha=1,fade=t=out:st=${out}:d=${SLIDE}:alpha=1[top${w}]`);
      parts.push(`[sb${w}]crop=1080:${clipH}:0:${splitPresH}[half${w}]`);
      if (lift > 0) {
        parts.push(`[${label}]split=2[m${w}][n${w}]`, `[m${w}][n${w}]overlay=x=0:y='-${lift}*${e}':enable='between(t\\,${a.toFixed(3)}\\,${b.toFixed(3)})'[up${w}]`);
        label = `up${w}`;
      }
      parts.push(`[${label}][half${w}]overlay=x=0:y='${splitPresH}+${clipH}*(1-${e})':eof_action=pass:repeatlast=0[hb${w}]`);
      parts.push(`[hb${w}][top${w}]overlay=x=0:y=0:eof_action=pass:repeatlast=0[sw${w}]`);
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

/** A still for the cover (with its size): the photo itself, or a frame ~1 s into the clip. */
export async function presenterStill({ dir, pkg, asset, sourceFile = null }) {
  let file = asset.path;
  if (pkg.presenter.mode !== 'photo') {
    // The clip as used in the video (cut, or with its studio background), else the upload.
    file = path.join(dir, 'cover_src.png');
    await ffmpeg(['-ss', '1', '-i', sourceFile ?? asset.path, '-frames:v', '1', file], { cwd: dir, timeoutMs: 60_000 });
  }
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  return { file, width: v.width, height: v.height };
}
