// Render stage: narration → timed scenes → slides → captions → FFmpeg master (1080×1920 H.264/AAC).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { assertDiskSpace } from '../ops/prune.js';
import { canonicalJson, newId, nowIso, parseJson, sha256, sha256File } from '../core/util.js';
import { conflict, MissingRequirementError } from '../core/errors.js';
import { currentVersion, getItem } from '../content/store.js';
import { transition } from '../content/states.js';
import { renderFingerprintInput } from '../content/package-schema.js';
import { coverFaceSvg, coverSplitSvg, coverSvg, FACE_FULL_AT, faceFrame, facePlacement, floatingCardSvg, hookBoxSvg, layoutFrame, sceneSvg, splitFrame, svgToPng, VIDEO_CANVAS } from './slides.js';
import { buildAss, chunkNarration, expandWords, lineFitter, sentenceCues, spokenSentenceCues, timeChunks, toSrt, toVtt, wordTimedCues } from './captions.js';
import { composeFace, displaySize, encodePresenter, encodeStockClip, labelTagPng, presenterStill, stackSplit, studioLift } from './split.js';
import { studioClip, studioStats, STUDIO_PIPELINE_VERSION } from './matte.js';
import { darkLevel } from './haze.js';
import { applyScriptWords, hearRecording, markersFromPauses, timeFromHeard } from './timing.js';
import { alignScenes, mergePauses } from './sentence-timing.js';
import { applyCuts, isFiller, keptSeconds, planCuts, remapTime } from './tighten.js';
import { detectPauses, fitWordsToPauses, recordingLevels } from './silence.js';
import { cleanVoice } from './voice-clean.js';
import { missingSpokenFacts } from './facts.js';
import { presenterMode } from '../content/presenter.js';
import { audioStats, durationOf, ffmpeg, probe } from './ffmpeg.js';
import { normaliseWav, synthesiseScenes } from './tts.js';
import { FONT_ASSETS } from './fonts.js';
import { hookLineOf } from '../qc/hook.js';

const FPS = 30;
const LOCKED_STATES = new Set(['approved', 'scheduled', 'uploading', 'published']);

// A narration recording attached to the item always wins over synthetic voice.
const usesUpload = (settings, narrationAsset) => settings.production.voice.provider === 'upload' || Boolean(narrationAsset);

const CLIP_VOICE = new Set(['camera', 'avatar']);

/** Share of letters that are Latin (0..1); 0 for no text. */
export function latinShare(text) {
  const letters = String(text ?? '').match(/\p{L}/gu) ?? [];
  return letters.length ? letters.filter((c) => /\p{Script=Latin}/u.test(c)).length / letters.length : 0;
}

function renderSettings(settings, narrationAsset, pkg = null) {
  const p = settings.production;
  const mode = pkg ? presenterMode(pkg) : 'none';
  const voice = CLIP_VOICE.has(mode)
    ? { provider: 'presenter_clip' }
    : usesUpload(settings, narrationAsset) ? { provider: 'upload', sha256: narrationAsset?.sha256 ?? null } : p.voice;
  const recorded = voice.provider === 'upload' || voice.provider === 'presenter_clip';
  return {
    voice,
    // Only present when they matter, so existing renders keep their fingerprints.
    ...(recorded ? { timing: p.timing, tighten: p.tighten, cleanup: p.cleanup } : {}),
    ...(recorded && settings.cloud?.enabled && settings.cloud?.voiceEnhance ? { voiceAi: 'mossformer2-se-48k' } : {}),
    ...(mode !== 'none' ? { split: { presenterHeight: settings.presenter.presenterHeight, speakingIndicator: settings.presenter.speakingIndicator, jumpZoom: settings.presenter.jumpZoom } } : {}),
    ...(CLIP_VOICE.has(mode) ? { cameraLayout: settings.presenter.cameraLayout, sfx: p.sfx } : {}),
    ...(CLIP_VOICE.has(mode) && pkg.presenter?.background === 'studio' ? { studioPipeline: STUDIO_PIPELINE_VERSION } : {}),
    captions: p.captions,
    safeArea: p.safeArea,
    motion: p.motion,
    progressBar: p.progressBar,
    pad: p.scenePadSeconds,
    music: p.music,
    colors: settings.brand.colors,
    brand: settings.brand.name,
    handles: settings.brand.handles,
  };
}

function sourceLineFor(scene, pkg) {
  const sourceIds = new Set(pkg.claims.filter((c) => scene.claimIds.includes(c.id)).flatMap((c) => c.sourceIds));
  const publishers = [...new Set(pkg.sources.filter((s) => sourceIds.has(s.id)).map((s) => s.publisher))];
  return publishers.length ? `Source: ${publishers.join(', ')}` : null;
}

function assetRow(db, id) {
  return id ? db.get('SELECT * FROM assets WHERE id = ?', id) : null;
}

function fontsDirFor(dir) {
  const rel = path.relative(dir, paths.fonts).split(path.sep).join('/');
  if (!rel.includes(':')) return rel;
  const local = path.join(dir, 'fonts');
  fs.mkdirSync(local, { recursive: true });
  for (const f of fs.readdirSync(paths.fonts).filter((n) => n.endsWith('.ttf'))) fs.copyFileSync(path.join(paths.fonts, f), path.join(local, f));
  return 'fonts';
}

const ZOOM_SOURCE = '1188:2112'; // 1.1× upscale keeps the slow zoom smooth (no 1-px stepping)
const MAX_SPEEDUP = 3;
const SCENE_ENCODE_CONCURRENCY = 3; // ~400 MB RAM per FFmpeg process at this size

/** Run `fn` over `items` with at most `limit` in flight; results keep input order. */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const VOICE_LICENSES = {
  sapi: 'Windows built-in voice — review Microsoft terms for commercial publishing',
  kokoro: 'Kokoro-82M, Apache-2.0 (commercial use allowed)',
  upload: 'Creator-owned recording',
  camera: 'Creator-owned recording (camera)',
  avatar: 'Creator-owned voice; AI-animated avatar of the creator',
};

function elementTexts(visual) {
  switch (visual.type) {
    case 'title':
      return [visual.headline, visual.sub ?? ''];
    case 'bullets':
      return [visual.heading, ...visual.items];
    case 'flow':
      return visual.heading ? [visual.heading, ...visual.steps] : visual.steps;
    case 'compare':
      return [`${visual.leftLabel} ${visual.leftText}`, `${visual.rightLabel} ${visual.rightText}`];
    case 'stat':
      return [visual.value, visual.label];
    case 'code':
      return visual.lines;
    default:
      return [];
  }
}

/**
 * When each reveal step appears inside a scene. Elements appear when the narration first
 * mentions their key word (estimated from character position); otherwise evenly spaced.
 * Prompt cards "type" line groups at a steady pace.
 */
