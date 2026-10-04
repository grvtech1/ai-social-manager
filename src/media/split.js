// Split-screen video: one continuous presenter strip on top (your photo with gentle motion and
// a live voice waveform, or your camera / AI-avatar clip cropped to your face) and the clip
// half below (stock clip, screen recording, or the scene's animated visual), stacked into the
// 1080×1920 master before captions and the progress bar are burned in.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';
import { FACE_FEATHER, svgToPng } from './slides.js';

const FPS = 30;
const SEG = ['-c:v', 'libx264', '-preset', 'superfast', '-crf', '16', '-r', String(FPS), '-g', String(FPS / 2), '-bf', '2', '-pix_fmt', 'yuv420p', '-an'];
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

export async function encodePresenter({ dir, settings, pkg, asset, sourceFile = null, total, narrationWav, frame, sceneStarts = [], faceAt = FACE_AT, shift = 0, faceY: faceAtY = null }) {
  const out = path.join(dir, 'presenter.mp4');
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
  // hold the last frame if it is a little short, and punch in 7 % on every other point — the
  // classic talking-head edit that hides cuts and keeps the eye moving.
  const src = sourceFile ?? asset.path;
  const punch = settings.presenter.jumpZoom ? jumpZoom(w, h, sceneStarts, total) : '';
  // Phone clips are often full-range: convert to standard range before the cards go on top.
  const hold = `scale=out_range=tv,setsar=1,fps=${FPS},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${dur}`;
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
    graph = `[0:v]${faceCrop(w, h, faceY, faceAt)},${hold}${punch},format=yuv420p`;
  }
  if (mode === 'avatar') {
    const tag = avatarTagPng(dir, settings);
    const y = Math.min(h - 80, settings.production.safeArea.top + 24);
    const tagInput = shift ? 2 : 1; // after the clip (0) and, when pushed down, the mask (1)
    inputs.push('-i', tag);
    graph += `[c];[c][${tagInput}:v]overlay=${settings.production.safeArea.left}:${y},format=yuv420p`;
  }
  await ffmpeg([...inputs, '-filter_complex', `${graph}[v]`, '-map', '[v]', ...SEG, '-t', dur, out], { cwd: dir, timeoutMs: 20 * 60_000 });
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

/** Scale up 7 % during every other scene (time-based), then crop back to W×H, centred. */
function jumpZoom(w, h, sceneStarts, total) {
  const ranges = [];
  for (let i = 1; i < sceneStarts.length; i += 2) ranges.push([sceneStarts[i], sceneStarts[i + 1] ?? total]);
  if (!ranges.length) return '';
  const on = ranges.map(([a, b]) => `between(t\\,${a.toFixed(3)}\\,${b.toFixed(3)})`).join('+');
  const z = `(1+0.07*gt(${on}\\,0))`;
  return `,scale=w='trunc(${w}*${z}/2)*2':h='trunc(${h}*${z}/2)*2':eval=frame,crop=${w}:${h}`;
}

/** A stock clip filling the clip half (looped if shorter than the scene). */
export async function encodeStockClip({ dir, index, asset, duration, frame, tag = null }) {
  const out = path.join(dir, `clip_${index}.mp4`);
  const w = 1080;
  const h = frame.clipH;
  // A soft dark band under the seam keeps the caption readable over busy footage.
  const band = frame.top > 0 ? `,drawbox=x=0:y=0:w=iw:h=${Math.round(frame.top * 1.4)}:color=black@0.35:t=fill` : '';
  const base = `[0:v]${coverCrop(w, h, 0.5)},setsar=1,fps=${FPS},scale=out_range=tv${band},format=yuv420p`;
  // An AI clip carries its "AI-generated" tag for as long as it is on screen.
  const graph = tag ? `${base}[c];[1:v]format=rgba[t];[c][t]overlay=${tag.x}:${tag.y},format=yuv420p[v]` : `${base}[v]`;
  const inputs = ['-stream_loop', '-1', '-t', (duration + 0.5).toFixed(3), '-i', asset.path, ...(tag ? ['-i', tag.file] : [])];
  await ffmpeg([...inputs, '-filter_complex', graph, '-map', '[v]', ...SEG, '-t', duration.toFixed(3), out], { cwd: dir, timeoutMs: 10 * 60_000 });
  return out;
}

/** Concatenate clip-half segments, stack under the presenter, draw the seam line. */
export async function stackSplit({ dir, presenterFile, clipFiles, settings, frame, total }) {
  fs.writeFileSync(path.join(dir, 'clips.txt'), clipFiles.map((f) => `file '${path.basename(f)}'`).join('\n'), 'utf8');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'clips.txt', '-c', 'copy', 'clips.mp4'], { cwd: dir });
  // A faint seam line: the track of the progress bar, which finalMux draws in the accent.
  await ffmpeg(
    ['-i', path.basename(presenterFile), '-i', 'clips.mp4',
      '-filter_complex', `[0:v]setpts=PTS-STARTPTS[a];[1:v]setpts=PTS-STARTPTS[b];[a][b]vstack=inputs=2,drawbox=x=0:y=${frame.presH - 3}:w=iw:h=6:color=white@0.22:t=fill,format=yuv420p[v]`,
      '-map', '[v]', ...SEG, '-t', total.toFixed(3), 'video.mp4'],
    { cwd: dir, timeoutMs: 20 * 60_000 }
  );
  return path.join(dir, 'video.mp4');
}

/**
 * Face-first layout: your full-frame clip with timed overlays on top: floating visual cards
 * (one per reveal step) and the white-box hook line. Each overlay fades in quickly, so the
 * picture changes every few seconds while your face stays on screen.
 * @param overlays [{ file, x, y, start, end, fadeIn }]
 */
export async function composeFace({ dir, presenterFile, overlays, total }) {
  const inputs = ['-i', path.basename(presenterFile)];
  // Each card PNG is decoded once and repeated in memory for its own window only (timestamps
  // shifted to its start); outside the window the overlay passes your clip through untouched.
  // (Looping the PNG inputs for the whole video decoded every card 30× a second: ~12× slower.)
  // Video overlays (AI clips shown as full-screen cutaways) are read only for their own window,
  // looped if shorter than the point they illustrate.
  for (const o of overlays) {
    if (o.video) inputs.push('-stream_loop', '-1', '-t', (o.end - o.start + 0.5).toFixed(3), '-i', o.file);
    else inputs.push('-framerate', String(FPS), '-i', path.basename(o.file));
  }
  const parts = ['[0:v]setpts=PTS-STARTPTS[b0]'];
  overlays.forEach((o, i) => {
    const n = Math.max(1, Math.round((o.end - o.start) * FPS));
    const fade = o.fadeIn ? `,fade=in:st=${o.start.toFixed(3)}:d=0.18:alpha=1` : '';
    const source = o.video
      ? `[${i + 1}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=${FPS},scale=out_range=tv,format=yuva420p,trim=duration=${(o.end - o.start).toFixed(3)},setpts=PTS-STARTPTS+${o.start.toFixed(3)}/TB`
      : `[${i + 1}:v]format=rgba,loop=loop=${n - 1}:size=1:start=0,setpts=N/${FPS}/TB+${o.start.toFixed(3)}/TB`;
    parts.push(`${source}${fade}[o${i}]`);
    parts.push(`[b${i}][o${i}]overlay=${Math.round(o.x)}:${Math.round(o.y)}:eof_action=pass:repeatlast=0[b${i + 1}]`);
  });
  parts.push(`[b${overlays.length}]format=yuv420p[v]`);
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