const FILLER = new Set(['your', 'with', 'that', 'this', 'what', 'from', 'into', 'have', 'they', 'them', 'then', 'than', 'when', 'will', 'just', 'more', 'most', 'much', 'some', 'very', 'about', 'there', 'their', 'which', 'would', 'could', 'should']);
// Where a new clause starts for card reveals: a sentence end, or a colon/semicolon ("likho: Sirf…").
// (Caption chunks use the narrower SENTENCE_END in captions.js: they may break at a colon, but need not.)
const CLAUSE_END = /[.!?…:;]["'’)]*$/;
const FIRST_ITEM_BY = 0.8; // a heading never sits alone longer than this
const MAX_GAP = 3; // nor does any element wait longer than this after the previous one

export function revealTimes(visual, narration, speech, steps, wordTimes = null) {
  if (steps <= 1) return [0];
  if (visual.type === 'prompt') {
    const pace = Math.min(0.55, (speech * 0.6) / steps);
    return Array.from({ length: steps }, (_, k) => k * pace);
  }
  const lower = narration.toLowerCase();
  const els = elementTexts(visual);
  const startsWithHeading = visual.type === 'bullets' || (visual.type === 'flow' && Boolean(visual.heading));
  const times = [0];
  let cursor = 0;
  let cursorWord = 0;
  for (let k = 1; k < steps; k += 1) {
    let t = speech * (k / steps) * 0.95;
    const words = String(els[k] ?? '').toLowerCase().match(/[a-z0-9']{4,}/g) ?? [];
    const key = words.filter((w) => !FILLER.has(w)).sort((a, b) => b.length - a.length)[0] ?? words[0];
    const spoken = key && wordTimes ? wordTimes.findIndex((w, wi) => wi >= cursorWord && w.text.toLowerCase().includes(key)) : -1;
    if (spoken >= 0) {
      // Measured voice: show the point as the sentence that names it begins (walking back to
      // the word after the last sentence end); with no punctuation to go by, at its key word.
      let first = spoken;
      while (first > cursorWord && !CLAUSE_END.test(wordTimes[first - 1].text)) first -= 1;
      const sentenceKnown = first > 0 && CLAUSE_END.test(wordTimes[first - 1].text);
      t = wordTimes[sentenceKnown ? first : spoken].startRel - 0.15;
      cursorWord = spoken + 1;
    } else if (key) {
      const idx = lower.indexOf(key, cursor);
      if (idx >= 0) {
        t = (speech * idx) / Math.max(1, lower.length) - 0.15;
        cursor = idx + key.length;
      }
    }
    if (k === 1 && startsWithHeading) t = Math.min(t, FIRST_ITEM_BY);
    t = Math.min(t, times[k - 1] + MAX_GAP);
    times.push(Math.min(Math.max(t, times[k - 1] + 0.6), Math.max(times[k - 1] + 0.3, speech - 0.25)));
  }
  return times;
}

function motionFilter({ settings, frames, isHook, canvas = VIDEO_CANVAS }) {
  const motion = settings.production.motion;
  const bg = `0x${settings.brand.colors.background.slice(1)}`;
  if (motion === 'dynamic') {
    // Hook "slams" in from 112 % for ~0.27 s, then every scene drifts in slowly (3.5 %).
    const z = isHook
      ? `if(lt(on\\,8)\\,1.12-0.12*on/8\\,1+0.035*(on-8)/${frames})`
      : `1+0.035*on/${frames}`;
    const fade = isHook ? '' : `,fade=t=in:st=0:d=0.12:color=${bg}`;
    const source = canvas === VIDEO_CANVAS ? ZOOM_SOURCE : `${Math.round(canvas.w * 0.55) * 2}:${Math.round(canvas.h * 0.55) * 2}`;
    return `fps=${FPS},scale=${source},zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${canvas.w}x${canvas.h}:fps=${FPS},format=yuv420p${fade}`;
  }
  if (motion === 'subtle' && !isHook) return `fps=${FPS},format=yuv420p,fade=t=in:st=0:d=0.18:color=${bg}`;
  return `fps=${FPS},format=yuv420p`;
}

async function encodeScene({ dir, index, steps, duration, settings, asset, videoRect, recording = null, canvas = VIDEO_CANVAS, prefix = 'seg' }) {
  const out = path.join(dir, `${prefix}_${index}.mp4`);
  const tune = settings.production.motion === 'dynamic' ? [] : ['-tune', 'stillimage'];
  // Segments are re-encoded by the final pass, so they favour speed and keep extra quality.
  const common = ['-c:v', 'libx264', '-preset', 'superfast', ...tune, '-crf', '16', '-r', String(FPS), '-g', String(FPS / 2), '-bf', '2', '-pix_fmt', 'yuv420p', '-an', '-t', duration.toFixed(3), out];
  if (asset?.kind === 'screen_recording' && videoRect) {
    const { x, y, w, h } = videoRect;
    const ew = w - (w % 2);
    const eh = h - (h % 2);
    const start = recording?.clipStart ?? 0;
    const speed = recording?.factor ?? 1;
    await ffmpeg(
      ['-loop', '1', '-framerate', String(FPS), '-t', duration.toFixed(3), '-i', steps[0].file, '-i', asset.path,
        '-filter_complex', `[1:v]trim=start=${start.toFixed(3)},setpts=(PTS-STARTPTS)/${speed.toFixed(4)},scale=${ew}:${eh}:force_original_aspect_ratio=decrease,pad=${ew}:${eh}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${FPS},tpad=stop_mode=clone:stop_duration=${duration.toFixed(3)}[r];[0:v][r]overlay=${x}:${y}:shortest=1,format=yuv420p[v]`,
        '-map', '[v]', ...common],
      { cwd: dir }
    );
    return out;
  }
  // Reveal steps become a timed image sequence (concat demuxer), then one motion pass.
  const list = path.join(dir, `steps_${index}.txt`);
  const lines = steps.map((s, i) => `file '${path.basename(s.file)}'\nduration ${(((steps[i + 1]?.start ?? duration) - s.start)).toFixed(3)}`);
  lines.push(`file '${path.basename(steps.at(-1).file)}'`);
  fs.writeFileSync(list, lines.join('\n'), 'utf8');
  const frames = Math.max(1, Math.round(duration * FPS));
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', path.basename(list), '-vf', motionFilter({ settings, frames, isHook: index === 0, canvas }), ...common], { cwd: dir });
  return out;
}

/** Fit a screen recording to its scene: speed up (≤3×), extend the scene, or trim. */
async function planRecording(asset, visual, sceneDuration) {
  const total = await durationOf(asset.path);
  const clipStart = Math.min(Math.max(0, Number(visual.clipStart ?? 0)), Math.max(0, total - 0.5));
  const available = Math.max(0.5, total - clipStart);
  const fit = visual.fit ?? 'speed';
  if (fit === 'extend') return { clipStart, factor: 1, duration: Math.max(sceneDuration, Math.min(available, sceneDuration + 25)), cut: available > sceneDuration + 25 };
  if (fit === 'trim' || available <= sceneDuration) return { clipStart, factor: 1, duration: sceneDuration, cut: available > sceneDuration };
  const factor = Math.min(MAX_SPEEDUP, available / sceneDuration);
  return { clipStart, factor, duration: sceneDuration, cut: available / factor > sceneDuration + 0.05, speedUp: factor };
}

/** Hindi/Hinglish scripts need a voice that can speak them (Kokoro and English Windows voices cannot). */
function assertVoiceSpeaksLanguage(settings, pkg, narrationAsset) {
  const lang = pkg.language ?? 'en';
  if (lang === 'en' || usesUpload(settings, narrationAsset) || CLIP_VOICE.has(presenterMode(pkg))) return;
  const v = settings.production.voice;
  const hindiSapi = v.provider === 'sapi' && /hindi|kalpana|hemant|swara|madhur|hi-in/i.test(v.sapiVoice ?? '');
  if (v.provider === 'kokoro' || (v.provider === 'sapi' && !hindiSapi) || v.provider === 'piper') {
    throw new MissingRequirementError(
      `This video is in ${lang}, but the "${v.provider}" voice only speaks English`,
      'Record the narration yourself (Studio → Add narration / media) — best for Hinglish — or pick ElevenLabs (multilingual) or a Hindi Windows voice in Setup → Production & voice.'
    );
  }
}

/**
 * Build per-scene speech and scene durations. Your own recordings (a voice upload, or the
 * audio of your camera / avatar clip) are timed from the words you actually said; synthetic
 * voices are measured per scene.
 */
async function buildAudio({ db, secrets, settings, pkg, dir, contentId, jobId, narrationAsset, presenterAsset, log }) {
  const pad = settings.production.scenePadSeconds;
  const mode = presenterMode(pkg);
  const clipVoice = CLIP_VOICE.has(mode);
  if (clipVoice || usesUpload(settings, narrationAsset)) {
    const source = clipVoice ? presenterAsset : narrationAsset;
    if (!source) {
      throw new MissingRequirementError(
        clipVoice ? `Waiting for your ${mode === 'avatar' ? 'AI avatar' : 'camera'} clip` : 'Waiting for your voice recording',
        clipVoice ? 'Studio → Presenter & clips → upload the clip of you speaking this script.' : 'Studio → Record voice, or choose a voice in Setup → Production & voice.'
      );
    }
    const rawWav = path.join(dir, 'narration_src.wav');
    await normaliseWav(source.path, rawWav);
    let total = await durationOf(rawWav);
    const stored = parseJson(source.meta_json, {})?.markers;
    let markers = Array.isArray(stored) && stored.length <= 20 && stored.every(Number.isFinite) ? stored : null;
    // Real pauses, measured from the sound. They give the noise floor for the clean-up, drive
    // the jump cuts and correct Whisper's word times (it stretches words over pauses).
    let pauses = [];
    try {
      pauses = await detectPauses(rawWav, total);
    } catch (err) {
      log(`pause detection skipped (${err.message.slice(0, 200)})`, null, 'warn');
    }
    const rawPauses = pauses;
    const recording = await recordingLevels(rawWav).catch(() => null);
    // Voice clean-up (classic audio processing; same length, timing preserved).
    let srcWav = rawWav;
    let cleanup = null;
    if (settings.production.cleanup?.enabled) {
      try {
        const c = await cleanVoice({ dir, wav: rawWav, pauses });
        srcWav = c.wav;
        cleanup = { floorDb: c.floorDb, reductionDb: c.nr, delayCompensatedMs: Math.round(c.delaySamples / 48) };
        log(`voice clean-up: noise floor ${c.floorDb ?? 'n/a'} dB, noise reduction ${c.nr} dB, filter delay ${cleanup.delayCompensatedMs} ms compensated`);
        pauses = await detectPauses(srcWav, total).catch(() => pauses);
      } catch (err) {
        log(`voice clean-up skipped (${err.message.slice(0, 200)})`, null, 'warn');
      }
    }
    const hearing = await hearRecording({ wav: srcWav, language: pkg.language, settings, log });
    let heard = hearing.heard;
    if (heard && pauses.length) heard = { ...heard, words: fitWordsToPauses(heard.words, pauses) };
    // Spoke freely without "next point" markers? Split scenes at your pauses between points.
    if (!markers && heard) {
      markers = markersFromPauses(heard, pkg.scenes, total);
      if (markers) log('scenes split at your pauses between points (spoken in your own words)');
    }
    // The original timeline, kept for sentence timing (jump cuts change `total` and `markers`).
    // Sentences are placed on the pauses of both tracks: the cleaned track loses the short
    // gaps between words read out one by one, the raw track can miss a pause under room noise.
    const origTotal = total;
    const origMarkers = markers;
    const origPauses = mergePauses(rawPauses, pauses);
    let cutSegs = null;
    let wav = srcWav;
    let presenterFile = clipVoice ? source.path : null;
    let tightened = null;
    // Jump cuts: remove long pauses like a human editor (picture and sound cut together). An
    // avatar clip's pauses were placed on purpose (the script's delivery), so it keeps them.
    const tg = settings.production.tighten;
    if (tg?.enabled && pauses.length && mode !== 'avatar') {
      // "um"/"uh" are only removed when the transcript can be trusted word by word (English
      // in Latin letters); otherwise only measured silences are cut, so speech is never lost.
      const trusted = heard && pkg.language === 'en' && latinShare(heard.text) >= 0.8;
      const fillers = trusted ? heard.words.filter((w) => isFiller(w.text) && Number.isFinite(w.start) && Number.isFinite(w.end)).map((w) => [w.start, w.end]) : [];
      const segs = planCuts({ pauses, fillers, total, maxPause: tg.maxPause });
      const removed = total - keptSeconds(segs);
      if (removed >= 0.4) {
        try {
          const cut = await applyCuts({ dir, wav: srcWav, video: clipVoice ? source.path : null, segs });
          wav = cut.wav;
          presenterFile = cut.video ?? presenterFile;
          // Fillers that were cut out of the audio leave the captions too (one inside a kept phrase stays).
          const kept = (w) => segs.some(([s, e]) => (w.start + w.end) / 2 >= s && (w.start + w.end) / 2 < e);
          if (heard) heard = { ...heard, words: heard.words.filter((w) => !isFiller(w.text) || kept(w)).map((w) => ({ ...w, start: remapTime(w.start, segs), end: remapTime(w.end, segs) })) };
          markers = markers ? markers.map((m) => remapTime(m, segs)) : null;
          tightened = { removedSeconds: Math.round(removed * 10) / 10, cuts: segs.length - 1 };
          cutSegs = segs;
          total = await durationOf(wav);
          log(`jump cuts: removed ${tightened.removedSeconds}s of pauses in ${tightened.cuts} cut(s)`);
        } catch (err) {
          // Jump cuts are an improvement, never a reason to fail: keep the recording as it is.
          log(`jump cuts skipped (${err.message.slice(0, 200)})`, null, 'warn');
        }
      }
    }
    let timing = timeFromHeard({ heard, total, scenes: pkg.scenes, markers, note: hearing.note });
    // Sentence timing from your pauses, where the words themselves could not be timed (Hinglish,
    // or a recording that strays from the script): measured on the original recording, then
    // moved through the jump cuts. An improvement only: it never fails a render.
    let scriptWords = null;
    let sentenceTiming = null;
    const timingAsHeard = timing;
    if (timing.method !== 'whisper_aligned') {
      try {
        let sceneMarkers = origMarkers;
        // No usable "next point" markers: the pauses between your sentences place the scenes too.
        if (timing.method === 'estimated_from_word_count') {
          const bounds = alignScenes({ scenes: pkg.scenes, total: origTotal, pauses: origPauses })?.bounds ?? null;
          if (bounds) {
            sceneMarkers = bounds;
            timing = timeFromHeard({ heard, total, scenes: pkg.scenes, markers: bounds.map((b) => (cutSegs ? remapTime(b, cutSegs) : b)), note: hearing.note });
            log('scenes split at the pauses between your sentences');
          }
        }
        ({ scriptWords } = applyScriptWords({ scenes: pkg.scenes, total: origTotal, markers: sceneMarkers, pauses: origPauses, segs: cutSegs }));
        if (scriptWords.some((w) => w !== null)) sentenceTiming = 'pauses';
      } catch (err) {
        // All or nothing: scenes and captions go back to one consistent timing.
        timing = timingAsHeard;
        scriptWords = null;
        sentenceTiming = null;
        log(`sentence timing skipped (${err.message.slice(0, 200)})`, null, 'warn');
      }
    }
    const provider = clipVoice ? mode : 'upload';
    const voiceLabel = clipVoice ? `Your voice (${mode === 'avatar' ? 'AI avatar clip' : 'camera recording'}: ${source.original_name})` : `Your recorded narration: ${source.original_name}`;
    log(`using ${clipVoice ? `the ${mode} clip's audio` : 'your narration'} (${total.toFixed(1)}s), timing: ${timing.method}${sentenceTiming ? ', sentence timing: pauses' : ''}`);
    return { mode: 'upload', speech: timing.durations, durations: timing.durations, words: timing.words, timing: { ...timing, scriptWords, sentenceTiming }, tightened, cleanup, recording, files: null, singleFile: wav, presenterFile, provider, voiceLabel, costUsd: 0 };
  }
  const tts = await synthesiseScenes({ scenes: pkg.scenes, dir, settings, db, secrets, jobId, contentId });
  const speech = [];
  for (const f of tts.files) speech.push(await durationOf(f.file));
  const durations = speech.map((s, i) => Math.max(1.2, s + (i === 0 ? pad / 2 : pad)));
  log(`narration synthesised (${tts.voiceLabel}): ${speech.reduce((a, b) => a + b, 0).toFixed(1)}s of speech`);
  return { mode: 'tts', speech, durations, files: tts.files.map((f) => f.file), singleFile: null, provider: tts.provider, voiceLabel: tts.voiceLabel, costUsd: tts.costUsd };
}

async function mixAudio({ dir, audio, total }) {
  const out = path.join(dir, 'narration.wav');
  if (audio.singleFile) {
    await ffmpeg(['-i', audio.singleFile, '-af', `apad=whole_dur=${total.toFixed(3)}`, '-t', total.toFixed(3), '-ac', '1', '-ar', '48000', out], { cwd: dir });
    return out;
  }
  const inputs = audio.files.flatMap((f) => ['-i', f]);
  const pads = audio.files.map((_, i) => `[${i}:a]apad=whole_dur=${audio.durations[i].toFixed(3)}[a${i}]`).join(';');
  const concat = `${audio.files.map((_, i) => `[a${i}]`).join('')}concat=n=${audio.files.length}:v=0:a=1[out]`;
  await ffmpeg([...inputs, '-filter_complex', `${pads};${concat}`, '-map', '[out]', '-ac', '1', '-ar', '48000', out], { cwd: dir });
  return out;
}

const TARGET_LUFS = -14;
// Sample peaks at most -2 dBFS (true peaks stay under the -1.5 dBTP the platforms ask for).
const LIMITER = 'alimiter=limit=0.79:attack=1:release=50:level=false';

/**
 * Gain (dB) that brings the narration to -14 LUFS through the peak limiter: measured, applied,
 * re-measured and corrected (the limiter takes back a little on peaky voices). One-pass
 * loudnorm stopped a quiet, peaky phone recording at -17 LUFS, and overshot to -0.6 dBFS on
 * another. Extra boost beyond the first estimate is capped so speech is never squashed.
 */
async function loudnessGain(wav) {
  const { integratedLufs } = await audioStats(wav);
  if (!Number.isFinite(integratedLufs)) return 0;
  const first = TARGET_LUFS - integratedLufs;
  let gain = first;
  for (let i = 0; i < 2; i += 1) {
    const { stderr } = await ffmpeg(['-i', wav, '-af', `volume=${gain.toFixed(2)}dB,${LIMITER},ebur128`, '-f', 'null', '-'], { timeoutMs: 5 * 60_000 });
    const got = Number(stderr.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop()?.match(/-?[\d.]+/)?.[0]);
    if (!Number.isFinite(got) || Math.abs(TARGET_LUFS - got) < 0.3) break;
    gain = Math.min(first + 4, gain + (TARGET_LUFS - got));
  }
  return Math.round(Math.max(-20, Math.min(35, gain)) * 100) / 100;
}

/** A soft "whoosh" (filtered pink noise, ~0.45 s), made here: no sound library or licence. */
async function makeWhoosh(dir) {
  const file = path.join(dir, 'whoosh.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'anoisesrc=d=0.45:c=pink:r=48000:a=0.5', '-af', 'highpass=f=400,lowpass=f=6500,afade=t=in:d=0.22:curve=qsin,afade=t=out:st=0.22:d=0.23:curve=qsin,volume=-12dB', '-ac', '1', '-c:a', 'pcm_s16le', file], { cwd: dir });
  return file;
}

async function finalMux({ dir, settings, total, musicAsset, frame = null, sfxTimes = [] }) {
  const out = path.join(dir, 'final.mp4');
  const fontsDir = fontsDirFor(dir);
  const loud = `volume=${await loudnessGain(path.join(dir, 'narration.wav'))}dB`;
  const inputs = ['-i', 'video.mp4', '-i', 'narration.wav'];
  // Standard (limited-range, BT.709) video for the platforms: phones often record full range,
  // which looks crushed or washed out once uploaded.
  const norm = '[0:v]scale=out_range=tv:out_color_matrix=bt709,format=yuv420p';
  // A thin progress bar that fills across the whole video (just below the platform's top UI).
  // Split screens: the progress bar runs along the seam (never across the presenter's face).
  const barY = frame?.split ? frame.presH - 3 : settings.production.safeArea.top + 10;
  const accent = settings.brand.colors.accent.slice(1);
  const videoIn = settings.production.progressBar
    ? `${norm},drawbox=x=0:y=${barY}:w=iw:h=8:color=white@0.16:t=fill[pb0];color=c=0x${accent}:s=1080x8:r=${FPS}[pbc];[pb0][pbc]overlay=x='-w+w*t/${total.toFixed(3)}':y=${barY}:shortest=1[pb1];[pb1]`
    : `${norm},`;
  // Voice (+ music) at the measured gain → whooshes at their own level → the peak limiter.
  let audioGraph = `[1:a]aresample=48000,${loud}[pre]`;
  if (musicAsset) {
    inputs.push('-stream_loop', '-1', '-i', musicAsset.path);
    const vol = settings.production.music.volumeDb;
    audioGraph = `[1:a]aresample=48000,asplit=2[vo][sc];[2:a]aresample=48000,volume=${vol}dB[m];[m][sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[duck];[vo][duck]amix=inputs=2:duration=first:normalize=0,${loud}[pre]`;
  }
  if (sfxTimes.length) {
    const sfxInput = inputs.filter((x) => x === '-i').length;
    inputs.push('-i', path.basename(await makeWhoosh(dir)));
    // Each whoosh starts a little before its card lands, so it peaks as the card appears.
    const delays = sfxTimes.map((s) => Math.max(0, Math.round((s - 0.12) * 1000)));
    audioGraph += `;[${sfxInput}:a]aresample=48000,asplit=${delays.length}${delays.map((_, k) => `[w${k}]`).join('')}`;
    audioGraph += delays.map((ms, k) => `;[w${k}]adelay=delays=${ms}:all=1[d${k}]`).join('');
    audioGraph += `;[pre]${delays.map((_, k) => `[d${k}]`).join('')}amix=inputs=${delays.length + 1}:duration=first:normalize=0,${LIMITER}[a]`;
  } else {
    audioGraph += `;[pre]${LIMITER}[a]`;
  }
  await ffmpeg(
    [...inputs,
      '-filter_complex', `${videoIn}subtitles=filename=captions.ass:fontsdir=${fontsDir}[v];${audioGraph}`,
      '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-preset', settings.hardware.x264Preset, '-crf', '20', '-profile:v', 'high', '-level:v', '4.1', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-r', String(FPS), '-g', String(FPS / 2), '-bf', '2', '-maxrate', '8M', '-bufsize', '16M',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart', '-t', total.toFixed(3), out],
    { cwd: dir, timeoutMs: 20 * 60_000 }
  );
  return out;
}

function reuseRender(db, { contentId, versionId, fingerprint }) {
  const prior = db.get("SELECT * FROM renders WHERE content_id = ? AND fingerprint = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", contentId, fingerprint);
  if (!prior || !prior.video_path || !fs.existsSync(prior.video_path)) return null;
  const id = newId('rnd');
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, fingerprint, reused_from, dir, video_path, video_sha256, cover_path, srt_path, vtt_path, ass_path, duration_s, probe_json, timings_json, tts_provider, assets_json, cost_usd, created_at, finished_at)
     SELECT ?, content_id, ?, 'succeeded', fingerprint, id, dir, video_path, video_sha256, cover_path, srt_path, vtt_path, ass_path, duration_s, probe_json, timings_json, tts_provider, assets_json, 0, ?, ? FROM renders WHERE id = ?`,
    id, versionId, nowIso(), nowIso(), prior.id
  );
  return id;
}

/**
 * True when the current version would reuse an earlier render (same video, audio and captions
 * inputs), so a render request can be answered at once on this PC instead of in the cloud.
 */
export function canReuseRender(db, settings, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) return false;
  const narrationAsset = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", contentId);
  const fingerprint = sha256(canonicalJson(renderFingerprintInput(version.package, renderSettings(settings, narrationAsset, version.package))));
  const prior = db.get("SELECT video_path FROM renders WHERE content_id = ? AND fingerprint = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", contentId, fingerprint);
  return Boolean(prior?.video_path && fs.existsSync(prior.video_path));
}

const PRESENTER_KINDS = { photo: 'presenter_photo', camera: 'presenter_video', avatar: 'avatar_video' };

/** The presenter's file for a split video (a photo falls back to the default photo in Setup). */
function presenterAssetFor(db, settings, pkg) {
  const mode = presenterMode(pkg);
  const id = pkg.presenter.assetId ?? (mode === 'photo' ? settings.presenter.photoAssetId || null : null);
  const asset = assetRow(db, id);
  if (!asset) {
    throw new MissingRequirementError(
      mode === 'photo' ? 'No presenter photo yet' : `Waiting for your ${mode === 'avatar' ? 'AI avatar' : 'camera'} clip`,
      mode === 'photo' ? 'Setup → Presenter → upload your photo, or pick another presenter in Studio → Presenter & clips.' : 'Studio → Presenter & clips → upload the clip of you speaking this script.'
    );
  }
  if (asset.kind !== PRESENTER_KINDS[mode]) throw conflict(`The presenter file is a ${asset.kind}, not a ${PRESENTER_KINDS[mode]}`, 'Choose the right file in Studio → Presenter & clips.');
  return asset;
}

/** What fills a scene's clip half: its media, a stock clip, a screen recording, or its visual. */
function clipSourceFor(db, scene) {
  if (scene.visual.type === 'media') return { kind: 'media', asset: assetRow(db, scene.visual.assetId) };
  const b = scene.broll;
  if (b?.kind === 'stock' && b.assetId) return { kind: 'stock', asset: assetRow(db, b.assetId) };
  if (b?.kind === 'recording' && b.assetId) return { kind: 'recording', asset: assetRow(db, b.assetId) };
  if (b?.kind === 'ai' && b.assetId) return { kind: 'ai', asset: assetRow(db, b.assetId) };
  return { kind: 'visual', asset: null };
}

/**
 * 'face' (your camera/avatar clip full frame, floating cards), 'split' (presenter on top, clip
 * half below) or 'full' (no presenter). Moving footage (screen recordings, stock clips) needs
 * the clip half; a still screenshot fits a floating card, so it keeps the face-first layout.
 */
export function chooseLayout(db, settings, pkg) {
  const mode = presenterMode(pkg);
  if (mode === 'none') return 'full';
  const wantsFace = CLIP_VOICE.has(mode) && (pkg.presenter?.layout ?? settings.presenter.cameraLayout) === 'face';
  const moving = (s) => {
    const src = clipSourceFor(db, s);
    return src.kind === 'stock' || src.kind === 'recording' || src.asset?.kind === 'screen_recording';
  };
  return wantsFace && !pkg.scenes.some(moving) ? 'face' : 'split';
}

const assetUse = (a) => ({ kind: a.kind, name: a.original_name, origin: a.origin, license: a.license, attribution: a.attribution, usage_rights: a.usage_rights, assetId: a.id, privacy_checked: Boolean(a.privacy_checked) });
const relWords = (ws, start) => (ws ?? []).map((w) => ({ ...w, startRel: w.start - start }));
const OWN_VOICE = new Set(['upload', 'camera', 'avatar']);

export async function renderContent({ db, secrets, settings, contentId, jobId = null, log = () => {}, force = false }) {
  const item = getItem(db, contentId);
  if (LOCKED_STATES.has(item.state)) throw conflict(`Rendering is locked while content is "${item.state}"`, 'Edit the script (creating a new version) to change an approved video.');
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script to render yet', 'Generate or write the script first.');
  const pkg = version.package;
  const narrationAsset = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", contentId);
  const mode = presenterMode(pkg);
  const withPresenter = mode !== 'none';
  const layout = chooseLayout(db, settings, pkg);
  const face = layout === 'face';
  if (layout === 'split' && CLIP_VOICE.has(mode) && (pkg.presenter?.layout ?? settings.presenter.cameraLayout) === 'face') log('face-first layout skipped: screen recordings and stock clips need the split layout');
  const split = layout === 'split';
  const fingerprint = sha256(canonicalJson(renderFingerprintInput(pkg, renderSettings(settings, narrationAsset, pkg))));

  if (!force) {
    const reused = reuseRender(db, { contentId, versionId: version.id, fingerprint });
    if (reused) {
      log('video, audio and captions unchanged since the last render — reusing it (metadata-only edit)');
      if (item.state !== 'rendered') transition(db, contentId, 'rendered', { reason: `Render reused for v${version.version_no}` });
      return { renderId: reused, reused: true };
    }
  }

  assertDiskSpace(paths.data);
  const renderId = newId('rnd');
  const dir = path.join(paths.media, contentId, renderId);
  fs.mkdirSync(dir, { recursive: true });
  db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, created_at) VALUES (?, ?, ?, 'running', ?, ?, ?)", renderId, contentId, version.id, fingerprint, dir, nowIso());
  const started = Date.now();
  try {
    assertVoiceSpeaksLanguage(settings, pkg, narrationAsset);
    const presenterAsset = withPresenter ? presenterAssetFor(db, settings, pkg) : null;
    let audio = await buildAudio({ db, secrets, settings, pkg, dir, contentId, jobId, narrationAsset, presenterAsset, log });
    // Your camera clip in the designed studio: you cut out (locally), the room replaced; video and voice as recorded.
    let studioUsed = false;
    let studioFile = null;
    // Face-first with your face high in the clip: you are moved down inside the studio, so the
    // room still fills the top of the picture (moving the whole picture left a dark band there).
    let lifted = null;
    // A camera clip, or an avatar clip made from one (your lip-synced twin), can stand in the studio.
    if (CLIP_VOICE.has(mode) && pkg.presenter?.background === 'studio') {
      const video = audio.presenterFile ?? presenterAsset.path;
      const faceY = pkg.presenter.focusY ?? settings.presenter.focusY;
      const size = face ? await displaySize(video) : null;
      const lift = size ? studioLift(facePlacement({ ...size, faceY }), size.ih, faceY) : { lift: 0, faceY };
      const studio = await studioClip({ dir, video, settings, grade: pkg.presenter.studioGrade ?? 'neutral', lift: lift.lift, log });
      if (studio) {
        audio = { ...audio, presenterFile: studio };
        studioUsed = true;
        studioFile = studio;
        if (lift.lift) lifted = lift;
      }
    }
    // What the recording itself was like (QC turns it into advice for the next take): the sound
    // from buildAudio, plus for a camera clip how washed out it is and how bright the room is.
    const dark = audio.recording && mode === 'camera' ? await darkLevel(presenterAsset.path).catch(() => Number.NaN) : Number.NaN;
    const recording = audio.recording ? { ...audio.recording, dark: Number.isFinite(dark) ? dark : null, ...(studioFile ? studioStats(studioFile) : {}) } : null;
    log(`narration ready after ${Math.round((Date.now() - started) / 1000)}s`);
    const frame = face ? faceFrame(settings) : split ? splitFrame(settings) : layoutFrame(settings);
    const canvas = split || face ? frame.canvas : VIDEO_CANVAS;
    // The white-box hook line (face-first): the hook scene's headline, else the cover text.
    const hookLine = hookLineOf(pkg);
    // A transcript in the script's own alphabet (English recognised in Latin letters) can time
    // card reveals and captions word by word; Hinglish/Hindi use the script's words instead.
    const transcriptFits = pkg.language === 'en' && latinShare(audio.timing?.heardText) >= 0.8;
    const faceOverlays = [];
    const sa = settings.production.safeArea;
    let aiTagFile = null;
    const aiTag = () => (aiTagFile ??= labelTagPng(dir, settings, 'AI-generated', 'tag_ai.png'));

    // Screen recordings are fitted to their scene first: a scene may be extended (TTS only),
    // so durations must be final before audio is mixed and the total is known.
    const recordingPlans = {};
    const recordingNotes = [];
    for (const [i, scene] of pkg.scenes.entries()) {
      const src = clipSourceFor(db, scene);
      if (src.asset?.kind !== 'screen_recording') continue;
      const wanted = scene.visual.type === 'media' ? scene.visual : { fit: 'speed' };
      const visual = audio.mode === 'upload' && wanted.fit === 'extend' ? { ...wanted, fit: 'speed' } : wanted;
      const plan = await planRecording(src.asset, visual, audio.durations[i]);
      recordingPlans[i] = plan;
      audio = { ...audio, durations: audio.durations.map((d, k) => (k === i ? plan.duration : d)) };
      if (plan.speedUp) recordingNotes.push({ sceneId: scene.id, note: `recording sped up ${plan.speedUp.toFixed(1)}×` });
      if (plan.cut) recordingNotes.push({ sceneId: scene.id, note: 'recording is longer than its scene and was cut — trim it, choose "extend", or set a start time' });
    }
    const total = audio.durations.reduce((a, b) => a + b, 0);
    await mixAudio({ dir, audio, total });

    const slideIssues = [];
    const usedAssets = presenterAsset ? [assetUse(presenterAsset)] : [];
    const encodes = [];
    let t = 0;
    const timings = [];
    const tScenes = Date.now();
    for (const [i, scene] of pkg.scenes.entries()) {
      const src = clipSourceFor(db, scene);
      if (src.asset) usedAssets.push(assetUse(src.asset));
      const duration = audio.durations[i];
      if (split && src.kind === 'stock') {
        if (!src.asset || !fs.existsSync(src.asset.path)) throw conflict(`The stock clip for scene ${i + 1} is missing`, 'Pick another clip in Studio → Presenter & clips.');
        encodes.push({ stock: true, index: i, asset: src.asset, duration });
        timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: [0], clip: 'stock' });
        t += duration;
        continue;
      }
      // An AI clip (e.g. Veo) you generated: full screen in face-first and full videos, the clip
      // half in split ones, with its "AI-generated" tag. Your face still opens a face-first video.
      if (src.kind === 'ai') {
        if (!src.asset || !fs.existsSync(src.asset.path)) throw conflict(`The AI clip for scene ${i + 1} is missing`, 'Upload it again in Studio → Presenter & clips.');
        if (face && i === 0 && scene.role === 'hook') {
          slideIssues.push({ sceneId: scene.id, issue: 'AI clip on the opening point is not shown: your face opens a face-first video' });
        } else {
          if (face) {
            const tag = aiTag();
            faceOverlays.push({ file: src.asset.path, video: true, x: 0, y: 0, start: t, end: t + duration, fadeIn: true });
            faceOverlays.push({ file: tag.file, x: sa.left, y: sa.top + 24, start: t, end: t + duration, fadeIn: false });
          } else {
            encodes.push({ stock: true, ai: true, index: i, asset: src.asset, duration });
          }
          timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: [0], clip: 'ai' });
          t += duration;
          continue;
        }
      }
      const visual = src.kind === 'recording' ? { type: 'media', assetId: src.asset.id, label: 'Real screen recording' } : scene.visual;
      const asset = src.kind === 'visual' ? null : src.asset;
      const sourceLine = sourceLineFor(scene, pkg);
      // A cutaway (never the opening hook) shows the visual full screen; your voice goes on.
      const cutaway = face && scene.shot === 'cutaway' && !(i === 0 && scene.role === 'hook');
      const sceneFrame = cutaway ? null : split || face ? frame : null;
      const full = sceneSvg({ visual, settings, sourceLine, asset, frame: sceneFrame });
      for (const o of full.overflow) slideIssues.push({ sceneId: scene.id, issue: o });
      fs.writeFileSync(path.join(dir, `scene_${i}.png`), svgToPng(full.svg));
      // Card reveals follow the words: recognised ones when the transcript is usable (English),
      // else the script's words timed from your pauses (recognised Hinglish is in another alphabet
      // and never matches a card's key word).
      const sceneScriptWords = audio.timing?.scriptWords?.[i] ?? null;
      const wordTimes = sceneScriptWords && !transcriptFits ? relWords(sceneScriptWords, t) : audio.words ? relWords(audio.words[i], t) : null;
      const times = revealTimes(visual, scene.narration, audio.speech[i], full.steps, wordTimes);
      const stepSvg = (k) => (k === times.length - 1 ? full.svg : sceneSvg({ visual, settings, sourceLine, asset, reveal: k + 1, frame: sceneFrame }).svg);
      if (face && i === 0 && scene.role === 'hook') {
        // The opening point: your face plus the white-box hook line (no card).
        const hook = hookBoxSvg(hookLine);
        if (hook.overflow) slideIssues.push({ sceneId: scene.id, issue: 'hook line longer than two lines' });
        const file = path.join(dir, 'hook.png');
        fs.writeFileSync(file, svgToPng(hook.svg));
        faceOverlays.push({ file, x: (1080 - hook.w) / 2, y: frame.hookY, start: 0, end: duration, fadeIn: false });
      } else if (cutaway) {
        times.forEach((start, k) => {
          const file = path.join(dir, `cut_${i}_s${k}.png`);
          fs.writeFileSync(file, svgToPng(stepSvg(k)));
          const end = k + 1 < times.length ? times[k + 1] : duration;
          faceOverlays.push({ file, x: 0, y: 0, start: t + start, end: t + end, fadeIn: k === 0 });
        });
      } else if (face) {
        // Each reveal step becomes a floating card over the upper part of the frame.
        times.forEach((start, k) => {
          const card = floatingCardSvg(stepSvg(k), frame.card);
          const file = path.join(dir, `card_${i}_s${k}.png`);
          fs.writeFileSync(file, svgToPng(card.svg));
          const end = k + 1 < times.length ? times[k + 1] : duration;
          faceOverlays.push({ file, x: frame.card.x - card.pad, y: frame.card.y - card.pad, start: t + start, end: t + end, fadeIn: k === 0 });
        });
      } else {
        const steps = times.map((start, k) => {
          const file = path.join(dir, `scene_${i}_s${k}.png`);
          fs.writeFileSync(file, svgToPng(stepSvg(k)));
          return { file, start };
        });
        encodes.push({ dir, index: i, steps, duration, settings, asset, videoRect: full.videoRect, recording: recordingPlans[i], canvas, prefix: split ? 'clip' : 'seg' });
      }
      timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: times.map((x) => Math.round(x * 100) / 100), clip: src.kind, ...(cutaway ? { shot: 'cutaway' } : {}) });
      t += duration;
    }
    let facePlace = null;
    // Clips fill the clip half of a split video, or the whole frame of a full-screen one.
    const clipFrame = split ? frame : { clipH: 1920, top: 0 };
    const clipTag = () => ({ ...aiTag(), x: sa.left, y: split ? frame.top + 16 : sa.top + 24 });
    const encodeOne = (e) => (e.stock ? encodeStockClip({ dir, index: e.index, asset: e.asset, duration: e.duration, frame: clipFrame, tag: e.ai ? clipTag() : null }) : encodeScene(e));
    if (face) {
      // Your clip full frame (face a little below centre), then the cards and hook line on top.
      const sourceFile = audio.presenterFile ?? presenterAsset.path;
      facePlace = facePlacement({ ...(await displaySize(sourceFile)), faceY: pkg.presenter.focusY ?? settings.presenter.focusY });
      // Already moved down in the studio: the frame only follows your face to where it now is.
      const place = lifted ? { shift: 0, faceY: lifted.faceY } : { shift: facePlace.shift };
      const presenterFile = await encodePresenter({ dir, settings, pkg, asset: presenterAsset, sourceFile, total, narrationWav: path.join(dir, 'narration.wav'), frame: { presH: 1920 }, sceneStarts: timings.map((x) => x.start), faceAt: FACE_FULL_AT, ...place });
      await composeFace({ dir, presenterFile, overlays: faceOverlays, total });
      if (lifted) log(`your face sits high in the frame: you were placed ${lifted.lift}px lower in the studio so the cards stay above your eyes`);
      else if (facePlace.shift) log(`your face sits high in the frame: picture pushed down ${facePlace.shift}px so the cards stay above your eyes`);
      log(`face-first video encoded: ${mode} clip full frame + ${faceOverlays.length} card/hook overlays (${total.toFixed(1)}s of video in ${Math.round((Date.now() - tScenes) / 1000)}s)`);
    } else if (split) {
      // The presenter strip encodes alongside the clip half; two clip encodes at a time keep
      // memory in check on an 8 GB laptop.
      const [presenterFile, clips] = await Promise.all([
        encodePresenter({ dir, settings, pkg, asset: presenterAsset, sourceFile: audio.presenterFile ?? presenterAsset.path, total, narrationWav: path.join(dir, 'narration.wav'), frame, sceneStarts: timings.map((x) => x.start) }),
        mapLimit(encodes, 2, encodeOne),
      ]);
      await stackSplit({ dir, presenterFile, clipFiles: clips, settings, frame, total });
      log(`split screen encoded: ${mode} presenter + ${clips.length} clip segments (${total.toFixed(1)}s of video in ${Math.round((Date.now() - tScenes) / 1000)}s)`);
    } else {
      // zoompan is single-threaded, so encoding a few scenes at once uses the other cores.
      const segments = await mapLimit(encodes, SCENE_ENCODE_CONCURRENCY, encodeOne);
      fs.writeFileSync(path.join(dir, 'segments.txt'), segments.map((s) => `file '${path.basename(s)}'`).join('\n'), 'utf8');
      await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'segments.txt', '-c', 'copy', 'video.mp4'], { cwd: dir });
      log(`${segments.length} scenes encoded (${total.toFixed(1)}s of video in ${Math.round((Date.now() - tScenes) / 1000)}s)`);
    }

    // Captions: one line on the seam for split screens; real word times for your recordings.
    const capSettings = split ? { ...settings, production: { ...settings.production, captions: { ...settings.production.captions, maxLines: frame.captionMaxLines } } } : settings;
    const c = capSettings.production.captions;
    // Face-first: captions sit low over your chest, like a full-screen video.
    const capFrame = face ? layoutFrame(settings) : frame;
    const fitsLine = lineFitter(capSettings, capFrame);
    // Your recordings: captions show what you actually said (spelled like the script where it
    // matches); otherwise the script, timed by measured word times or estimated.
    // That needs a transcript in the script's own alphabet: on-device Whisper writes Hindi in
    // Devanagari (or translates it), so Hinglish/Hindi videos keep your script's words, timed by
    // your "next point" markers.
    const wantSpoken = settings.production.captions.source === 'spoken' && audio.timing?.spoken;
    if (wantSpoken && !transcriptFits) log(`captions: your script text (${pkg.language === 'en' ? 'transcript not in Latin letters' : `${pkg.language} speech is not transcribed in Roman letters`})`);
    const spoken = wantSpoken && transcriptFits ? audio.timing.spoken.map(expandWords) : null;
    const cues = timings.flatMap((sc, i) => {
      if (spoken) {
        const said = spoken[i];
        if (!said.length) return [];
        const chunks = chunkNarration(said.map((w) => w.text).join(' '), { maxWords: c.maxWordsPerChunk, maxCharsPerLine: c.maxCharsPerLine, maxLines: c.maxLines, fitsLine });
        return wordTimedCues(chunks, said, sc.end);
      }
      const chunks = chunkNarration(sc.narration, { maxWords: c.maxWordsPerChunk, maxCharsPerLine: c.maxCharsPerLine, maxLines: c.maxLines, fitsLine });
      // Use pause-anchored word times (own recording, not whisper-aligned) when available.
      const sw = audio.timing?.scriptWords?.[i];
      if (sw) return wordTimedCues(chunks, sw, sc.end);
      return audio.words && audio.timing?.method === 'whisper_aligned' ? wordTimedCues(chunks, audio.words[i], sc.end) : timeChunks(chunks, sc.start, sc.speech);
    });
    // Speaking freely is fine — but numbers from a source must be said as the source says them.
    const missingFacts = spoken ? missingSpokenFacts(pkg, spoken) : [];
    const { ass, issues: captionIssues } = buildAss(cues, { settings: capSettings, frame: capFrame });
    fs.writeFileSync(path.join(dir, 'captions.ass'), ass, 'utf8');
    // SRT/VTT: sentence-level cues on the same clock as the burned-in captions.
    const exportCues = spoken ? spokenSentenceCues(spoken) : timings.flatMap((sc, i) => (audio.timing?.scriptWords?.[i] ? spokenSentenceCues([audio.timing.scriptWords[i]]) : sentenceCues([sc])));
    fs.writeFileSync(path.join(dir, 'captions.srt'), toSrt(exportCues), 'utf8');
    fs.writeFileSync(path.join(dir, 'captions.vtt'), toVtt(exportCues), 'utf8');

    const musicAsset = settings.production.music.enabled ? assetRow(db, settings.production.music.assetId) : null;
    if (musicAsset) usedAssets.push({ kind: 'music', name: musicAsset.original_name, origin: musicAsset.origin, license: musicAsset.license, usage_rights: musicAsset.usage_rights, assetId: musicAsset.id, platforms: parseJson(musicAsset.platforms_allowed_json, []) });
    const tMux = Date.now();
    // Sound design (face-first): a whoosh as each card or cutaway comes in, never at the very start.
    const sfxTimes = face && settings.production.sfx?.enabled ? faceOverlays.filter((o) => o.fadeIn && o.start > 0.3).map((o) => o.start) : [];
    const finalPath = await finalMux({ dir, settings, total, musicAsset, frame: capFrame, sfxTimes });
    log(`captions, progress bar and loudness pass: ${Math.round((Date.now() - tMux) / 1000)}s`);

    const coverPath = path.join(dir, 'cover.png');
    const still = withPresenter ? await presenterStill({ dir, pkg, asset: presenterAsset, sourceFile: audio.presenterFile ?? null }) : null;
    const cover = face ? coverFaceSvg(pkg, settings, still, pkg.cover.text) : split ? coverSplitSvg(pkg, settings, still) : coverSvg(pkg, settings);
    for (const o of cover.overflow ?? []) slideIssues.push({ sceneId: 'cover', issue: o });
    fs.writeFileSync(coverPath, svgToPng(cover.svg));

    for (const f of fs.readdirSync(dir)) {
      if (/^(seg_\d+\.mp4|clip_\d+\.mp4|clips\.(mp4|txt)|presenter\.mp4|video\.mp4|voice_\d+\.wav|narration(_src)?\.wav|segments\.txt|fonts|scene_\d+_s\d+\.png|card_\d+_s\d+\.png|cut_\d+_s\d+\.png|whoosh\.wav|hook\.png|face_filter\.txt|face_mask\.png|studio_backdrop\.png|studio_matte\.mkv|steps_\d+\.txt|tag_avatar\.png|tag_ai\.png|cover_src\.png|narration_tight\.wav|narration_clean\.wav|presenter_tight\.mp4)$/.test(f)) fs.rmSync(path.join(dir, f), { force: true, recursive: true });
    }

    const probeJson = await probe(finalPath);
    const videoSha = await sha256File(finalPath);
    const assets = [
      ...FONT_ASSETS.map((f) => ({ kind: 'font', name: f.name, origin: 'bundled', license: f.license, usage_rights: 'ofl', attribution: f.attribution })),
      { kind: 'tts_voice', name: audio.voiceLabel, origin: audio.provider, license: VOICE_LICENSES[audio.provider] ?? 'Provider terms apply', usage_rights: OWN_VOICE.has(audio.provider) ? 'owned' : 'licensed' },
      ...usedAssets,
    ];
    const timingMethod = audio.mode !== 'upload' ? 'measured_per_scene_audio' : { whisper_aligned: 'measured_word_timestamps', markers: 'scene_markers' }[audio.timing?.method] ?? 'estimated_from_word_count';
    db.run(
      `UPDATE renders SET status = 'succeeded', video_path = ?, video_sha256 = ?, cover_path = ?, srt_path = ?, vtt_path = ?, ass_path = ?, duration_s = ?, probe_json = ?, timings_json = ?, tts_provider = ?, assets_json = ?, cost_usd = ?, finished_at = ? WHERE id = ?`,
      finalPath, videoSha, coverPath, path.join(dir, 'captions.srt'), path.join(dir, 'captions.vtt'), path.join(dir, 'captions.ass'), total, JSON.stringify(probeJson),
      JSON.stringify({
        scenes: timings, captionCues: cues.length, slideIssues, captionIssues, recordingNotes, timingMethod, sentenceTiming: audio.timing?.sentenceTiming ?? null,
        timingCoverage: audio.timing?.coverage ?? null, timingNote: audio.timing?.note ?? null, unheardScenes: audio.timing?.unheardScenes ?? [],
        // Sentence timing from pauses: the points whose part of the recording holds no speech at all.
        unspokenScenes: audio.timing?.sentenceTiming === 'pauses' ? audio.timing.scriptWords.map((w, i) => (w ? -1 : i)).filter((i) => i >= 0) : [],
        captionSource: spoken ? 'spoken' : 'script', tightened: audio.tightened ?? null, cleanup: audio.cleanup ?? null, recording, missingFacts, sfx: sfxTimes.length,
        transcript: audio.timing?.heardText ?? null,
        layout: face ? 'face' : split ? 'split' : 'full', presenter: withPresenter ? { mode, assetId: presenterAsset.id, ...(facePlace ? { pushedDownPx: facePlace.shift } : {}), ...(mode === 'camera' ? { background: studioUsed ? 'studio' : 'original' } : {}) } : null,
        renderSeconds: Math.round((Date.now() - started) / 1000),
      }),
      audio.provider, JSON.stringify(assets), audio.costUsd, nowIso(), renderId
    );
    const fresh = getItem(db, contentId);
    if (fresh.state !== 'rendered') transition(db, contentId, 'rendered', { reason: `Rendered v${version.version_no}` });
    log(`rendered ${path.basename(finalPath)} in ${Math.round((Date.now() - started) / 1000)}s`);
    return { renderId, reused: false, durationSeconds: total };
  } catch (err) {
    db.run("UPDATE renders SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", String(err.message).slice(0, 1000), nowIso(), renderId);
    const fresh = getItem(db, contentId);
    if (['scripted', 'rendered', 'review_required'].includes(fresh.state)) transition(db, contentId, 'failed', { reason: `Render failed: ${String(err.message).slice(0, 160)}` });
    throw err;
  }
}
