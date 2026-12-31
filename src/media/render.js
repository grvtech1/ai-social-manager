// Render stage: narration → timed scenes → slides → captions → FFmpeg master (1080×1920 H.264/AAC).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { assertDiskSpace } from '../ops/prune.js';
import { canonicalJson, newId, nowIso, parseJson, sha256, sha256File } from '../core/util.js';
import { conflict, invalid, MissingRequirementError } from '../core/errors.js';
import { currentVersion, getItem, latestRender } from '../content/store.js';
import { transition } from '../content/states.js';
import { renderFingerprintInput } from '../content/package-schema.js';
import { cardFits, coverFaceSvg, coverSplitSvg, coverSvg, faceFrame, facePlacement, floatingCardSvg, hookBoxSvg, hookRoom, hookRow, layoutFrame, sceneSvg, splitFrame, svgToPng, svgToPngAsync, VIDEO_CANVAS } from './slides.js';
import { buildAss, reachesYourHalf, CAPTION_LAYOUT_VERSION, captionKeyTerms, captionLimits, expandWords, toSrt, toVtt } from './captions.js';
import { CAPTION_LOOKS_VERSION, fxLook } from '../../public/v5/features/edit/capfx/index.js';
import { importantOf } from '../../public/v5/features/edit/capfx/important.js';
import { captionTexts, hasHindiLetters } from '../../public/v5/features/edit/capfx/preview.js';
import { buildKineticAss, resolveAccent as resolveKineticAccent } from '../moves/captions-kinetic.js';
import { captionZoneReport, faceCaptionZone } from './face-caption-zone.js';
import { BT709, lastPassArgs, readColours, TO_BT709, withEncoder } from './encoder.js';
import { composeFace, displaySize, encodeGapClip, encodePresenter, encodeStockClip, INTERMEDIATE_CRF, JUMP_ZOOM, labelTagPng, colourTags, layParts, MIN_SHOT, presenterLook, presenterStill, splitLift, stackSplit, studioLift, aiFill } from './split.js';
import { bounceForRender } from './bounce.js';
import { LOOK_VERSION, lookOf } from './look.js';
import { DEPTH_VERSION, depthClip } from './depth.js';
import { cachedStage, makeRoomForRender } from './stage-cache.js';
import { jobSignal } from '../core/job-context.js';
import { studioClip, studioMatteOf, studioPlacement, studioStats, STUDIO_PIPELINE_VERSION } from './matte.js';
import { activeArea, cropToArea } from './active-area.js';
import { BEAT_FPS, beatBottom, beatFrames, depthTitle, placeBeats, pointAsShown, sceneBeats, standingBeats, stoppedCounting } from './beats.js';
import { faceExtentForCue, silhouette } from './silhouette.js';
import { withEditSettings, editedCaptionCues } from './edit-settings.js';
import { projectedCaptionPackage } from '../content/caption-anchor-context.js';
import { captionsUnplaced } from '../content/caption-lines.js';
import { pointAt } from '../edit/captions.js';
import { captionWords, sentenceCaptions, videoCaptions } from './shown-words.js';
import { captionTimes, overFaceTimes } from './render-record.js';
import { hitSound, audioMixGraph, bedGain, LIMITER, placeSounds, VOICE_STEREO, voiceLift } from './audio-mix.js';
import { shotPlay, shotSoundKey, stemSounds, storedFingerprint } from './shot-stem.js';
import { cutSlot, pictureSlots } from './frame-cuts.js';
import { exactOf } from '../looks/shot-manifest.js';
import { beforeFirstJoin, editorSourcePackage } from '../content/editor-source.js';
import { boundedClipAsset } from './editor-clips.js';
import { changeBoxes, isFramedFor, KEYBOARD_TOP, zoomFilter, zoomPlan } from './autozoom.js';
import { darkLevel } from './haze.js';
import { applyScriptWords, hearRecording, markersFromPauses, timeFromHeard } from './timing.js';
import { keytermsFrom } from './asr-deepgram.js';
import { savedTranscript } from './transcript.js';
import { busyOf, drawFootage, footageFingerprint, composeOrWithout, drawOver, muxOrWithout, footageNotes, footageSoundTimes, footageState, hardEdges, hisSpans, ownPagesShown, planRenderFootage, shownOverlays, stampSpans, timedNotes, withoutCardSounds } from './footage-effects.js';
import { measureHim } from './footage-face.js';
import { himFor, WALL_SHOT } from './cutout/him.js';
import { headIn, headInSplit, placing, scanOwnClip } from './his-place.js';
import { chinAt, framedBy, guessedChin, hisPlace, ownFace, standsLow } from '../../public/v5/features/edit/place.rule.js';
import { effectsOf } from '../content/edit-effects.js';
import { applyTranscriptAligned } from '../cloud/align-hindi.js';
import { alignScenes, mergePauses } from './sentence-timing.js';
import { renderMoveOverlays, approvedTimelineKey, layoutAwareApprovedKey, nonFaceMoveWarning } from '../moves/index.js'; // moves hook
import { applyCuts, isFiller, keptSeconds, planCuts, remapTime } from './tighten.js';
import { detectPauses, fitWordsToPauses, recordingLevels } from './silence.js';
import { carryOverCover } from './cover-carryover.js';
import { cleanVoice } from './voice-clean.js';
import { missingSpokenFacts, unheardCta } from './facts.js';
import { presenterMode } from '../content/presenter.js';
import { audioStats, durationOf, ffmpeg, probe } from './ffmpeg.js';
import { encodeSlots, freeCommitMb, retryOnOutOfMemory, withX264Threads, x264Threads } from './memory.js';
import { normaliseWav, synthesiseScenes } from './tts.js';
import { voiceFor } from './voice-engines.js';

/**
 * Convert sceneId-keyed TTS words (times from 0 at each scene's file start) to an array indexed
 * by scene index with absolute video times. The render accesses audio.words[i] with absolute times
 * and relWords(ws, sceneStart) makes them scene-relative for reveals.
 * Returns null when ttsWords is null/undefined. A scene with no entry returns null at that index.
 * Pure function — never mutates the input.
 */
export function ttsWordsForRender(ttsWords, sceneIds, durations) {
  if (!ttsWords) return null;
  let start = 0;
  return sceneIds.map((sceneId, i) => {
    const ws = ttsWords[sceneId];
    const result = ws ? ws.map((w) => ({ ...w, start: w.start + start, end: w.end + start })) : null;
    start += durations[i];
    return result;
  });
}
import { FONT_ASSETS } from './fonts.js';
import { hookLineOf } from '../qc/hook.js';
import { titleSeconds } from '../../public/v5/features/edit/title.rule.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { laneForRender } from '../qc/media-metrics.js'; // V-P1
import { beatLengths } from './beat-lengths.js';
import { PAGE_MOTION_VERSION, pageFrameFor, renderPageClip } from './page-motion.js';
import { VOICE_FILE } from '../critic/index.js';
import { createMotionCard, MOTION_VERSION, renderMotionClip } from './motion-cards.js';
import { cardStyleId, styleOfSettings, withCardStyle } from './card-style.js';
import { cachedClip } from './clip-cache.js';
import { joinedCuts } from './assemble.js';
import { dropIntermediates } from './render-files.js';
import { cardsAllowed, clipGeometry, drawableInserts, insertCardBox, insertCards, insertDrawState, skippedInserts, solidTestCard } from './insert-overlay.js';
import { assertFilesHere, assertFilesShow, drawOverWords, NO_RUNS, overRows, overRuns, overState, planOver, quietUnder, secondsOfRuns } from './over-draw.js';
import { halfOf, seamCues, seamOf } from './over-captions.js';
import { standsAs } from '../../public/v5/features/edit/over.shape.js';
import { LOCKED_STATES } from './locked-states.js';
import { joinedCaptionWords, presenterHasCutWords } from '../content/caption-words.js';
import { beatsSaid } from '../edit/cut-captions.js';
import { strayFramesIn } from '../qc/cut-frames.js';
import { coldOpenDuration, resolveColdOpen } from '../content/cold-open.js';
import { movingWindowsOf, plannedEvents, punchInTimes, sentenceStarts } from './static-stretch.js';
import { clickBoxesFor, idleNote, idlePlan, recordingTiming, screenAssets, screenKey, screenSources, screenTimings, withScreenSource, zoomBoxes } from './screen-render.js';

const FPS = 30;
export { LOCKED_STATES };

// A narration recording attached to the item always wins over synthetic voice.
// When the video has its own engine (pkg.voice), that overrides the Setup provider.
const usesUpload = (settings, narrationAsset, pkg = null) => voiceFor(settings, pkg).provider === 'upload' || Boolean(narrationAsset);

const CLIP_VOICE = new Set(['camera', 'avatar']);

/** True when the presenter's clip is laid out face-first (its face fills the frame; points of moving footage may still split). */
const wantsFaceLayout = (settings, pkg, mode = presenterMode(pkg)) => CLIP_VOICE.has(mode) && (pkg.presenter?.layout ?? settings.presenter.cameraLayout) === 'face';

/** Share of letters that are Latin (0..1); 0 for no text. */
export function latinShare(text) {
  const letters = String(text ?? '').match(/\p{L}/gu) ?? [];
  return letters.length ? letters.filter((c) => /\p{Script=Latin}/u.test(c)).length / letters.length : 0;
}

/**
 * A saved transcript changes the captions and timing: part of the fingerprint when present.
 * The optional narrationAsset parameter covers the audio_narration case (upload/narration mode
 * where the presenter is absent): pass the asset row so the transcript is included in the hash.
 */
export function transcriptKey(db, pkg, narrationAsset = null) {
  if (CLIP_VOICE.has(presenterMode(pkg)) && pkg.presenter?.assetId) {
    const heard = savedTranscript(db.get('SELECT meta_json FROM assets WHERE id = ?', pkg.presenter.assetId));
    return heard ? sha256(canonicalJson(heard.words)) : null;
  }
  if (narrationAsset) {
    const heard = savedTranscript(narrationAsset);
    return heard ? sha256(canonicalJson(heard.words)) : null;
  }
  return null;
}

// Exported for fingerprint unit tests; not part of the public render API.
export function renderSettings(settings, narrationAsset, pkg = null, transcript = null, screen = null, moveTimeline = null, faceMeasured = false, insertDraw = null, shotSound = null, fixes = {}) {
  const p = settings.production;
  const mode = pkg ? presenterMode(pkg) : 'none';
  const voice = CLIP_VOICE.has(mode)
    ? { provider: 'presenter_clip' }
    : usesUpload(settings, narrationAsset, pkg) ? { provider: 'upload', sha256: narrationAsset?.sha256 ?? null } : voiceFor(settings, pkg);
  const recorded = voice.provider === 'upload' || voice.provider === 'presenter_clip';
  // faceMeasured: the face of this video was measured (known only once it has been rendered), so its captions use the capped zone.
  const faceZone = wantsFaceLayout(settings, pkg, mode) ? faceCaptionZone(settings, { face: true, faceMeasured }) : null;
  return {
    voice,
    // Only present when they matter, so existing renders keep their fingerprints.
    ...(recorded ? { timing: p.timing, tighten: p.tighten, cleanup: p.cleanup } : {}),
    ...(recorded && settings.cloud?.enabled && settings.cloud?.voiceEnhance ? { voiceAi: 'mossformer2-se-48k' } : {}),
    ...(mode !== 'none' ? { split: { presenterHeight: settings.presenter.presenterHeight, splitOrder: settings.presenter.splitOrder, speakingIndicator: settings.presenter.speakingIndicator, jumpZoom: settings.presenter.jumpZoom } } : {}),
    ...(CLIP_VOICE.has(mode) ? {
      cameraLayout: settings.presenter.cameraLayout, sfx: p.sfx, editing: EDITING,
      // Bundle 2: only present when they change the edit, so other renders keep their fingerprints.
      ...(p.autoPunchIn ? { autoPunchIn: true } : {}),
      ...(p.coldOpen === 'off' ? { coldOpen: 'off' } : {}),
      // Editor cards (B1): only present when this render draws them (insertDrawState), so every other render keeps its fingerprint.
      ...(insertDraw ? { inserts: insertDraw } : {}),
    } : {}),
    ...(CLIP_VOICE.has(mode) && pkg.presenter?.background === 'studio' ? { studioPipeline: STUDIO_PIPELINE_VERSION } : {}),
    // A face-first video's captions may sit lower than Setup's bottom safe area (face-caption-zone.js): that is part of the
    // picture. Only present once the face was measured (and only when it changes anything), so every other render, and a
    // face-first video whose face is not measured, keeps the fingerprint it had before.
    ...(faceZone?.capped ? { faceCaptionSafeBottom: faceZone.safeBottom } : {}),
    // Only present when his look is on, so earlier renders keep their fingerprints (src/media/look.js, depth.js).
    ...(pkg && lookOf(pkg) !== 'original' ? { look: LOOK_VERSION } : {}),
    ...(pkg && lookOf(pkg) === 'depth' ? { depth: DEPTH_VERSION } : {}),
    // 29 Oct 2026: faceTrack, alignedTimes and alignerSource are stripped from the captions fingerprint key; each
    // adds its own top-level key only when on, so all existing renders keep their byte-identical fingerprints.
    // (alignerSource only steers the transcription run, never the render.)
    // eslint-disable-next-line no-unused-vars
    captions: (({ faceTrack: _ft, alignedTimes: _at, alignerSource: _as, ...rest }) => rest)(p.captions),
    captionLayout: CAPTION_LAYOUT_VERSION,
    // fingerprintFixes: every render with a music bed renders fresh once (the bed is matched to one loudness and held
    // under the voice), and so does a split video whose chosen caption place reaches your half. No key otherwise.
    ...(fixes.music ? { musicLevels: 1 } : {}),
    ...(fixes.splitSeam ? { splitSeam: 1 } : {}),
    ...(fixes.seamHead ? { seamHead: fixes.seamHead } : {}),
    // The same for a video with a saved 3D shot in its joined pictures: earlier renders let its contacts drift from their sound (frame-cuts.js).
    ...(fixes.frameCuts ? { frameCuts: 1 } : {}),
    // And for a video with a number that used to count up through wrong ones ("1 mahine" on the way to "2 mahine", beats.js).
    ...(fixes.pops ? { popUps: 1 } : {}),
    // And for a video built round his face: earlier renders pushed his picture down and put a blurred copy above it (his-place.js).
    ...(fixes.place ? { place: fixes.place } : {}),
    // And for a video in which he stands a little lower: earlier renders had green stripes in the low wall above him (lowWallOf).
    ...(fixes.lowWall ? { lowWall: 1 } : {}),
    // And for a face-first video of his own recording: its title and pop-ups (fingerprintFixes).
    ...(fixes.ownLook ? { ownLook: 1 } : {}),
    // And for a video with cut words: a render made before the captions left them out still shows them.
    ...(fixes.cutWords ? { cutWords: 1 } : {}),
    // And for a video whose spoken word is underlined: earlier renders cut the underline between the letters (captions.js buildAss).
    ...(p.captions.highlightStyle === 'underline' ? { underline: 1 } : {}),
    // Only for a video with a moving look, so it is made again when a look is drawn differently (capfx).
    ...(fxLook(p.captions.highlightStyle) ? { captionLooks: CAPTION_LOOKS_VERSION } : {}),
    ...(p.captions.faceTrack ? { captionFaceTrack: true } : {}),
    ...(p.captions.alignedTimes ? { captionAlignedTimes: true } : {}),
    // Only present when off, so existing renders keep their fingerprints.
    ...(p.autoZoom === false ? { autoZoom: false } : {}),
    // Only present when the video shows a screen recording: each one's clean copy and the switches that edit it.
    ...(screen ? { screenTutorial: screen } : {}),
    ...(transcript ? { transcript } : {}),
    // Only present when a point shows a real web page, so other renders keep their fingerprints.
    ...(pkg?.scenes?.some((s) => s.broll?.kind === 'page') ? { pageBroll: PAGE_MOTION_VERSION } : {}),
    ...(pkg?.scenes?.some((s) => s.broll?.kind === 'motion') ? { motionCards: MOTION_VERSION } : {}),
    // The video chip makes another file of the same video (media/encoder.js). Only present when it is asked for.
    ...(settings.hardware?.encoder === 'auto' ? { encoder: 'auto' } : {}),
    safeArea: p.safeArea,
    motion: p.motion,
    progressBar: p.progressBar,
    pad: p.scenePadSeconds,
    music: p.music,
    colors: settings.brand.colors,
    // The card style (Blue & White, Pink Vivid, Neo-Pop): another style is another render. Worked out from the video and
    // his Setup map here, not read from a render's own settings, so canReuseRender reaches the same fingerprint.
    ...(pkg ? { cardStyle: cardStyleId(settings, pkg) } : {}),
    brand: settings.brand.name,
    handles: settings.brand.handles,
    // Only present when there is an approved move timeline: absent key never changes existing fingerprints.
    ...(moveTimeline ? { moveTimeline } : {}),
    // Only present when a point shows a saved 3D shot (shot-stem.js shotSoundKey): the sound effects switch and the shot's stem are part of
    // its sound even in a video with no presenter clip, which leaves production.sfx out above. Every other render keeps its fingerprint.
    ...(shotSound ? { shotSound } : {}),
  };
}

function sourceLineFor(scene, pkg) {
  const sourceIds = new Set(pkg.claims.filter((c) => scene.claimIds.includes(c.id)).flatMap((c) => c.sourceIds));
  const publishers = [...new Set(pkg.sources.filter((s) => sourceIds.has(s.id)).map((s) => s.publisher))];
  return publishers.length ? `Source: ${publishers.join(', ')}` : null;
}

/** The name on a page clip's source chip: its source's publisher, else the point's sources. */
function pageChip(scene, pkg) {
  const sid = scene.broll?.page?.sourceId;
  const source = sid ? pkg.sources.find((x) => x.id === sid) : null;
  if (source) return source.publisher;
  return sourceLineFor(scene, pkg)?.replace(/^Source: /, '') ?? null;
}

/** A page clip as it is drawn (render and Studio preview alike): his chip text, else pageChip. */
export const pageSpecFor = (scene, pkg) => ({ ...scene.broll.page, chip: scene.broll.page.chip ?? pageChip(scene, pkg) });

/**
 * A motion card as it is drawn (render and Studio preview alike): its chip — his text, the linked
 * source, else (not on the end card) the point's sources — and the end card's line of all sources.
 */
export function motionSpecFor(scene, pkg) {
  const m = scene.broll.motion;
  const named = m.sourceId ? pkg.sources.find((x) => x.id === m.sourceId)?.publisher : null;
  const spec = { ...m, chip: m.chip ?? named ?? (m.type === 'end' ? null : pageChip(scene, pkg)) };
  const sources = m.type === 'end' && pkg.sources.length ? `Sources: ${[...new Set(pkg.sources.map((x) => x.publisher))].join(' · ')}` : null;
  return { spec, sources };
}

function assetRow(db, id) {
  return id ? db.get('SELECT * FROM assets WHERE id = ?', id) : null;
}

/** Which of the 23 Dec sound and caption fixes change this render, for its fingerprint (renderSettings). */
export function fingerprintFixes(db, settings, pkg, layout) {
  const { music } = settings.production;
  const faceFirst = layout === 'face' || layout === 'mixed';
  return {
    music: Boolean(music.enabled && assetRow(db, music.assetId)),
    splitSeam: layout === 'split' && reachesYourHalf(settings, splitFrameOf(db, settings, pkg)),
    // The clip on top and his head measured: earlier renders cut his hair off at the seam.
    ...(splitOrderOf(settings, pkg) === 'clipTop' && (layout === 'split' || layout === 'mixed' || coldOpenPlays(db, settings, pkg)) && headInSplit(db, pkg) ? { seamHead: headInSplit(db, pkg) } : {}),
    ...(layout !== 'face' && pkg.scenes?.some((s) => s.broll?.kind === 'ai' && exactOf(assetRow(db, s.broll.assetId))) ? { frameCuts: true } : {}),
    ...(faceFirst && pkg.scenes?.some((s) => stoppedCounting(sceneBeats(s, pkg))) ? { pops: true } : {}),
    // His place, and his head as it was measured in his takes. A studio video with the title behind his head whose takes were not measured stands as before.
    ...(faceFirst ? { place: headIn(db, pkg) ?? !(pkg.presenter?.background === 'studio' && opensWithFace(true, 0, pkg.scenes[0])) } : {}),
    // His own recording: earlier renders left the opening title up for the whole first point, and popped up words he did not ask for.
    ...(faceFirst && isRecordingOrigin(pkg) ? { ownLook: true } : {}),
    // A render made before the captions left out his cut words still shows them.
    ...(presenterHasCutWords(db, pkg) ? { cutWords: true } : {}),
  };
}

const LOW_WALL = 128; // rows: up to here the wall above him had green stripes (wall-above.js)
/** Whether he stands so little lower in this video. A version that may not change any more keeps what its own finished video recorded, as its files over his words do (over-draw.js overState). */
export function lowWallOf(db, { settings, version, pkg }) {
  if (!['face', 'mixed'].includes(chooseLayout(db, settings, pkg)) || pkg.presenter?.background === 'studio') return false;
  const finished = cardsAllowed(db, version) ? null : latestRender(db, version.id);
  if (finished) return Boolean(parseJson(finished.timings_json, {})?.lowWall);
  const { shift } = placing({ db, settings, version, pkg }).at();
  return shift > 0 && shift <= LOW_WALL;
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
const SCENE_ENCODE_CONCURRENCY = 3; // at most; fewer when memory is short (memory.js encodeSlots)

/**
 * Run `fn(item, signal)` over `items` with at most `limit` in flight; results keep input order.
 * On the first rejection a local AbortController fires so every in-flight ffmpeg call (whose
 * default signal is jobSignal()) sees the combined abort and stops instead of running to its
 * 20-minute timeout.  Promise.allSettled ensures all workers fully settle before the first
 * error is re-thrown, so no ffmpeg process can write into a render directory after its cleanup
 * has already started.
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  // Aborted on the first encode failure so sibling ffmpeg calls pick it up via their signal.
  const cancel = new AbortController();
  let firstError = null;
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      if (cancel.signal.aborted) break; // skip remaining work once one encode has failed
      const i = next;
      next += 1;
      // Combine the job signal with the local cancel signal so both paths (job revoked, sibling
      // encode failed) reach runBinary's signal check without changing its call sites.
      const js = jobSignal();
      const sig = js ? AbortSignal.any([js, cancel.signal]) : cancel.signal;
      try {
        results[i] = await fn(items[i], sig);
      } catch (err) {
        if (!firstError) { firstError = err; cancel.abort(err); }
      }
    }
  };
  // Wait for every worker to fully settle — not just the first failure — before rethrowing.
  await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, worker));
  // After a failure some results were never made: never return them, the caller only ever gets a full set.
  if (firstError) throw firstError;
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
  // A slide fades in from its card style's own colour (the old dark brand background blinked between light slides).
  const bg = `0x${styleOfSettings(settings).fadeFrom.slice(1)}`;
  if (motion === 'dynamic') {
    // Hook "slams" in from 112 % for ~0.27 s, then every scene drifts in slowly (3.5 %).
    const z = isHook
      ? `if(lt(on\\,8)\\,1.12-0.12*on/8\\,1+0.035*(on-8)/${frames})`
      : `1+0.035*on/${frames}`;
    const fade = isHook ? '' : `,fade=t=in:st=0:d=0.12:color=${bg}`;
    const source = canvas === VIDEO_CANVAS ? ZOOM_SOURCE : `${Math.round(canvas.w * 0.55) * 2}:${Math.round(canvas.h * 0.55) * 2}`;
    return `fps=${FPS},scale=${source},zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${canvas.w}x${canvas.h}:fps=${FPS}${fade},${TO_BT709},${BT709}`;
  }
  if (motion === 'subtle' && !isHook) return `fps=${FPS},fade=t=in:st=0:d=0.18:color=${bg},${TO_BT709},${BT709}`;
  return `fps=${FPS},${TO_BT709},${BT709}`;
}

export async function encodeScene({ dir, index, steps, duration, settings, asset, videoRect, recording = null, canvas = VIDEO_CANVAS, prefix = 'seg', signal }) {
  const out = path.join(dir, `${prefix}_${index}.mp4`);
  const tune = settings.production.motion === 'dynamic' ? [] : ['-tune', 'stillimage'];
  // Segments are re-encoded by the final pass, so they favour speed and keep extra quality.
  const common = ['-c:v', 'libx264', '-preset', 'superfast', ...tune, '-crf', String(INTERMEDIATE_CRF), '-r', String(FPS), '-g', String(FPS / 2), '-bf', '2', '-pix_fmt', 'yuv420p', '-an', '-t', duration.toFixed(3), out];
  if (asset?.kind === 'screen_recording' && videoRect) {
    const { x, y, w, h } = videoRect;
    const ew = w - (w % 2);
    const eh = h - (h % 2);
    // Its part of the file, at one speed or through its time map (loading sped through, the action at 1×).
    const timing = recordingTiming(recording);
    // The recording fitted in its area on a blurred, darker copy of itself (no empty bars), and,
    // when it has moments of action, zoomed in on each (auto-zoom), on a 2× canvas for detail.
    const views = recording?.zoom ?? [];
    // A tall phone recording is zoomed from the first frame (width-filled), even with no moves.
    const zoom = (views.length > 1 || views[0]?.z > 1) && recording?.vw && recording?.vh;
    const pw = zoom ? ew * 2 : ew;
    const ph = zoom ? eh * 2 : eh;
    const scale = Math.min(pw / (recording?.vw || pw), ph / (recording?.vh || ph));
    const fw = recording?.vw ? Math.round((recording.vw * scale) / 2) * 2 : pw;
    const fh = recording?.vh ? Math.round((recording.vh * scale) / 2) * 2 : ph;
    const ox = Math.round((pw - fw) / 2);
    const oy = Math.round((ph - fh) / 2);
    const canvasGraph = recording?.vw
      ? `split=2[rf][rb];[rb]scale=${pw}:${ph}:force_original_aspect_ratio=increase,crop=${pw}:${ph},boxblur=24:2,eq=brightness=-0.18:saturation=0.8[rbg];[rf]scale=${fw}:${fh}[rfg];[rbg][rfg]overlay=${ox}:${oy}`
      : `scale=${ew}:${eh}:force_original_aspect_ratio=decrease,pad=${ew}:${eh}:(ow-iw)/2:(oh-ih)/2:color=black`;
    const zoomGraph = zoom ? `,${zoomFilter(views, { pw, ph, ox, oy, fw, fh, ow: ew, oh: eh, fps: FPS })}` : '';
    const read = readColours(await probe(asset.path).catch(() => null));
    await ffmpeg(
      ['-loop', '1', '-framerate', String(FPS), '-t', duration.toFixed(3), '-i', steps[0].file, '-i', asset.path,
        '-filter_complex', `[0:v]${TO_BT709}[bg];[1:v]${read}${timing},fps=${FPS},setsar=1,${canvasGraph}${zoomGraph},setsar=1,tpad=stop_mode=clone:stop_duration=${duration.toFixed(3)},${TO_BT709}[r];[bg][r]overlay=${x}:${y}:shortest=1,format=yuv420p,${BT709}[v]`,
        '-map', '[v]', ...common],
      { cwd: dir, timeoutMs: 20 * 60_000, signal }
    );
    return out;
  }
  // Reveal steps become a timed image sequence (concat demuxer), then one motion pass.
  const list = path.join(dir, `steps_${index}.txt`);
  const lines = steps.map((s, i) => `file '${path.basename(s.file)}'\nduration ${(((steps[i + 1]?.start ?? duration) - s.start)).toFixed(3)}`);
  lines.push(`file '${path.basename(steps.at(-1).file)}'`);
  fs.writeFileSync(list, lines.join('\n'), 'utf8');
  const frames = Math.max(1, Math.round(duration * FPS));
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', path.basename(list), '-vf', motionFilter({ settings, frames, isHook: index === 0, canvas }), ...common], { cwd: dir, signal });
  return out;
}

/**
 * Fit a screen recording to its scene: speed up (≤3×), extend the scene, or trim. Speeding up goes through its
 * loading and waiting first (`activity`: the scan's still / spinner / action stretches, up to `idleMax`×), so the
 * action keeps its real speed; one speed for the whole part when there is nothing to compress.
 */
async function planRecording(asset, visual, sceneDuration, { activity = null, idleMax = 0 } = {}) {
  const total = await durationOf(asset.path);
  if(visual.clipEnd !== undefined && (!Number.isFinite(visual.clipEnd)||visual.clipEnd<=Number(visual.clipStart??0)||visual.clipEnd>total+0.05))throw invalid('The clip selection is outside the source recording');
  const clipStart = Math.min(Math.max(0,Number(visual.clipStart??0)),Math.max(0,total-0.001));
  const available = Math.max(0.05, Math.min(total,visual.clipEnd??total) - clipStart);
  const bounded = visual.clipEnd!==undefined ? {sourceSpan:available} : {};
  const fit = visual.fit ?? 'speed';
  if (fit === 'extend') return { ...bounded,clipStart, factor: 1, duration: Math.max(sceneDuration, Math.min(available, sceneDuration + 25)), cut: available > sceneDuration + 25 };
  if (fit === 'trim' || available <= sceneDuration) return { ...bounded,clipStart, factor: 1, duration: sceneDuration, cut: available > sceneDuration };
  const idle = idlePlan({ clipStart, available, duration: sceneDuration, activity, idleMax, activeMax: MAX_SPEEDUP });
  if (idle) return idle;
  const factor = Math.min(MAX_SPEEDUP, available / sceneDuration);
  return { ...bounded,clipStart, factor, duration: sceneDuration, cut: available / factor > sceneDuration + 0.05, speedUp: factor };
}

/**
 * Auto-zoom for a fitted recording: its size, and the views that zoom in on each moment of action
 * (for a recording shown in an area of `rect` size). An improvement only: on any failure the
 * recording is shown whole.
 */
async function zoomForRecording(asset, plan, rect, { cursor = null } = {}) {
  try {
    const { iw: vw, ih: vh } = await displaySize(asset.path);
    // Made for this frame's shape: shown whole, as framed.
    if (isFramedFor(vw, vh, rect)) return {};
    // A phone recording: while typing, the keys flicker; the text appearing above them is the action.
    const phone = vh > vw * 1.3;
    const span = plan.sourceSpan ?? plan.duration * plan.factor;
    const changes = await changeBoxes(asset.path, { start: plan.clipStart, seconds: span, preferAbove: phone ? KEYBOARD_TOP : null });
    // A laptop recording made in the app knows where he clicked: the zoom goes there first (screen-render.js).
    const boxes = zoomBoxes(changes, clickBoxesFor(cursor, { clipStart: plan.clipStart, span }), plan);
    const scale = Math.min(rect.w / vw, rect.h / vh);
    // Box times are already on the edited clock when the part has a time map.
    const views = zoomPlan(boxes, { duration: plan.duration, speed: plan.timeMap ? 1 : plan.factor, fit: { x: (vw * scale) / rect.w, y: (vh * scale) / rect.h } });
    return { vw, vh, zoom: views };
  } catch {
    return {};
  }
}

/** Hindi/Hinglish scripts need a voice that can speak them (Kokoro and English Windows voices cannot). */
function assertVoiceSpeaksLanguage(settings, pkg, narrationAsset) {
  const lang = pkg.language ?? 'en';
  if (lang === 'en' || usesUpload(settings, narrationAsset, pkg) || CLIP_VOICE.has(presenterMode(pkg))) return;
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
 * The jump-cut times with the joins of a clip made from his takes added (`segments`: its
 * joinedFrom segments; `cuts`: where a line-by-line join says its picture cuts, which already holds
 * his pace), moved through the jump cuts (`cutSegs`) when there were any: sorted, once each.
 */
export function withJoinCuts(cutTimes, segments, cutSegs = null, cuts = null) {
  const joins = Array.isArray(cuts) && cuts.every(Number.isFinite) ? cuts : joinedCuts(Array.isArray(segments) ? segments : []);
  if (!joins.length) return cutTimes;
  const moved = joins.map((t) => Math.round((cutSegs ? remapTime(t, cutSegs) : t) * 1000) / 1000);
  return [...new Set([...cutTimes.map((t) => Math.round(t * 1000) / 1000), ...moved])].sort((a, b) => a - b);
}

/**
 * Build per-scene speech and scene durations. Your own recordings (a voice upload, or the
 * audio of your camera / avatar clip) are timed from the words you actually said; synthetic
 * voices are measured per scene.
 */
async function buildAudio({ db, secrets, settings, pkg, dir, contentId, jobId, narrationAsset, presenterAsset, log, isRange = false }) { // [slice1-range]
  const pad = settings.production.scenePadSeconds;
  const mode = presenterMode(pkg);
  const clipVoice = CLIP_VOICE.has(mode);
  if (clipVoice || usesUpload(settings, narrationAsset, pkg)) {
    const source = clipVoice ? presenterAsset : narrationAsset;
    if (!source) {
      throw new MissingRequirementError(
        clipVoice ? `Waiting for your ${mode === 'avatar' ? 'AI avatar' : 'camera'} clip` : 'Waiting for your voice recording',
        clipVoice ? 'Studio → Layout & media → upload the clip of you speaking this script.' : 'Studio → Record voice, or choose a voice in Setup → Production & voice.'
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
    // A transcript saved with the recording (a larger model's, romanised) beats the PC's model,
    // which cannot follow Hinglish.
    const saved = savedTranscript(source);
    if (saved) log(`timing from the transcript saved with your recording (${saved.words.length} words)`);
    const hearing = saved ? { heard: saved, note: null } : await hearRecording({ wav: srcWav, language: pkg.language, settings, log, secrets, keyterms: keytermsFrom(pkg.scenes) });
    let heard = hearing.heard;
    // 29 Oct 2026: substitute CTC-aligned word times for Devanagari words when the setting is ON.
    // Applied before fitWordsToPauses so aligned times participate in the full timing pipeline
    // (including pause snapping and scene splitting) and end up correctly in audio.words[i].
    if (settings.production.captions.alignedTimes && heard && source) {
      const transcriptAligned = parseJson(source.meta_json, null)?.transcriptAligned ?? null;
      if (transcriptAligned) heard = { ...heard, words: applyTranscriptAligned(heard.words, transcriptAligned) };
    }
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
    let cutTimes = [];
    let wav = srcWav;
    let presenterFile = clipVoice ? source.path : null;
    let tightened = null;
    // Jump cuts: remove long pauses like a human editor (picture and sound cut together). An
    // avatar clip's pauses were placed on purpose (the script's delivery), so it keeps them; a clip
    // joined line by line from his takes already has his edit's pauses (never tightened twice).
    const tg = settings.production.tighten;
    const joinedFrom = clipVoice ? parseJson(source.meta_json, {})?.joinedFrom ?? null : null;
    if (tg?.enabled && pauses.length && mode !== 'avatar' && !joinedFrom?.tight) {
      // "um"/"uh" are only removed when the transcript can be trusted word by word (English
      // in Latin letters); otherwise only measured silences are cut, so speech is never lost.
      const trusted = heard && pkg.language === 'en' && latinShare(heard.text) >= 0.8;
      const fillers = trusted ? heard.words.filter((w) => isFiller(w.text) && Number.isFinite(w.start) && Number.isFinite(w.end)).map((w) => [w.start, w.end]) : [];
      const segs = planCuts({ pauses, fillers, total, maxPause: tg.maxPause });
      const removed = total - keptSeconds(segs);
      if (removed >= 0.4) {
        try {
          const cut = await applyCuts({ dir, wav: srcWav, video: clipVoice ? source.path : null, segs, log });
          wav = cut.wav;
          presenterFile = cut.video ?? presenterFile;
          // Fillers that were cut out of the audio leave the captions too (one inside a kept phrase stays).
          const kept = (w) => segs.some(([s, e]) => (w.start + w.end) / 2 >= s && (w.start + w.end) / 2 < e);
          if (heard) heard = { ...heard, words: heard.words.filter((w) => !isFiller(w.text) || kept(w)).map((w) => ({ ...w, start: remapTime(w.start, segs), end: remapTime(w.end, segs) })) };
          markers = markers ? markers.map((m) => remapTime(m, segs)) : null;
          tightened = { removedSeconds: Math.round(removed * 10) / 10, cuts: segs.length - 1 };
          cutSegs = segs;
          // Where each cut falls in the tightened video (the punch-in zoom changes there).
          cutTimes = segs.slice(0, -1).reduce((acc, [s, e]) => [...acc, (acc.at(-1) ?? 0) + (e - s)], []);
          total = await durationOf(wav);
          log(`jump cuts: removed ${tightened.removedSeconds}s of pauses in ${tightened.cuts} cut(s)`);
        } catch (err) {
          // Jump cuts are an improvement, never a reason to fail: keep the recording as it is.
          log(`jump cuts skipped (${err.message.slice(0, 200)})`, null, 'warn');
        }
      }
    }
    // A clip joined from his takes cuts from one take (or part) to the next at each join: the
    // punch-in changes there too, so the zoom hides the jump the way an editor would.
    if (clipVoice) cutTimes = withJoinCuts(cutTimes, joinedFrom?.segments, cutSegs, joinedFrom?.cuts);
    let timing = timeFromHeard({ heard, total, scenes: pkg.scenes, markers, note: hearing.note });
    // Sentence timing from your pauses, where the words themselves could not be timed (Hinglish,
    // or a recording that strays from the script): measured on the original recording, then
    // moved through the jump cuts. An improvement only: it never fails a render.
    let scriptWords = null;
    let sentenceTiming = null;
    const timingAsHeard = timing;
    // A clip joined line by line knows where each line landed: its captions are the script's words (his spelling),
    // each timed by the word he was heard saying (src/edit/captions.js).
    const joined = joinedFrom?.engine === 'lines' && Array.isArray(joinedFrom.lines) && saved ? joinedCaptionWords({ db, pkg, joinedFrom, words: saved.words }) : null;
    let cutLines = null; // the clip's lines when he cut words in them: no pop-up shows one either
    let everyWord = null; // then also every script word in its place, for what counts the narration's words
    let onScreen = null; // what the captions show where he changed a sentence's caption (nothing else reads it)
    if (joined?.words.every(Boolean)) {
      scriptWords = joined.words;
      sentenceTiming = 'heard';
      cutLines = joined.cut ? joined.lines : null;
      everyWord = joined.everyWord;
      onScreen = joined.onScreen;
    } else if (timing.method !== 'whisper_aligned') {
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
    return { mode: 'upload', speech: timing.durations, durations: timing.durations, words: timing.words, timing: { ...timing, scriptWords, sentenceTiming, transcriptProvenance: saved?.provenance ?? null, ...(cutLines ? { cutLines, everyWord } : {}), ...(onScreen ? { onScreen } : {}) }, tightened, cutTimes, cleanup, recording, files: null, singleFile: wav, presenterFile, provider, voiceLabel, costUsd: 0 };
  }
  const tts = await synthesiseScenes({ scenes: pkg.scenes, dir, settings, db, secrets, jobId, contentId, pkg, isRange }); // [slice1-range]
  if(tts.continuousFile){
    const actual=await durationOf(tts.continuousFile);
    const durations=beatLengths(pkg.scenes.map((scene)=>scene.id),tts.sceneTiming,actual); // the board sizes a line's shot by the same rule (looks/line-seconds.js)
    if(!durations)throw invalid('The stored continuous narration has invalid scene timing');
    const words=pkg.scenes.map((scene)=>tts.continuousWords?.[scene.id]??[]);
    return {mode:'tts',speech:durations,durations,files:null,singleFile:tts.continuousFile,provider:tts.provider,voiceLabel:tts.voiceLabel,costUsd:0,words,timing:{method:'indicf5_proportional',heardText:null,scriptWords:null}};
  }
  const speech = [];
  for (const f of tts.files) speech.push(await durationOf(f.file));
  const durations = speech.map((s, i) => Math.max(1.2, s + (i === 0 ? pad / 2 : pad)));
  log(`narration synthesised (${tts.voiceLabel}): ${speech.reduce((a, b) => a + b, 0).toFixed(1)}s of speech`);
  // Convert 0-based scene word times (ElevenLabs alignment) to absolute video times so the render
  // uses them for card reveals, page/motion clips, and captions exactly as it uses recording words.
  const words = tts.words ? ttsWordsForRender(tts.words, pkg.scenes.map((s) => s.id), durations) : null;
  // Enable word-timed captions when ElevenLabs returned alignment (same path as a transcribed recording).
  const timing = words ? { method: 'elevenlabs_aligned', heardText: null, scriptWords: null } : null;
  return { mode: 'tts', speech, durations, files: tts.files.map((f) => f.file), singleFile: null, provider: tts.provider, voiceLabel: tts.voiceLabel, costUsd: tts.costUsd, ...(words ? { words, timing } : {}) };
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

export const TARGET_LUFS = -14;
// The limiter and the voice-as-stereo filter live with the sound graph (audio-mix.js); the voice filter stays exported here.
export { VOICE_STEREO };
// The true peak allowed as published (after AAC).
export const TP_CEILING = -1;

/**
 * Gain (dB) that brings the narration to -14 LUFS through the peak limiter: measured, applied,
 * re-measured and corrected (the limiter takes back a little on peaky voices). One-pass
 * loudnorm stopped a quiet, peaky phone recording at -17 LUFS, and overshot to -0.6 dBFS on
 * another. Extra boost beyond the first estimate is capped so speech is never squashed.
 */
async function loudnessGain(wav) {
  const { integratedLufs } = await audioStats(wav);
  if (!Number.isFinite(integratedLufs)) return { gainDb: 0, lufs: null };
  const first = TARGET_LUFS - integratedLufs;
  let gain = first;
  for (let i = 0; i < 2; i += 1) {
    const { stderr } = await ffmpeg(['-i', wav, '-af', `volume=${gain.toFixed(2)}dB,${LIMITER},ebur128`, '-f', 'null', '-'], { timeoutMs: 5 * 60_000 });
    const got = Number(stderr.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop()?.match(/-?[\d.]+/)?.[0]);
    if (!Number.isFinite(got) || Math.abs(TARGET_LUFS - got) < 0.3) break;
    gain = Math.min(first + 4, gain + (TARGET_LUFS - got));
  }
  return { gainDb: Math.round(Math.max(-20, Math.min(35, gain)) * 100) / 100, lufs: integratedLufs };
}

/**
 * The finished sound at -14 LUFS: the mix (voice, music, effects, limiter) is measured as it will be
 * published, and when it is more than 0.5 LU off (music and effects add to the voice the first gain
 * was set for) its gain is corrected through the limiter — at most twice, always from the mix, so
 * the limiter never runs on its own output. Returns { file, lufs, gainDb }.
 */
export async function settleLoudness(dir, mix, { target = TARGET_LUFS, measure = audioStats } = {}) {
  let file = mix;
  let gainDb = 0;
  let { integratedLufs: lufs } = await measure(file);
  for (let i = 0; i < 2 && Number.isFinite(lufs) && Math.abs(target - lufs) > 0.5; i += 1) {
    gainDb = Math.round(Math.max(-24, Math.min(24, gainDb + (target - lufs))) * 100) / 100;
    const next = path.join(dir, `mix_level${i}.wav`);
    await ffmpeg(['-y', '-i', mix, '-af', `volume=${gainDb}dB,${LIMITER}`, '-c:a', 'pcm_s16le', next], { cwd: dir, timeoutMs: 5 * 60_000 });
    file = next;
    ({ integratedLufs: lufs } = await measure(file));
  }
  return { file, lufs: Number.isFinite(lufs) ? Math.round(lufs * 10) / 10 : null, gainDb };
}

/**
 * The true peak as published: AAC can lift a voice's peaks a little over the limiter's -2 dBFS. Measured on
 * the encoded `file`; when over `ceiling` its sound is encoded again from the settled mix (`mixFile`, in
 * `dir`), lowered by the excess plus 0.3 dB, the picture copied as it is. Returns { truePeak, trimDb }
 * (truePeak as measured after any fix; null when it cannot be measured).
 */
export async function capTruePeak({ dir, file, mixFile, total, ceiling = TP_CEILING, measure = audioStats }) {
  const before = (await measure(file)).truePeakDbfs;
  if (!Number.isFinite(before) || before <= ceiling) return { truePeak: Number.isFinite(before) ? before : null, trimDb: 0 };
  const trimDb = Math.round((ceiling - 0.3 - before) * 100) / 100;
  const fixed = file.replace(/\.mp4$/, '_tp.mp4');
  await ffmpeg(['-y', '-i', path.basename(file), '-i', path.basename(mixFile), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', `volume=${trimDb}dB`,
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-t', total.toFixed(3), path.basename(fixed)], { cwd: dir, timeoutMs: 10 * 60_000 });
  fs.renameSync(fixed, file);
  const after = (await measure(file)).truePeakDbfs;
  return { truePeak: Number.isFinite(after) ? after : null, trimDb };
}

/** A soft "whoosh" (filtered pink noise, ~0.45 s), made here: no sound library or licence. */
async function makeWhoosh(dir) {
  const file = path.join(dir, 'whoosh.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'anoisesrc=d=0.45:c=pink:r=48000:a=0.5', '-af', 'highpass=f=400,lowpass=f=6500,afade=t=in:d=0.22:curve=qsin,afade=t=out:st=0.22:d=0.23:curve=qsin,volume=-12dB', '-ac', '1', '-c:a', 'pcm_s16le', file], { cwd: dir });
  return file;
}

/** A soft key tick (30 ms of filtered noise) for text being typed on a page, made here like the whoosh. */
async function makeKey(dir) {
  const file = path.join(dir, 'key.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'anoisesrc=d=0.03:c=white:r=48000:a=0.6:seed=7', '-af', 'highpass=f=2500,lowpass=f=9000,afade=t=out:st=0.004:d=0.026,volume=-26dB', '-ac', '1', '-c:a', 'pcm_s16le', file], { cwd: dir });
  return file;
}

/** A low "missing / not allowed" buzz (0.35 s), for a motion card's missing rule or risky tile. */
async function makeBuzz(dir) {
  const file = path.join(dir, 'buzz.wav');
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*140*t)*(0.6+0.4*sin(2*PI*28*t))*exp(-5*t)':s=48000:d=0.35", '-af', 'lowpass=f=1800,volume=-14dB', '-ac', '1', '-c:a', 'pcm_s16le', file], { cwd: dir });
  return file;
}

/** A mouse click (a short high tick, 50 ms). */
async function makeClick(dir) {
  const file = path.join(dir, 'click.wav');
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*2400*t)*exp(-120*t)':s=48000:d=0.05", '-af', 'highpass=f=800,volume=-18dB', '-ac', '1', '-c:a', 'pcm_s16le', file], { cwd: dir });
  return file;
}

/** A soft "pop" (a short falling tone, ~0.12 s) for a word popping up, made here like the whoosh. */
async function makePop(dir) {
  const file = path.join(dir, 'pop.wav');
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.6*sin(2*PI*(900-2600*t)*t)*exp(-28*t)':s=48000:d=0.12", '-af', 'highpass=f=250,afade=t=in:d=0.004,volume=-15dB', '-ac', '1', '-c:a', 'pcm_s16le', file], { cwd: dir });
  return file;
}

/**
 * A soft hit (~0.18 s) as the opening lands at t = 0: a low thump falling from 110 to about 65 Hz with a short
 * 260 Hz knock on top, because a phone speaker plays almost nothing under ~200 Hz (an 80 Hz thump alone was
 * silent there). Made here like the whoosh.
 */
async function makeHit(dir, level = 1) {
  const { name, filter } = hitSound(level);
  const file = path.join(dir, name);
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.55*sin(2*PI*(110-120*t)*t)*exp(-22*t)+0.3*sin(2*PI*260*t)*exp(-45*t)':s=48000:d=0.18", '-af', filter, '-ac', '1', '-c:a', 'pcm_s16le', file], { cwd: dir });
  return file;
}

/** An upper caption band must not replace or cover an existing timed title/card/pop-up. */
export function captionUpperBandOccupied(cue, overlays = []) {
  // Bounds of a rendered card/title are not all known here. Conservatively reserve the
  // upper band for any overlapping decoration rather than place captions over its words.
  return overlays.some(overlay => overlay.start < cue.end && overlay.end > cue.start);
}

/** Preserve the complete composed picture below the caption header, including source chips and watermarks. */
export function captionHeaderFilter(headerHeight = 0) {
  if (!headerHeight) return '';
  if (!Number.isInteger(headerHeight) || headerHeight < 0 || headerHeight > 1600) throw invalid('The caption header must leave room for the complete picture');
  return `scale=w=1080:h=${1920-headerHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=w=1080:h=1920:x=(ow-iw)/2:y=${headerHeight}:color=0xF4F1EB,setsar=1`;
}

async function finalMux({ dir, settings, total, musicAsset, frame = null, sfxTimes = [], popTimes = [], keyTimes = [], clickTimes = [], buzzTimes = [], hitTimes = [], softHits = [], stems = [], log = () => {}, preview = false, captionHeaderHeight = 0, over = [] }) {
  const out = path.join(dir, 'final.mp4');
  const fontsDir = fontsDirFor(dir);
  const voice = await loudnessGain(path.join(dir, 'narration.wav'));
  const lift = musicAsset ? voiceLift(voice.lufs) : 0;
  // The loudness of the bed as it plays (looped, cut at the video's end), so every file sounds the same at one setting
  // and never covers the voice (musicGainDb): an intro unlike the rest of the file is what is measured.
  const bedInput = ['-stream_loop', '-1'];
  const musicLufs = musicAsset ? (await audioStats(musicAsset.path, { inputOptions: [...bedInput, '-t', total.toFixed(3)] })).integratedLufs : null;
  const held = musicAsset ? bedGain({ production: settings.production, lift, musicLufs, voiceLufs: voice.lufs }).heldDb : 0;
  if (held > 0) log(`music held ${held} dB under the level set, so the voice stays above it`);
  const loud = `volume=${Math.round((voice.gainDb - lift) * 100) / 100}dB`;
  const inputs = ['-i', 'video.mp4', '-i', 'narration.wav'];
  // Standard (limited-range, BT.709) video for the platforms: phones often record full range,
  // which looks crushed or washed out once uploaded.
  // A drawn part over a change of picture (a whip) is laid before the colour step: it holds video.mp4's own colours. Its
  // inputs follow video.mp4 and the sound.
  const laid = layParts(over, '0:v', 2, over.length ? await colourTags(path.join(dir, 'video.mp4')) : null);
  const norm = `${laid.chain.map((c) => `${c};`).join('')}[${laid.label}]scale=out_range=tv:out_color_matrix=bt709,format=yuv420p`;
  // A thin progress bar that fills across the whole video (just below the platform's top UI).
  // Split screens: the progress bar runs along the seam (never across the presenter's face).
  const barY = frame?.split ? (frame.seamY ?? frame.presH) - 3 : settings.production.safeArea.top + 10;
  const accent = settings.brand.colors.accent.slice(1);
  const videoIn = settings.production.progressBar
    ? `${norm},drawbox=x=0:y=${barY}:w=iw:h=8:color=white@0.16:t=fill[pb0];color=c=0x${accent}:s=1080x8:r=${FPS}[pbc];[pb0][pbc]overlay=x='-w+w*t/${total.toFixed(3)}':y=${barY}:shortest=1[pb1];[pb1]`
    : `${norm},`;
  // Voice (+ music) at the measured gain → whooshes at their own level → the peak limiter (audio-mix.js audioMixGraph,
  // with his voice / music / effects trims from editSettings.mix; none = the graph as before).
  // [slice6-audio] music.mute=true → musicAsset is null (withEditSettings sets enabled:false, line ~1703) → voice-only path.
  // [slice6-audio] music.fadeIn/fadeOut → audioFades() appends afade filters; voice track never touched.
  if (musicAsset) inputs.push(...bedInput, '-i', musicAsset.path);
  // Each whoosh starts a little before its card lands, so it peaks as the card appears; a pop
  // lands with its word.
  const sounds = [
    ...(sfxTimes.length ? [{ file: await makeWhoosh(dir), lead: 0.12, times: sfxTimes, tag: 'w' }] : []),
    ...(popTimes.length ? [{ file: await makePop(dir), lead: 0.02, times: popTimes, tag: 'p' }] : []),
    ...(keyTimes.length ? [{ file: await makeKey(dir), lead: 0, times: keyTimes, tag: 'k' }] : []),
    ...(clickTimes.length ? [{ file: await makeClick(dir), lead: 0, times: clickTimes, tag: 'c' }] : []),
    ...(buzzTimes.length ? [{ file: await makeBuzz(dir), lead: 0, times: buzzTimes, tag: 'b' }] : []),
    // A soft hit at t=0 when the cold open lands (the clip appears before a word is spoken).
    ...(hitTimes.length ? [{ file: await makeHit(dir), lead: 0, times: hitTimes, tag: 'h' }] : []),
    // The hits of effects on his picture, each as loud as its effect says.
    ...(await Promise.all(softHits.map(async ({ level, times }, i) => ({ file: await makeHit(dir, level), lead: 0, times, tag: `q${i}` })))),
    // The sound of each saved 3D shot (its stem, checked by the caller), from the start of its scene.
    ...stemSounds(stems),
  ];
  // [slice6-audio] sfx volume + fade in the graph; sfx.mute=true → sfxOn=false → no sounds array.
  const first = inputs.filter((x) => x === '-i').length;
  const placed = placeSounds(sounds, first);
  inputs.push(...sounds.flatMap((snd) => ['-i', path.basename(snd.file)]));
  const audioGraph = audioMixGraph({ production: settings.production, total, loud, music: Boolean(musicAsset), sounds: placed, lift, musicLufs, voiceLufs: voice.lufs });
  // The sound first, on its own: measured as it will be published and settled at -14 LUFS.
  const mix = path.join(dir, 'mix.wav');
  await ffmpeg([...inputs, '-filter_complex', audioGraph, '-map', '[a]', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', '-t', total.toFixed(3), mix], { cwd: dir, timeoutMs: 10 * 60_000 });
  // The mix's working files go, also when settling or the final encode fails.
  const dropMix = () => [mix, path.join(dir, 'mix_level0.wav'), path.join(dir, 'mix_level1.wav')].forEach((f) => fs.rmSync(f, { force: true }));
  const level = await settleLoudness(dir, mix).catch((err) => {
    dropMix();
    throw err;
  });
  log(`final sound ${level.lufs ?? 'n/a'} LUFS${level.gainDb ? ` (mix corrected ${level.gainDb > 0 ? '+' : ''}${level.gainDb} dB)` : ''}`);
  const encode = (encoder) => ['-y', '-i', 'video.mp4', '-i', path.basename(level.file), ...laid.files.flatMap((file) => ['-i', path.basename(file)]),
    '-filter_complex', `${videoIn}${captionHeaderHeight ? `${captionHeaderFilter(captionHeaderHeight)},` : ''}subtitles=filename=captions.ass:fontsdir=${fontsDir}${preview ? `,scale=${PREVIEW.w}:${PREVIEW.h}` : ''},${BT709}[v]`,
    '-map', '[v]', '-map', '1:a',
    ...lastPassArgs(encoder, finalEncoder(settings, preview)),
    '-r', String(FPS), '-g', String(FPS / 2), '-bf', '2',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart', '-t', total.toFixed(3), out];
  try {
    await withEncoder(preview ? 'x264' : settings.hardware.encoder, (encoder) => ffmpeg(encode(encoder), { cwd: dir, timeoutMs: 20 * 60_000 }), { log });
    // Checked as published: the encoded file's true peak, fixed from the settled mix when AAC lifted it. A fix that
    // fails keeps the good encode (the critic still measures the peak and says so).
    const tp = await capTruePeak({ dir, file: out, mixFile: level.file, total }).catch((err) => {
      log(`true peak not checked after AAC (${String(err?.message ?? err).slice(0, 160)}); the video is kept as encoded`, null, 'warn');
      return { truePeak: null, trimDb: 0 };
    });
    if (tp.trimDb) log(`true peak after AAC was over ${TP_CEILING} dBTP: the sound was lowered ${tp.trimDb} dB (now ${tp.truePeak} dBTP)`, null, 'warn');
  } finally {
    dropMix();
  }
  return out;
}

/** What a video's fingerprint holds about the sound of its saved 3D shots (shot-stem.js shotSoundKey): null unless an AI point shows one. */
const shotSoundOf = (db, settings, pkg) => shotSoundKey({ assets: pkg.scenes.map((s) => clipSourceFor(db, s)).filter((src) => src.kind === 'ai').map((src) => src.asset), sfxOn: Boolean(settings.production.sfx?.enabled) });

/** When a card, cutaway or split point comes in (never at the very start): each gets a whoosh. */
const entrancesOf = (overlays, windows) => [...overlays.filter((o) => o.fadeIn && o.start > 0.3).map((o) => o.start), ...windows.map(([a]) => a).filter((a) => a > 0.3)];

/** The two fingerprints of a render's inputs: `plain` (the face not measured: what main always gave) and `measured` (the capped caption zone; the same as `plain` when no zone applies). */
function fingerprintsOf(pkg, args, insertDraw = null, shotSound = null, fixes = {}, footage = null, over = null) {
  // Effects on his footage and his files over his words enter only when they are drawn (footage-effects.js, over-draw.js): without them the key is as it was.
  const of = (measured) => sha256(canonicalJson({ ...renderFingerprintInput(pkg, renderSettings(...args, measured, insertDraw, shotSound, fixes)), ...(footage ? { footageEffects: footage } : {}), ...(over ? { overWords: over } : {}) }));
  return { plain: of(false), measured: of(true) };
}

/**
 * The latest earlier render that can stand in for this one. A face-first video is only reused when its face was measured
 * AND it was made with the measured caption zone: a render from before the zone (plain fingerprint, 470 captions) or one
 * whose face could not be measured is made again, since a new render may now measure it.
 */
function findReusable(db, contentId, fps, face) {
  const rows = db.all("SELECT * FROM renders WHERE content_id = ? AND fingerprint IN (?, ?) AND status = 'succeeded' ORDER BY created_at DESC", contentId, fps.plain, fps.measured);
  return rows.find((r) => !face || (parseJson(r.timings_json, {}).captionClearance?.status !== 'unknown' && r.fingerprint === fps.measured)) ?? null;
}

function reuseRender(db, { contentId, versionId, fingerprints, face }) {
  const prior = findReusable(db, contentId, fingerprints, face);
  if (!prior || !prior.video_path || !fs.existsSync(prior.video_path)) return null;
  return copyRender(db, prior, versionId);
}

/** Render `prior`'s video again as `versionId`'s own render; returns the new render's id. */
export function copyRender(db, prior, versionId) {
  const id = newId('rnd');
  db.run(
    // The same video keeps the cover he chose for it (the new version is approved with it, like any other).
    `INSERT INTO renders (id, content_id, version_id, status, fingerprint, reused_from, dir, video_path, video_sha256, cover_path, cover_choice_json, srt_path, vtt_path, ass_path, duration_s, probe_json, timings_json, tts_provider, assets_json, cost_usd, created_at, finished_at)
     SELECT ?, content_id, ?, 'succeeded', fingerprint, id, dir, video_path, video_sha256, cover_path, cover_choice_json, srt_path, vtt_path, ass_path, duration_s, probe_json, timings_json, tts_provider, assets_json, 0, ?, ? FROM renders WHERE id = ?`,
    id, versionId, nowIso(), nowIso(), prior.id
  );
  return id;
}

/**
 * True when the current version would reuse an earlier render (same video, audio and captions
 * inputs), so a render request can be answered at once on this PC instead of in the cloud.
 */
export function canReuseRender(db, settings, contentId) {
  const now = currentFingerprints(db, settings, contentId);
  if (!now) return false;
  const prior = findReusable(db, contentId, now.fps, now.face);
  return Boolean(prior?.video_path && fs.existsSync(prior.video_path));
}

/** The two fingerprints (fingerprintsOf) the current version of a content item would render with; null when it has no version or no readable package. Exported for the tests. */
export function renderFingerprints(db, settings, contentId) {
  return currentFingerprints(db, settings, contentId)?.fps ?? null;
}

function currentFingerprints(db, settings, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) return null;
  let pkg;
  try{pkg=editorSourcePackage(db,version);}catch{return null;}
  const styled=withCardStyle(settings,pkg);
  settings=withEditSettings({...styled,production:{...styled.production,voice:voiceFor(styled,pkg)}},pkg);
  // NEW-M1: compute face/mixed the same way renderContent does, so layoutAwareApprovedKey
  // returns null for non-face layouts — matching the fingerprint renderContent stores.
  const layout = chooseLayout(db, settings, pkg);
  const face = layout === 'face' || layout === 'mixed';
  const narrationAsset = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", contentId);
  const over = overState({ db, version, pkg });
  const screen = screenKey(screenAssets([...pkg.scenes.map((s) => clipSourceFor(db, s).asset), ...(over ? overRows(db, pkg).values() : [])]), settings);
  return { face, fps: fingerprintsOf(pkg, [settings, narrationAsset, pkg, transcriptKey(db, pkg), screen, layoutAwareApprovedKey(db, version.id, face)], insertDrawState({ db, settings, version, pkg, clip: null }), shotSoundOf(db, settings, pkg), { ...fingerprintFixes(db, settings, pkg, layout), lowWall: lowWallOf(db, { settings, version, pkg }) }, footageState(settings, pkg), over) };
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
      mode === 'photo' ? 'Setup → Presenter → upload your photo, or pick another presenter in Studio → Layout & media.' : 'Studio → Layout & media → upload the clip of you speaking this script.'
    );
  }
  if (asset.kind !== PRESENTER_KINDS[mode]) throw conflict(`The presenter file is a ${asset.kind}, not a ${PRESENTER_KINDS[mode]}`, 'Choose the right file in Studio → Layout & media.');
  return asset;
}

/**
 * The point your face opens a face-first video with (the first point, a hook): the render shows your face and the hook line there, never its AI clip, page, card or visual.
 * One answer for the render and for the looks (src/looks/shot-blocks.js), which refuse what would not be shown there.
 */
export const opensWithFace = (face, i, scene) => face && i === 0 && scene.role === 'hook';

/** What fills a scene's clip half: its media, a stock clip, a screen recording, or its visual. Exported for the test of "what is chosen is what is shown" (test/looks-visual-source.test.js). */
export function clipSourceFor(db, scene) {
  if (scene.visual.type === 'media') return { kind: 'media', asset: assetRow(db, scene.visual.assetId) };
  const b = scene.broll;
  if (b?.kind === 'stock' && b.assetId) return { kind: 'stock', asset: assetRow(db, b.assetId) };
  if (b?.kind === 'recording' && b.assetId) return { kind: 'recording', asset: assetRow(db, b.assetId) };
  if (b?.kind === 'ai' && b.assetId) return { kind: 'ai', asset: assetRow(db, b.assetId) };
  if (b?.kind === 'page' && b.assetId) return { kind: 'page', asset: assetRow(db, b.assetId) };
  if (b?.kind === 'motion' && b.motion) return { kind: 'motion', asset: null };
  return { kind: 'visual', asset: null };
}

/**
 * Each point's layout in a video with a presenter: 'face' (your camera/avatar clip full frame,
 * pop-ups and floating cards) or 'split' (you on top, its clip half below). In a face-first video
 * a point with moving footage (a screen recording, a stock clip, an AI clip) is split, so the
 * footage is seen while you stay on screen; a point may also ask for either (`scene.layout`).
 * Your face always opens a face-first video. Photo presenters and split videos are split throughout.
 */
export function sceneLayouts(db, settings, pkg) {
  const wantsFace = wantsFaceLayout(settings, pkg);
  const moving = (s) => {
    const src = clipSourceFor(db, s);
    return ['stock', 'recording', 'ai', 'page', 'motion'].includes(src.kind) || src.asset?.kind === 'screen_recording';
  };
  // A web page or a motion card asked for full screen (a cutaway) plays over your face; other moving clips play split.
  return pkg.scenes.map((s, i) => (!wantsFace ? 'split' : i === 0 ? 'face' : s.layout ?? (['page', 'motion'].includes(s.broll?.kind) && s.shot === 'cutaway' ? 'face' : moving(s) ? 'split' : 'face')));
}

/**
 * Whether a face-first render of this package opens with a cold open (the split picture over the hook's first sentence):
 * the same test as the render's own (a hook first point, a chosen clip of the right kind whose file is here), minus the
 * hook being at least 1 s long (known only from the voice). Read by the Edit screen's insert notes.
 */
export function coldOpenPlays(db, settings, pkg) {
  const resolved = ['face', 'mixed'].includes(chooseLayout(db, settings, pkg)) ? resolveColdOpen(pkg, settings) : null;
  const scene = resolved ? pkg.scenes.find((s) => s.id === resolved.sceneId) : null;
  const src = scene ? clipSourceFor(db, scene) : null;
  return pkg.scenes[0]?.role === 'hook' && Boolean(src && COLD_OPEN_FILES[src.kind] === src.asset?.kind && src.asset.path && fs.existsSync(src.asset.path));
}

/** Which part of a half screen is on top in this video: its own choice (Studio → AI Edit), else Setup's. */
export const splitOrderOf = (settings, pkg) => (pkg.presenter?.splitOrder ?? settings.presenter.splitOrder ?? 'faceTop') === 'clipTop' ? 'clipTop' : 'faceTop';

const SEAM_STEP = 10; // rows
/** The cards of the split points of this video, each as its question whether it fits a clip half: measured, not drawn (a motion card tells what did not fit). */
function splitCards(db, settings, pkg) {
  const layouts = sceneLayouts(db, settings, pkg);
  return pkg.scenes.filter((_, i) => layouts[i] === 'split').flatMap((scene) => {
    const { kind } = clipSourceFor(db, scene);
    if (kind === 'visual') return [(frame) => cardFits(scene.visual, settings, frame)];
    if (kind !== 'motion') return [];
    const card = { ...motionSpecFor(scene, pkg), duration: 10, style: styleOfSettings(settings) };
    return [(frame) => createMotionCard({ ...card, frame: pageFrameFor(settings, { full: false, splitF: frame }) }).notes.length === 0];
  });
}

/**
 * The two halves of a split point of this video: with the clip on top they leave room for his head as it was measured, but no less than its cards need. The whole
 * video has one seam: the highest at which every card fits that fits without his head.
 */
export function splitFrameOf(db, settings, pkg, bars = null) {
  const order = splitOrderOf(settings, pkg);
  const plain = splitFrame(settings, order);
  const head = order === 'clipTop' ? headInSplit(db, pkg, bars) : null;
  if (!head) return plain;
  const cards = splitCards(db, settings, pkg).filter((fitsIn) => fitsIn(plain));
  let frame = splitFrame(settings, order, head);
  while (!cards.every((fitsIn) => fitsIn(frame))) {
    if (frame.seamY >= plain.seamY) return plain;
    frame = splitFrame(settings, order, head, frame.seamY + SEAM_STEP);
  }
  return frame;
}

/**
 * 'face' (every point full face), 'split' (every point split), 'mixed' (face-first with split
 * points for demos) or 'full' (no presenter).
 */
export function chooseLayout(db, settings, pkg) {
  if (presenterMode(pkg) === 'none') return 'full';
  const per = sceneLayouts(db, settings, pkg);
  return per.every((l) => l === 'split') ? 'split' : per.every((l) => l === 'face') ? 'face' : 'mixed';
}

// Visuals that carry something the narration does not say (a prompt to copy, code, a comparison,
// a real screenshot) stay as cards over your face; the rest become word-timed pop-ups.
export const CARD_VISUALS = new Set(['prompt', 'code', 'compare', 'media']);

/**
 * M7: Build the flat word list used by moves to resolve word-anchor timings.
 * Exported so render.js calls it for ALL layout types (face, split, none) and so
 * tests can verify the computation without a full render.
 *
 * `wordsOf(i)` returns the timed word array for scene i (may be null for scenes with no timing).
 * The idx counter advances even for scenes with no timing, keeping it in sync with the sequential
 * idx that buildMovesWordList (director side) uses when building the word list from narration text.
 *
 * @param {Array<{narration: string}>} scenes
 * @param {(i: number) => Array|null} wordsOf
 * @returns {{ words: Array } | null}
 */
export function buildMoveSpoken(scenes, wordsOf) {
  let idx = 0;
  const words = [];
  for (let i = 0; i < scenes.length; i++) {
    const ws = wordsOf(i);
    if (ws) {
      for (const w of ws) { words.push({ ...w, idx: idx++ }); }
    } else {
      idx += (scenes[i]?.narration ?? '').trim().split(/\s+/).filter(Boolean).length;
    }
  }
  return words.length > 0 ? { words } : null;
}

/**
 * Auto punch-in (Setup → production.autoPunchIn, off at first): your face reframes at a sentence start inside
 * every still stretch over 4 s (static-stretch.js punchInTimes). It rides the punch-in zoom, so it needs that
 * on, and a photo presenter has no shots to reframe. Returns the times (seconds) to add to the punch boundaries.
 */
// The file kind each cold-open clip must have (as presenter-actions.js setSceneClip saves them).
const COLD_OPEN_FILES = { stock: 'stock_video', recording: 'screen_recording' };
// The cold open from a screen recording ends this long before the end of what the edit shows of it (the last
// moments of a recording often show the recorder being stopped).
const COLD_OPEN_END_MARGIN = 1;

/**
 * Where in its file the cold open's clip starts (seconds): a stock clip from its start; your screen recording at the
 * end of the part this video's edit already shows of it (`plan`: planRecording's fit), where the result is. Never
 * from a part the edit cut away, which no one has seen in a render.
 * With a time map (loading sped through) and the scan's `activity` (file seconds), the clip ends where the last
 * action in that part ends: a recording that closes on a spinner opens on the result, not on the spinner.
 */
export function coldOpenFrom(kind, plan, duration, activity = null) {
  if (kind !== 'recording' || !plan) return 0;
  const shownEnd = plan.clipStart + plan.duration * plan.factor;
  const lastAction = plan.timeMap && activity?.length
    ? activity.filter(([a, b, k]) => k === 'active' && b > plan.clipStart && b <= shownEnd - COLD_OPEN_END_MARGIN).at(-1)?.[1] ?? null
    : null;
  const end = lastAction ?? shownEnd - COLD_OPEN_END_MARGIN;
  return Math.round(Math.max(plan.clipStart, end - duration) * 1000) / 1000;
}

/** A face-first video's moving footage: its split windows (a clip plays in the clip half) and video overlays. */
const faceMoving = (splitWindows, overlays) => [...splitWindows, ...overlays.filter((o) => o.video && !o.still).map((o) => [o.start, o.end])]
  .map(([a, b]) => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000]);

export function autoPunchIns({ settings, mode, events, total, starts, covered = [], moving = [], log = () => {} }) {
  if (!settings.production.autoPunchIn || mode === 'photo') return [];
  if (!settings.presenter.jumpZoom) {
    log('auto punch-in skipped: it needs the punch-in zoom on (Setup → Presenter)', null, 'warn');
    return [];
  }
  const times = punchInTimes(events, total, starts, { covered, moving, minShot: MIN_SHOT });
  if (times.length) log(`auto punch-in: ${times.length} reframe(s) in still stretches over 4 s (${times.map((x) => `${x.toFixed(1)}s`).join(', ')})`);
  return times;
}
// Change this when the face-first edit (pop-ups, depth, split points, punch-ins) changes, so
// renders made the old way are not reused for the new look.
const EDITING = 'popups-depth-mixed-v2-slides-cold-cuts';
const HOOK_TITLE_SECONDS = 5; // the opening title behind your head stays this long at most
const TITLE_FLASH = 0.5; // a section preview with less of the title left than this shows none

/** How long the opening title stands at most: on his own recording as long as it takes to read (title.rule.js). */
export const titleMost = (pkg) => (isRecordingOrigin(pkg) ? titleSeconds(hookLineOf(pkg)) : HOOK_TITLE_SECONDS);

/**
 * From when the title stands in this render, and until when in the video at most. On his recording it is read after the clip that opens the video. A section
 * (`range`) may not hold that clip: it is told how long it lasts in the whole video (`coldOpen`).
 */
export function titleIn(pkg, { coldOpenEnd, range = null }) {
  if (!isRecordingOrigin(pkg)) return { start: coldOpenEnd, most: HOOK_TITLE_SECONDS };
  const clip = range?.coldOpen ?? coldOpenEnd;
  return { start: Math.max(coldOpenEnd, clip - (range?.openedAt ?? 0)), most: clip + titleMost(pkg) };
}

/** When the title shows, `most` seconds at most. `openedAt`: a section preview starts this many seconds into the opening; null: the title is already gone there. */
export function titleSpan({ start = 0, hookEnd, openedAt = 0, most = HOOK_TITLE_SECONDS }) {
  const end = Math.min(hookEnd, most - openedAt);
  return openedAt > 0 && end - start < TITLE_FLASH ? null : { start, end };
}

const assetUse = (a) => ({ kind: a.kind, name: a.original_name, origin: a.origin, license: a.license, attribution: a.attribution, usage_rights: a.usage_rights, assetId: a.id, privacy_checked: Boolean(a.privacy_checked) });
const relWords = (ws, start) => (ws ?? []).map((w) => ({ ...w, startRel: w.start - start }));
const OWN_VOICE = new Set(['upload', 'camera', 'avatar']);

// A preview: the same video made quickly to look at (540×960, fastest encodes, his own room
// instead of the studio cut-out, the light polish without the depth cut-out, no cover or frame
// check). Never approved, published or reused.
export const PREVIEW = Object.freeze({ w: 540, h: 960, crf: 30 });
export const previewSettings = (settings) => ({ ...settings, hardware: { ...settings.hardware, x264Preset: 'ultrafast' } });

/**
 * The published master's encoder (Phase 3.3a, VMAF against review 104's lossless base, with the app's GOP and 8 Mbit/s
 * cap): veryfast crf 20 scored 83.2; medium crf 18 after crf 12 intermediates 85.4, at about 3x the final encode's
 * time; slow added 0.1 for 70% more time, and crf 17 nothing (the cap binds). "fast" keeps the old encode; a preview
 * stays the quickest.
 */
export function finalEncoder(settings, preview = false) {
  if (preview) return { preset: settings.hardware.x264Preset, crf: PREVIEW.crf };
  return settings.production.finalQuality === 'fast' ? { preset: settings.hardware.x264Preset, crf: 20 } : { preset: 'medium', crf: 18 };
}
export function previewPackage(pkg) {
  const p = pkg.presenter;
  if (p?.background !== 'studio' && p?.look !== 'depth') return pkg;
  return { ...pkg, presenter: { ...p, ...(p.background === 'studio' ? { background: 'original' } : {}), ...(p.look === 'depth' ? { look: 'polish' } : {}) } };
}

/**
 * Render the current version (`preview`: a quick look kept as a render with status 'preview' —
 * never approved, published, checked, reused, nor changing the video's state). Returns { renderId,
 * reused, durationSeconds }.
 */
export async function renderContent({ db, secrets, settings: given, contentId, jobId = null, log = () => {}, force = false, preview = false, sceneRange = null, packageHint = null, presenterOverride = null, footageSeams = {} }) {
  // footageSeams, for the tests: { draw } in place of the drawing browser; { matte: { cut, read } } in place of the model that measures him; { him } in place of the cut-out's models; { onCues(cues), onMux(args) } see what the
  // captions and the last pass are given.
  const isRange = sceneRange !== null; // [slice1-range] range preview: subset of scenes, stage cache on
  const base = preview ? previewSettings(given) : given;
  const item = getItem(db, contentId);
  if (LOCKED_STATES.has(item.state) && !isRange) throw conflict(`Rendering is locked while content is "${item.state}"`, 'Edit the script (creating a new version) to change an approved video.'); // [slice1-range] range preview never changes version/approval — allow all editor-accessible states
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script to render yet', 'Generate or write the script first.');
  const sourcePackage = packageHint ?? editorSourcePackage(db, version); // [slice1-range] draft package for range renders
  if (!packageHint && beforeFirstJoin(sourcePackage)) throw conflict('Your takes are not joined for this edit yet', 'Press "Next: Check" in Edit: it joins them, then the video is made with your face and your voice.');
  const pkg = (() => { const base = preview ? previewPackage(sourcePackage) : sourcePackage; return isRange ? { ...base, scenes: base.scenes.slice(sceneRange.from, sceneRange.to + 1) } : base; })(); // [slice1-range] filter scenes; fingerprint unchanged for full renders (isRange=false)
  // The card style this video is drawn in (card-style.js: his choice for it, else by its topic), resolved once: every
  // card, slide and page clip reads it from these settings, and it is part of the render's fingerprint.
  const styled=withCardStyle(base,pkg);
  const settings = withEditSettings({...styled,production:{...styled.production,voice:voiceFor(styled,pkg)}},pkg);
  const cardStyleObj = styleOfSettings(settings);
  const narrationAsset = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", contentId);
  const mode = presenterMode(pkg);
  // Item 6: animated presenter videos use the animated-render pipeline, not this render path.
  // Reaching this function with mode='animated' means the caller used the wrong route.
  if (mode === 'animated') throw conflict('This is an animated video', 'Use Studio → Animated video to render it');
  const withPresenter = mode !== 'none';
  // When this render is a fallback because AI Edit could not run, the queued job payload carries
  // aiEditSkip: { reason, step, at } (set by renderAsRecorded in recording-route.js). Look it up
  // now so it can be written to timings_json for the QC check and the Studio banner.
  const jobRow = jobId ? db.get('SELECT payload_json FROM jobs WHERE id = ?', jobId) : null;
  const aiEditSkip = parseJson(jobRow?.payload_json, {}).aiEditSkip ?? null;
  const layout = chooseLayout(db, settings, pkg);
  // Face-first, alone or with split points for demos; `split`: split throughout.
  const mixed = layout === 'mixed';
  const face = layout === 'face' || mixed;
  const split = layout === 'split';
  const perScene = face ? sceneLayouts(db, settings, pkg) : [];
  // Screen tutorial mode: each screen recording is scanned before anything reads it (private details blurred, a
  // filmed screen steadied), and every read below takes that clean copy (docs/SCREEN-TUTORIAL.md).
  // His files over his words (over-draw.js): null unless this version draws any. A range of points on the whole clip has no place for them.
  const over = isRange && !presenterOverride ? null : overState({ db, version, pkg, clip: presenterOverride, draft: Boolean(packageHint) });
  const filesHere = () => { if (over) assertFilesHere(pkg, overRows(db, pkg)); };
  if (force || preview || cardsAllowed(db, version)) filesHere(); // else its finished video may still be used again, below
  const sceneAssets = () => [...pkg.scenes.map((s) => clipSourceFor(db, s).asset), ...(over ? overRows(db, pkg).values() : [])];
  const screens = await screenSources(db, screenAssets(sceneAssets()), { settings, log, signal: jobSignal() });
  const sourceOf = (scene) => withScreenSource(clipSourceFor(db, scene), screens);
  const screenSettings = settings.production.screenTutorial ?? {};
  if (mixed) log(`face-first with split points for demos: point${perScene.filter((l) => l === 'split').length > 1 ? 's' : ''} ${perScene.map((l, i) => (l === 'split' ? i + 1 : null)).filter(Boolean).join(', ')} show ${splitOrderOf(settings, pkg) === 'clipTop' ? 'the demo on top and you below' : 'you on top and the demo below'}`);
  // Cold open: a real (non-AI) clip fills the clip half during the first 1–3 seconds of the hook.
  const coldOpenResolved = face ? resolveColdOpen(pkg, settings) : null;
  const coldOpenScene = coldOpenResolved ? pkg.scenes.find((s) => s.id === coldOpenResolved.sceneId) : null;
  const coldOpenSrc = coldOpenScene ? sourceOf(coldOpenScene) : null;
  // Only moving footage whose file is here, of the kind the point says (an AI clip labelled stock in a hand-made
  // package never opens a video untagged): anything else would leave the clip half black.
  const coldOpenActive = Boolean(coldOpenSrc && COLD_OPEN_FILES[coldOpenSrc.kind] === coldOpenSrc.asset?.kind && coldOpenSrc.asset.path && fs.existsSync(coldOpenSrc.asset.path));
  if (coldOpenResolved && !coldOpenActive) log('cold open: skipped, the chosen point has no clip file here (a stock clip or your screen recording)', null, 'warn');
  // The rows are read again here: the scan above may have just made a clean copy.
  // M6 render-time: fingerprint includes approved timeline key ONLY for face/mixed layouts.
  // When layout switches to split/full after approval, the key becomes null (same as
  // "no approved timeline") so the render fingerprint changes and a fresh render is triggered,
  // which will show the Hinglish QC warning via nonFaceMoveWarning below.
  // `fingerprint` is what main always gave (the face is not known yet); once it was measured the render is filed under `fingerprints.measured`.
  // His place in the frame is asked once, for the whole video: a section of it shows him where the finished video does.
  if (face || (split && splitOrderOf(settings, sourcePackage) === 'clipTop')) await scanOwnClip(db, sourcePackage, { log });
  const his = face ? placing({ db, settings, version, pkg: sceneRange?.whole ?? sourcePackage }) : null;
  // Editor cards (B1): null unless the switch is on, a text insert is there and this version may still change; a section is checked on its own window clip.
  const insertDraw = insertDrawState({ db, settings, version, pkg, clip: presenterOverride });
  const drawnCards = []; // the inserts this render drew, recorded in its timings (the Edit screen counts the ones an approved video lacks)
  let overPlan = NO_RUNS; // where his files stand over his words, and those this render drew
  let overDrawn = [];
  let overSeams = []; // where the captions stand while one is above him
  const lowWall = lowWallOf(db, { settings, version, pkg });
  const fingerprints = fingerprintsOf(pkg, [settings, narrationAsset, pkg, transcriptKey(db, pkg, narrationAsset), screenKey(screenAssets(sceneAssets()), settings), layoutAwareApprovedKey(db, version.id, face)], insertDraw, shotSoundOf(db, settings, pkg), { ...fingerprintFixes(db, settings, pkg, layout), lowWall }, footageState(settings, pkg), over);
  const fingerprint = fingerprints.plain;
  const footage = footageState(settings, pkg); // effects on his footage, when the switch is on and the video has any
  let fx = null; // what this render did with them (footage-effects.js)
  let composePicture = async (state) => state; // the face-first compose, run again when a part over a cut is lost

  if (!force && !preview) {
    const reused = reuseRender(db, { contentId, versionId: version.id, fingerprints, face });
    if (reused) {
      log('video, audio and captions unchanged since the last render — reusing it (metadata-only edit)');
      if (item.state !== 'rendered') transition(db, contentId, 'rendered', { reason: `Render reused for v${version.version_no}` });
      return { renderId: reused, reused: true };
    }
    filesHere();
  }
  if (over) await assertFilesShow(pkg, overRows(db, pkg));

  // The stage cache gives way first: it is never why a render cannot start (src/media/stage-cache.js).
  try {
    const room = makeRoomForRender();
    if (room.removed) log(`stage cache: ${room.removed} older result(s) removed (${Math.round(room.freedBytes / 1e6)} MB) to make room for this render`);
  } catch (err) {
    log(`stage cache: could not make room (${String(err.message).slice(0, 120)})`, null, 'warn');
  }
  assertDiskSpace(paths.data);
  const renderId = newId('rnd');
  const dir = path.join(paths.media, contentId, renderId);
  fs.mkdirSync(dir, { recursive: true });
  db.run('INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', renderId, contentId, version.id, isRange ? 'range_previewing' : preview ? 'previewing' : 'running', fingerprint, dir, nowIso()); // [slice1-range]
  const started = Date.now();
  try {
    assertVoiceSpeaksLanguage(settings, pkg, narrationAsset);
    if (insertDraw && !face) for (const line of skippedInserts(pkg, 'split layout')) log(line, null, 'warn');
    if (over && !face) log('his files over his words are left out: this whole video is split', null, 'warn');
    // Editor 2c: a section preview hands its window clip in directly (never an asset row); null finds it as always.
    let presenterAsset = withPresenter ? presenterOverride ?? presenterAssetFor(db, settings, pkg) : null;
    // Black bars around your picture (a phone used as a webcam): cropped first, so your face is
    // placed and scaled from what is really there.
    let bars = null;
    if (presenterAsset && CLIP_VOICE.has(mode)) {
      bars = await activeArea(presenterAsset.path).catch(() => null);
      if (bars) {
        presenterAsset = { ...presenterAsset, path: await cropToArea({ dir, file: presenterAsset.path, area: bars }) };
        log(`black bars removed: your picture is ${bars.w}×${bars.h} inside a ${bars.iw}×${bars.ih} frame (a phone used as a webcam adds them; the phone's camera app records the full picture)`);
      }
    }
    let audio = await buildAudio({ db, secrets, settings, pkg, dir, contentId, jobId, narrationAsset, presenterAsset, log, isRange }); // [slice1-range]
    // Your camera clip in the designed studio: you cut out (locally), the room replaced; video and voice as recorded.
    let studioUsed = false;
    let studioFile = null;
    // Face-first with something above you that needs more room: you are moved down inside the studio, so
    // the room still fills the top of the picture.
    let lifted = null;
    let inStudio = null; // your place in the frame, for a clip made with the studio
    // Where your face is in the clip as used, measured from your outline (studio), else the set height.
    let measuredFaceY = null;
    let faceYInTake = null; // where it was before the studio moved him
    // Your cut-out, frame for frame with the studio clip: text can then be set behind you.
    let matteSrc = null;
    // A camera clip, or an avatar clip made from one (your lip-synced twin), can stand in the studio.
    if (CLIP_VOICE.has(mode) && pkg.presenter?.background === 'studio') {
      const video = audio.presenterFile ?? presenterAsset.path;
      const size = face ? await displaySize(video) : null;
      // Face-first: you come down inside the studio by as much as your place says (place.rule.js). When cards or the title
      // behind you ask for the low place and nobody measured your head in your takes, your outline is measured for it here.
      const own = size && (his.head || !standsLow({ ...his.above, cutOut: true })) ? his.at(size, { cutOut: true, bars }) : null;
      const autoLift = size && !own ? (faceY) => studioLift(facePlacement({ ...size, faceY }), size.ih, faceY).lift : null;
      const photo = pkg.presenter.backdrop?.assetId ? assetRow(db, pkg.presenter.backdrop.assetId) : null;
      if (pkg.presenter.backdrop?.assetId && !(photo && fs.existsSync(photo.path))) throw conflict('The studio photo for this video is missing', 'Relink it in Edit room → Media (upload a replacement of the same kind).'); // [slice3-relink]
      const studio = await studioClip({ dir, video, settings, grade: pkg.presenter.studioGrade ?? 'neutral', autoLift, ...(own ? { lift: studioLift(own, size.ih, 0).lift } : {}), backdropFile: photo?.path ?? null, log });
      if (studio) {
        audio = { ...audio, presenterFile: studio };
        studioUsed = true;
        studioFile = studio;
        matteSrc = studioMatteOf(studio);
        const placed = studioPlacement(studio);
        if (size && Number.isFinite(placed.faceY)) {
          faceYInTake = placed.faceY;
          measuredFaceY = placed.faceY + (placed.lift ?? 0) / size.ih;
          if (placed.lift) lifted = placed.lift;
          inStudio = { ...hisPlace({ ...size, focusY: measuredFaceY, above: { ...his.above, cutOut: true } }), shift: 0, faceY: measuredFaceY };
        } else if (own) {
          const down = studioLift(own, size.ih, own.faceY);
          if (down.lift) lifted = down.lift;
          inStudio = { ...own, shift: 0, faceY: down.faceY };
        }
      }
    }
    // What the recording itself was like (QC turns it into advice for the next take): the sound
    // from buildAudio, plus for a camera clip how washed out it is and how bright the room is.
    const dark = audio.recording && mode === 'camera' ? await darkLevel(presenterAsset.path).catch(() => Number.NaN) : Number.NaN;
    const recording = audio.recording ? { ...audio.recording, dark: Number.isFinite(dark) ? dark : null, ...(studioFile ? studioStats(studioFile) : {}) } : null;
    log(`narration ready after ${Math.round((Date.now() - started) / 1000)}s`);
    const halves = splitFrameOf(db, settings, sceneRange?.whole ?? sourcePackage, bars);
    const frame = face ? faceFrame(settings) : split ? halves : layoutFrame(settings);
    const canvas = split || face ? frame.canvas : VIDEO_CANVAS;
    // Face-first with split points: those points use the split geometry (you on top, demo below).
    // Also needed when a cold open is active in a pure face layout.
    const splitF = (mixed || coldOpenActive) ? halves : null;
    const splitWindows = [];
    // Resolved when the cold open runs (set inside the scene loop for mixed, after encoding for face).
    let coldOpenEnd = 0;
    let coldOpenTimings = null;
    // Word-timed pop-ups and the opening title, planned per point and drawn once your head is placed.
    const beatPlans = [];
    let hookPlan = null;
    // The white-box hook line (face-first): the hook scene's headline, else the cover text.
    const hookLine = hookLineOf(pkg);
    const ownRecording = isRecordingOrigin(pkg);
    const titleHere = () => titleIn(pkg, { coldOpenEnd, range: sceneRange });
    // A transcript in the script's own alphabet (English recognised in Latin letters) can time
    // card reveals and captions word by word; Hinglish/Hindi use the script's words instead.
    const transcriptFits = pkg.language === 'en' && latinShare(audio.timing?.heardText) >= 0.8;
    const wantSpoken = settings.production.captions.source === 'spoken' && audio.timing?.spoken;
    const onScreen = audio.timing?.onScreen ?? null; // his own caption words (caption-lines.js): the captions and the pop-ups
    const spoken = wantSpoken && transcriptFits ? audio.timing.spoken.map(expandWords) : null;
    const shownWords = captionWords(audio, pkg.scenes, spoken);
    // A point's words with their times in the video, as the pop-ups use them (where a sentence starts).
    const wordsOf = (i) => (audio.timing?.scriptWords?.[i] && !transcriptFits ? audio.timing.scriptWords[i] : audio.words?.[i]) ?? null;
    // Effect anchors are word numbers of the narration: a cut word keeps its number.
    const numberedWordsOf = (i) => (audio.timing?.everyWord?.[i] && !transcriptFits ? audio.timing.everyWord[i] : wordsOf(i));
    const faceOverlays = [];
    let seenOverlays = faceOverlays; // what is put on screen: a page close-up takes a page card's place
    const sa = settings.production.safeArea;
    let aiTagFile = null;
    const aiTag = () => (aiTagFile ??= labelTagPng(dir, settings, 'AI-generated', 'tag_ai.png'));
    const labelTags = new Map(); // of his files over his words, one picture for each text
    const labelTag = (label) => {
      if (!labelTags.has(label)) labelTags.set(label, labelTagPng(dir, settings, label, `tag_over_${labelTags.size}.png`));
      return { ...labelTags.get(label), x: sa.left, y: sa.top + 24 };
    };
    // Bounced versions of AI clips for the face-layout overlay path: keyed by source asset path
    // so the same clip is only reversed once per render even if it appears on multiple points.
    const bouncedByPath = new Map();

    // Screen recordings are fitted to their scene first: a scene may be extended (TTS only),
    // so durations must be final before audio is mixed and the total is known.
    const recordingPlans = {};
    const recordingNotes = [];
    // Seconds of loading and waiting each screen recording skipped through (QC's privacy.screen_scan line shows it).
    const idleSaved = {};
    const idleMax = screenSettings.idleSpeedUp ? screenSettings.idleMaxSpeed : 0;
    for (const [i, scene] of pkg.scenes.entries()) {
      const src = sourceOf(scene);
      if (src.asset?.kind !== 'screen_recording') continue;
      const wanted = scene.visual.type === 'media' ? scene.visual : { fit:'speed',clipStart:scene.broll?.clipStart,clipEnd:scene.broll?.clipEnd };
      const visual = audio.singleFile && wanted.fit === 'extend' ? { ...wanted, fit: 'speed' } : wanted;
      const plan = await planRecording(src.asset, visual, audio.durations[i], { activity: screens.get(src.asset.id)?.meta?.activity ?? null, idleMax });
      recordingPlans[i] = plan;
      audio = { ...audio, durations: audio.durations.map((d, k) => (k === i ? plan.duration : d)) };
      const idle = idleNote(plan, idleMax);
      if (idle) {
        recordingNotes.push({ sceneId: scene.id, note: idle });
        idleSaved[src.asset.id] = (idleSaved[src.asset.id] ?? 0) + plan.idleSaved;
      }
      if (plan.speedUp) recordingNotes.push({ sceneId: scene.id, note: `recording sped up ${plan.speedUp.toFixed(1)}×` });
      if (plan.cut) recordingNotes.push({ sceneId: scene.id, note: 'recording is longer than its scene and was cut — trim it, choose "extend", or set a start time' });
    }
    const total = audio.durations.reduce((a, b) => a + b, 0);
    // The cold open lasts the hook's first sentence (1–3 s), set once here so the clip track, the title and the
    // sounds agree. A hook under 1 s has none.
    if (coldOpenActive && pkg.scenes[0]?.role === 'hook') {
      // To the millisecond, like every other time the edit records.
      coldOpenEnd = Math.round(coldOpenDuration(pkg.scenes[0].narration, audio.timing?.everyWord?.[0] ?? audio.timing?.scriptWords?.[0] ?? audio.words?.[0] ?? null, audio.durations[0]) * 1000) / 1000;
      if (coldOpenEnd > 0) {
        coldOpenTimings = { start: 0, end: coldOpenEnd, sceneId: coldOpenScene.id };
        splitWindows.push([0, coldOpenEnd]);
      } else log('cold open: skipped, the hook is shorter than 1 s', null, 'warn');
    }
    await mixAudio({ dir, audio, total });

    const slideIssues = [];
    // Real web pages: highlights that were not on the captured page, and the stamps' pops.
    const pageNotes = [];
    const pagePops = [];
    // A re-creation on a page: the key ticks of its typing and the clicks of its cursor.
    const pageKeys = [];
    const pageClicks = [];
    const cardSounds = []; // of the page cards over his picture: a close-up that replaces one silences it
    // Motion cards: a buzz for what was missing or risky, and what did not fit (QC shows it).
    const pageBuzz = [];
    const motionNotes = [];
    const usedAssets = presenterAsset ? [assetUse(presenterAsset)] : [];
    const encodes = [];
    const shotStems = []; // the checked sound stem of each saved 3D shot on screen, with the start and length of its scene
    let stemFailed = false; // a stem was wanted and did not play: the render is filed so that the next export renders again (storedFingerprint)
    const sfxOn = Boolean(settings.production.sfx?.enabled); // the sound effects switch: also decides whether a shot's stem is looked at
    let t = 0;
    const timings = [];
    const tScenes = Date.now();
    const pictures = pictureSlots(audio.durations); // the whole frames of each point's picture, for the pictures joined end to end
    for (const [i, scene] of pkg.scenes.entries()) {
      const src = sourceOf(scene);
      if(['stock','ai'].includes(src.kind) && src.asset)src.asset=await boundedClipAsset(src.asset,scene.broll,{dir,index:i,log});
      if (src.asset) usedAssets.push(assetUse(src.asset));
      const duration = audio.durations[i];
      // A split point of a face-first video: its clip half is encoded like a split video's, and
      // the split picture plays over your full-frame clip for its time.
      const splitHere = mixed && perScene[i] === 'split';
      const sceneSplit = split || splitHere;
      // `encodes` are joined end to end, so each fills its slot of whole frames; a picture laid over your clip at its own time keeps the point's length.
      const joined = !face || splitHere;
      const slot = pictures[i];
      const shown = joined ? slot.seconds : duration;
      if (splitHere) splitWindows.push([t, t + duration]);
      // Your face full frame in a face-first video with split points: the clip track gets a blank; the hook's
      // first seconds hold the cold open's clip instead (and the blank the rest), so every later clip keeps its time.
      if (mixed && !splitHere) {
        if (coldOpenTimings && i === 0) {
          const parts = cutSlot(slot, coldOpenEnd);
          encodes.push({ coldOpen: true, index: 'co', src: coldOpenSrc, duration: parts[0].seconds });
          if (parts[1]) encodes.push({ gap: true, index: 'co_tail', duration: parts[1].seconds });
        } else {
          encodes.push({ gap: true, index: i, duration: slot.seconds });
        }
      }
      if (sceneSplit && src.kind === 'stock') {
        if (!src.asset || !fs.existsSync(src.asset.path)) throw conflict(`The stock clip for scene ${i + 1} is missing`, 'Relink it in Edit room → Media (upload a replacement of the same kind).'); // [slice3-relink]
        encodes.push({ stock: true, index: i, asset: src.asset, duration: shown });
        timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: [0], clip: 'stock', ...(face ? { layout: perScene[i] } : {}) });
        t += duration;
        continue;
      }
      // An AI clip (e.g. Veo) you generated: the clip half under your face (full screen when its
      // point asks for your face layout, or with no presenter), with its "AI-generated" tag.
      // Your face still opens a face-first video.
      if (src.kind === 'ai') {
        if (!src.asset || !fs.existsSync(src.asset.path)) throw conflict(`The AI clip for scene ${i + 1} is missing`, 'Relink it in Edit room → Media (upload a replacement of the same kind).'); // [slice3-relink]
        if (opensWithFace(face, i, scene)) {
          slideIssues.push({ sceneId: scene.id, issue: 'AI clip on the opening point is not shown: your face opens a face-first video' });
        } else {
          // A saved 3D shot the length of this point (a frame either way) is played exactly (never slowed, bounced or looped; a frame short it
          // holds its last frame), and its sound stem, when the manifest names one that checks out, goes into the final mix from the start of
          // this scene, cut to its length. Any other length plays as an ordinary clip (shot-stem.js shotPlay). The stem is copied into the render
          // folder and the copy is what is checked and mixed (a swapped or deleted original cannot reach the mix, nor fail the render).
          const { exact, stem, stemFailed: failed } = await shotPlay(src.asset, { duration, sfxOn, log, dir, name: `shot_stem_${shotStems.length}.wav` });
          if (stem) shotStems.push(joined ? { file: stem, start: slot.start, dur: shown } : { file: stem, start: t, dur: duration }); // from the first frame of its picture
          if (failed) stemFailed = true;
          if (face && !splitHere) {
            const tag = aiTag();
            // fit: true — composeFace uses fitOverFill (whole picture over a blurred fill) so the
            // AI generator's corner watermark and edge columns are never cropped away.
            // Bounce the clip so a loop has no visible jump back to frame zero.
            const clipSrc = src.asset.path;
            const fillInfo = aiFill(Number((await probe(clipSrc).catch(() => null))?.format?.duration), duration, { exact });
            let overlayFile = clipSrc;
            let overlaySlow;
            if (fillInfo.bounce) {
              if (!bouncedByPath.has(clipSrc)) {
                const bouncedPath = path.join(dir, `bounce_face_${bouncedByPath.size}.mp4`);
                // A reverse that fails is logged and the clip plays the plain loop (the render goes on).
                const { file } = await bounceForRender(clipSrc, bouncedPath, { log });
                bouncedByPath.set(clipSrc, file);
              }
              const bouncedResult = bouncedByPath.get(clipSrc);
              if (bouncedResult) {
                overlayFile = bouncedResult;
                overlaySlow = fillInfo.slow; // undefined for loop case — composeFace trims at duration
              }
              // No bounced file (refused or failed): overlayFile stays as the original (stream_loop handles it).
            }
            faceOverlays.push({ file: overlayFile, video: true, fit: true, x: 0, y: 0, start: t, end: t + duration, fadeIn: true, slide: true, ...(overlaySlow != null ? { slow: overlaySlow } : {}), ...(exact ? { exact } : {}) });
            faceOverlays.push({ file: tag.file, x: sa.left, y: sa.top + 24, start: t, end: t + duration, fadeIn: false, slide: true });
          } else {
            encodes.push({ stock: true, ai: true, index: i, asset: src.asset, duration: shown, ...(exact ? { exact } : {}) });
          }
          timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: [0], clip: 'ai' });
          t += duration;
          continue;
        }
      }
      // A real web page: its lines highlighted as they are said. In the clip half of a split point
      // (or a split video), full screen as a cutaway in a face-first video, the whole frame with no
      // presenter. Your face always opens a face-first video, so a hook point keeps its visual.
      if (src.kind === 'page' && !(opensWithFace(face, i, scene) && !splitHere)) {
        if (!src.asset || !fs.existsSync(src.asset.path)) throw conflict(`The captured page for scene ${i + 1} is missing`, 'Relink it in Edit room → Media, or capture the page again.'); // [slice3-relink]
        const meta = parseJson(src.asset.meta_json, null);
        if (!meta?.words) throw conflict(`The captured page for scene ${i + 1} has no words to highlight`, 'Capture it again in Studio → Layout & media → Real web page.');
        const spoken = audio.timing?.scriptWords?.[i] && !transcriptFits ? audio.timing.scriptWords[i] : audio.words?.[i] ?? null;
        const fullScreen = face ? !splitHere : !split;
        const geometry = pageFrameFor(settings, { full: fullScreen, splitF: splitHere ? splitF : frame });
        const spec = pageSpecFor(scene, pkg);
        const words = spoken ? relWords(spoken, t) : null;
        // Made once for these inputs: a re-render after a change elsewhere copies it (src/media/clip-cache.js).
        const clip = await cachedClip({
          inputs: { kind: 'page', v: PAGE_MOTION_VERSION, still: [src.asset.sha256 ?? null, src.asset.path], spec, words, duration: shown, frame: geometry, style: cardStyleObj.id },
          file: path.join(dir, `page_${i}.mp4`),
          make: () => renderPageClip({ dir, index: i, still: { file: src.asset.path, meta }, spec, sceneWords: words, duration: shown, frame: geometry, style: cardStyleObj }),
        });
        if (clip.missing.length) pageNotes.push({ sceneId: scene.id, missing: clip.missing });
        pagePops.push(...clip.sounds.filter((x) => x.kind === 'pop').map((x) => t + x.t));
        pageKeys.push(...clip.sounds.filter((x) => x.kind === 'key').map((x) => t + x.t));
        pageClicks.push(...clip.sounds.filter((x) => x.kind === 'click').map((x) => t + x.t));
        cardSounds.push({ sceneId: scene.id, times: face && !splitHere ? clip.sounds.map((x) => t + x.t) : [] });
        if (face && !splitHere) faceOverlays.push({ file: clip.file, video: true, x: 0, y: 0, start: t, end: t + duration, fadeIn: true, slide: true, cardOf: scene.id });
        else encodes.push({ ready: clip.file, index: i });
        log(`point ${i + 1}: real web page (${meta.finalUrl ? new URL(meta.finalUrl).hostname : 'captured'}), ${clip.marks.length} highlight(s)${fullScreen ? ', full screen' : ''}`);
        // The camera's facts (did the view leave the page, when did it first move) go to the critic.
        timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: [0], clip: 'page', pageFacts: clip.facts ?? null, ...(face && !splitHere ? { shot: 'cutaway' } : {}), ...(face ? { layout: perScene[i] } : {}) });
        t += duration;
        continue;
      }
      // A motion card: its parts on the words he says. Placed like a page clip (the clip half of a
      // split point, a full-screen cutaway, or the whole frame with no presenter).
      if (src.kind === 'motion' && !(opensWithFace(face, i, scene) && !splitHere)) {
        const spoken = audio.timing?.scriptWords?.[i] && !transcriptFits ? audio.timing.scriptWords[i] : audio.words?.[i] ?? null;
        const fullScreen = face ? !splitHere : !split;
        const geometry = pageFrameFor(settings, { full: fullScreen, splitF: splitHere ? splitF : frame });
        const { spec, sources } = motionSpecFor(scene, pkg);
        const words = spoken ? relWords(spoken, t) : null;
        const clip = await cachedClip({
          inputs: { kind: 'motion', v: MOTION_VERSION, spec, sources, words, duration: shown, frame: geometry, style: cardStyleObj.id,control:pkg.editSettings?.transforms?.find((c)=>c.sceneId===scene.id) },
          file: path.join(dir, `motion_${i}.mp4`),
          make: () => renderMotionClip({ dir, index: i, spec, sceneWords: words, duration: shown, frame: geometry, style: cardStyleObj, sources, control:pkg.editSettings?.transforms?.find((c)=>c.sceneId===scene.id) }),
        });
        if (clip.notes.length) motionNotes.push({ sceneId: scene.id, notes: clip.notes });
        pagePops.push(...clip.sounds.filter((x) => x.kind === 'pop').map((x) => t + x.t));
        pageBuzz.push(...clip.sounds.filter((x) => x.kind === 'buzz').map((x) => t + x.t));
        if (face && !splitHere) faceOverlays.push({ file: clip.file, video: true, x: 0, y: 0, start: t, end: t + duration, fadeIn: true, slide: true });
        else encodes.push({ ready: clip.file, index: i });
        log(`point ${i + 1}: motion card (${spec.type})${fullScreen ? ', full screen' : ''}`);
        timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: [0], clip: 'motion', motion: spec.type, ...(face && !splitHere ? { shot: 'cutaway' } : {}), ...(face ? { layout: perScene[i] } : {}) });
        t += duration;
        continue;
      }
      const visual = src.kind === 'recording' ? { type: 'media', assetId: src.asset.id, label: 'Real screen recording' } : scene.visual;
      const asset = src.kind === 'visual' || src.kind === 'page' || src.kind === 'motion' ? null : src.asset;
      const sourceLine = sourceLineFor(scene, pkg);
      // A cutaway (never the opening hook) shows the visual full screen; your voice goes on.
      const cutaway = face && !splitHere && scene.shot === 'cutaway' && !opensWithFace(face, i, scene);
      const sceneFrame = cutaway ? null : splitHere ? splitF : split || face ? frame : null;
      const full = sceneSvg({ visual, settings, sourceLine, asset, frame: sceneFrame });
      for (const o of full.overflow) slideIssues.push({ sceneId: scene.id, issue: o });
      fs.writeFileSync(path.join(dir, `scene_${i}.png`), await svgToPngAsync(full.svg));
      // Card reveals follow the words: recognised ones when the transcript is usable (English),
      // else the script's words timed from your pauses (recognised Hinglish is in another alphabet
      // and never matches a card's key word).
      const sceneScriptWords = audio.timing?.scriptWords?.[i] ?? null;
      const wordTimes = sceneScriptWords && !transcriptFits ? relWords(sceneScriptWords, t) : audio.words ? relWords(audio.words[i], t) : null;
      const times = revealTimes(visual, scene.narration, audio.speech[i], full.steps, wordTimes);
      const stepSvg = (k) => (k === times.length - 1 ? full.svg : sceneSvg({ visual, settings, sourceLine, asset, reveal: k + 1, frame: sceneFrame }).svg);
      let sceneBeatCount = 0;
      if (opensWithFace(face, i, scene) && !splitHere) {
        // The opening point: your face plus the hook line: set big behind your head when your
        // cut-out allows it (drawn once your head is placed), else in the white box.
        hookPlan = { sceneId: scene.id, end: duration };
      } else if (cutaway) {
        for (const [k, start] of times.entries()) {
          const file = path.join(dir, `cut_${i}_s${k}.png`);
          fs.writeFileSync(file, await svgToPngAsync(stepSvg(k)));
          const end = k + 1 < times.length ? times[k + 1] : duration;
          faceOverlays.push({ file, x: 0, y: 0, start: t + start, end: t + end, fadeIn: k === 0 });
        }
      } else if (face && !splitHere) {
        // A card only when the visual adds something the narration does not say (a prompt to
        // copy, code, a comparison, a screenshot): each reveal step floats over the upper part.
        const busy = [];
        if (CARD_VISUALS.has(visual.type)) {
          for (const [k, start] of times.entries()) {
            const card = floatingCardSvg(stepSvg(k), frame.card);
            const file = path.join(dir, `card_${i}_s${k}.png`);
            fs.writeFileSync(file, await svgToPngAsync(card.svg));
            const end = k + 1 < times.length ? times[k + 1] : duration;
            const { x, y, w, h } = frame.card; // where the card itself is, without its shadow
            faceOverlays.push({ file, x: x - card.pad, y: y - card.pad, covers: { x, y, w, h }, start: t + start, end: t + end, fadeIn: k === 0 });
          }
          busy.push([t + times[0], t + duration]);
        }
        // Otherwise the key words, numbers and steps pop up as they are said, above your head: the words the captions show.
        const point = pointAsShown(scene, shownWords[i]);
        const placed = placeBeats(beatsSaid(sceneBeats(point.scene, pkg), audio.timing?.cutLines ?? [], scene.id), { narration: point.scene.narration, start: t, end: t + duration, words: point.words, busy });
        beatPlans.push(...placed.map((p) => ({ ...p, scene: i })));
        sceneBeatCount = placed.length;
      } else {
        const steps = [];
        for (const [k, start] of times.entries()) {
          const file = path.join(dir, `scene_${i}_s${k}.png`);
          fs.writeFileSync(file, await svgToPngAsync(stepSvg(k)));
          steps.push({ file, start });
        }
        // A screen recording zooms in on each moment of action (a tap, a menu, typing).
        const cursor = screenSettings.followCursor ? screens.get(asset?.id)?.meta?.cursor ?? null : null;
        const zoomed = asset?.kind === 'screen_recording' && full.videoRect && recordingPlans[i] && settings.production.autoZoom !== false
          ? { ...recordingPlans[i], ...(await zoomForRecording(asset, recordingPlans[i], full.videoRect, { cursor })) } : recordingPlans[i];
        if (zoomed?.zoom?.length > 1 || zoomed?.zoom?.[0]?.z > 1) log(`point ${i + 1}: your screen recording zooms in on ${zoomed.zoom.filter((v) => v.z > 1).length} moment(s) of action`);
        encodes.push({ dir, index: i, steps, duration: shown, settings, asset, videoRect: full.videoRect, recording: zoomed, canvas: splitHere ? splitF.canvas : canvas, prefix: sceneSplit ? 'clip' : 'seg' });
      }
      timings.push({ sceneId: scene.id, role: scene.role, start: t, end: t + duration, speech: audio.speech[i], narration: scene.narration, reveals: times.map((x) => Math.round(x * 100) / 100), clip: src.kind, ...(cutaway ? { shot: 'cutaway' } : {}), ...(face ? { layout: perScene[i] } : {}), ...(sceneBeatCount ? { popups: sceneBeatCount } : {}) });
      t += duration;
    }
    let place = null; // his place in the frame (place.rule.js)
    // Clips fill the clip half of a split video, or the whole frame of a full-screen one.
    // Clips fill the clip half of a split video (or of a split point), or the whole frame of a full-screen one.
    const clipFrame = split ? frame : mixed ? splitF : { clipH: 1920, top: 0 };
    const clipTag = () => ({ ...aiTag(), x: sa.left, y: split || mixed ? clipFrame.top + 16 : sa.top + 24 });
    // How many encodes run side by side is decided by the memory free right now (13 Oct: three at once with 12 x264
    // threads each ran the 8 GB laptop out of memory), and x264 threads are shared between them. An encode that still
    // runs out of memory is tried again on its own (one gate for all of them).
    const slots = await encodeSlots({ max: SCENE_ENCODE_CONCURRENCY });
    const threads = x264Threads(slots);
    log(`encoding ${slots} at a time with ${threads} x264 threads each (memory free: ${await freeCommitMb()} MB)`);
    const safely = retryOnOutOfMemory((run) => run(), { log });
    // The slow, repeatable encodes are kept by their inputs (stage-cache.js): a render after a small change, or after
    // a crash, copies what did not change. Each stage is handed exactly what its key holds. A quick look keeps none.
    // `extra` is passed to fn but not included in the cache-key inputs — keeps non-serialisable
    // values like an AbortSignal out of the stage fingerprint while still reaching the encoder.
    const stage = (name, opts, fn, outName, extra = {}) => (preview && !isRange ? fn({ ...opts, ...extra }) : cachedStage({ name, dir, inputs: opts, out: path.join(dir, outName), log }, () => fn({ ...opts, ...extra }))); // [slice1-range] range preview uses stage cache
    // The cold open's clip: a stock clip from its start, your screen recording from the end of the part its point
    // shows (where the result is).
    const coldOpenPlan = coldOpenTimings ? recordingPlans[pkg.scenes.findIndex((s) => s.id === coldOpenTimings.sceneId)] : null;
    const coldOpenClip = (src, duration, clipF, signal) => stage('cold open clip', { dir, index: 'co', asset: src.asset, duration, frame: clipF, tag: null, fit: false, from: coldOpenFrom(src.kind, coldOpenPlan, duration, screens.get(src.asset?.id)?.meta?.activity) }, encodeStockClip, 'clip_co.mp4', { signal, log });
    const encodeOne = (e, sig) => safely(() => {
      if (e.ready) return Promise.resolve(e.ready);
      if (e.coldOpen) return coldOpenClip(e.src, e.duration, clipFrame, sig);
      if (e.gap) return encodeGapClip({ dir, index: e.index, duration: e.duration, frame: clipFrame, signal: sig });
      if (e.stock) return stage('stock clip', { dir, index: e.index, asset: e.asset, duration: e.duration, from:e.from??0,to:e.to,frame: clipFrame, tag: e.ai ? clipTag() : null, fit: Boolean(e.ai), exact: e.exact }, encodeStockClip, `clip_${e.index}.mp4`, { signal: sig, log });
      return stage('scene', e, encodeScene, `${e.prefix ?? 'seg'}_${e.index}.mp4`, { signal: sig });
    });
    // The presenter track reads only the presenter part of the script and the clip's path: a changed card or caption
    // keeps it.
    const presenter = (opts) => safely(() => stage('presenter', { ...opts, pkg: { presenter: opts.pkg.presenter }, asset: opts.asset && { path: opts.asset.path } }, encodePresenter, opts.out ?? 'presenter.mp4'));
    // The big single encodes (stacking the halves, laying the cards, the final mix) run alone: all the CPUs, never
    // x264's 1.5x oversubscription, and an out-of-memory failure is tried once more instead of the whole render.
    const alone = (fn) => safely(() => withX264Threads(x264Threads(1), fn));
    // Two encodes that would run together run one after the other when memory allows only one.
    const together = (a, b) => (slots > 1 ? Promise.all([a(), b()]) : a().then(async (x) => [x, await b()]));
    const popTimes = [...pagePops];
    let shape = null;
    let depthUsed = false;
    let autoPunch = [];
    // His look (Phase 3): review 104's light polish, measured on this clip, in the presenter's own encode. A
    // measurement that fails leaves the clip as recorded rather than guessing.
    const lookName = withPresenter ? lookOf(pkg) : 'original';
    const look = lookName !== 'original'
      ? await presenterLook({ dir, sourceFile: audio.presenterFile ?? presenterAsset.path, faceY: measuredFaceY ?? his?.head?.faceY ?? pkg.presenter.focusY ?? settings.presenter.focusY, total }).catch((err) => {
        log(`look: could not measure the clip, it stays as recorded (${String(err.message).slice(0, 160)})`, null, 'warn');
        return null;
      })
      : null;
    if (look) log(`look: light polish (face ${look.face?.toFixed(0) ?? '?'}${look.background ? `, wall ${look.background.toFixed(0)}` : ''} measured)`);
    // Polish + depth: his room softly out of focus behind him, with the polish on him inside that clip (made once per
    // clip, cached). Its matte also lets the opening title sit behind his head, as in the studio. Without it (no model
    // here, a clip too long, a failure) the video keeps the light polish alone, and the reason goes to QC.
    let depthSkipped = null;
    const depthRoom = look && lookName === 'depth'
      ? await depthClip({ dir, video: audio.presenterFile ?? presenterAsset.path, look: look.filter, log }).then((clip) => {
        if (!clip) depthSkipped = 'the cut-out model is not on this computer';
        return clip;
      }, (err) => {
        if (jobSignal()?.aborted) throw err; // a cancelled render stops here
        depthSkipped = String(err.message).slice(0, 160);
        log(`depth: skipped, the video keeps the light polish (${depthSkipped})`, null, 'warn');
        return null;
      })
      : null;
    if (depthRoom) {
      audio = { ...audio, presenterFile: depthRoom };
      matteSrc = studioMatteOf(depthRoom);
    }
    // The polish is already in a depth clip: the presenter encodes then take it as it is.
    const encodeLook = depthRoom ? null : look?.filter ?? null;
    // M7: build the flat word list for all layouts — moveSpoken feeds timings_json.moveWords
    // (stored on every render) and renderMoveOverlays (run only for face layout below).
    // wordsOf and pkg.scenes are available here regardless of layout type.
    const moveSpoken = buildMoveSpoken(pkg.scenes, numberedWordsOf);
    let moveQcWarning = null;
    // M6 render-time: if layout changed to non-face after moves were approved, warn.
    // The fingerprint already uses null for non-face (so the render re-runs), and this
    // warning is stored in timings_json.moveQcWarning so the Studio QC banner shows it.
    if (!face) {
      moveQcWarning = nonFaceMoveWarning(db, version.id);
    }
    if (face) {
      // Your clip full frame, as you filmed yourself (his-place.js), then the cards, pop-ups and hook line.
      const sourceFile = audio.presenterFile ?? presenterAsset.path;
      const sourceSize = await displaySize(sourceFile);
      // Already moved down in the studio: the frame only follows your face to where it now is.
      place = inStudio ?? his.at(sourceSize, { bars, ...(preview ? {} : { cutOut: matteSrc !== null }) });
      if (over) overPlan = planOver({ pkg, clip: presenterAsset, timings, overlays: faceOverlays, splitWindows, openedAt: isRange ? sceneRange.startsAt : 0, log });
      const overSpans = secondsOfRuns(overPlan.runs);
      // What he placed himself wins: no pop-up stands beside his files, his text cards or his effects.
      const cardSpans = insertDraw ? secondsOfRuns(overRuns(clipGeometry(presenterAsset), drawableInserts(pkg)).runs) : [];
      const pops = standingBeats(beatPlans, [...overSpans, ...cardSpans, ...(footage ? hisSpans({ db, contentId, pkg, asset: presenterAsset, tightened: audio.tightened }) : [])]);
      // Auto punch-in fills the still stretches of what is planned so far (the title's span is known before it is drawn).
      autoPunch = autoPunchIns({
        settings, mode, total, log,
        events: plannedEvents({ scenes: timings, cutTimes: audio.cutTimes ?? [], overlays: faceOverlays, pops, windows: [...splitWindows, ...overSpans], title: hookPlan ? { start: coldOpenEnd, end: Math.min(hookPlan.end, titleHere().most) } : null }),
        starts: sentenceStarts(timings, wordsOf),
        // A full-frame cutaway hides your face: a reframe under it would never be seen.
        covered: [...faceOverlays.filter((o) => o.x === 0 && o.y === 0 && !o.layer && !o.sequence).map((o) => [o.start, o.end]), ...overSpans],
        moving: faceMoving(splitWindows, faceOverlays),
      });
      const cutTimes = autoPunch.length ? [...(audio.cutTimes ?? []), ...autoPunch].sort((a, b) => a - b) : audio.cutTimes ?? [];
      const shot = { dir, settings, pkg, asset: presenterAsset, total, narrationWav: path.join(dir, 'narration.wav'), frame: { presH: 1920 }, sceneStarts: timings.map((x) => x.start), cutTimes, faceAt: place.faceAt, stand: { cropY: place.cropY, shift: place.shift, hairAt: place.hairAt, measured: place.measured }, faceY: place.faceY, look: encodeLook };
      // Your matte goes through exactly the same crop and zooms, so text can sit behind you.
      const [presenterFile, matteFinal] = await withX264Threads(threads, () => together(
        () => presenter({ ...shot, sourceFile }),
        () => (matteSrc ? presenter({ ...shot, sourceFile: matteSrc, alpha: true, out: 'presenter_matte.mp4' }).catch((err) => {
          log(`text behind you skipped (${String(err.message).slice(0, 160)})`, null, 'warn');
          return null;
        }) : Promise.resolve(null)),
      ));
      // Where your head is in the finished frame: pop-ups stay above it, the title tucks behind it.
      // 29 Oct 2026: faceTrack samples the whole clip so per-cue extents cover the full video;
      // with faceTrack off the 30 s cap is unchanged and no samples are used downstream.
      const silSeconds = settings.production.captions.faceTrack ? total : Math.min(30, total);
      shape = matteFinal ? await silhouette(matteFinal, { dir, seconds: silSeconds }).catch(() => null) : null;
      const headTopY = shape ? Math.round(shape.headTop * 1920) : place.hairAt;
      const neckY = shape ? Math.round(shape.neck * 1920) : headTopY + 560;
      const colors = settings.brand.colors;
      // Pictures are drawn off the main thread (resvg's own worker), one after another: the dashboard keeps answering.
      const writeFrames = async (name, frames) => {
        for (const [k, svg] of frames.entries()) fs.writeFileSync(path.join(dir, `${name}_${String(k).padStart(2, '0')}.png`), await svgToPngAsync(svg));
      };
      const beforeHook = faceOverlays.length;
      if (hookPlan) {
        // Big behind your head, its last line tucked a little under your hair; else the white box.
        // Only the bottom of the last line goes under your hair: the punch-in zoom lifts your head
        // by JUMP_ZOOM of its distance from the centre, and the words must stay readable then too.
        const zoomLift = settings.presenter.jumpZoom ? Math.round(JUMP_ZOOM * Math.max(0, 960 - headTopY)) : 0;
        const overlap = Math.max(10, 44 - zoomLift);
        const title = matteFinal && shape ? depthTitle(hookLine, { w: 1080, colors, maxHeight: headTopY + overlap - (sa.top + 10) }) : null;
        const y = title ? headTopY + overlap - title.h : null;
        // The title opens the video, then leaves your face alone (a few seconds, never the whole hook). After a cold
        // open it comes in as your face comes back (under the clip half it would never be seen); with under a second
        // of the hook left there is none, and the captions carry the hook.
        const titleStart = titleHere().start;
        const span = titleSpan({ start: titleStart, hookEnd: hookPlan.end, openedAt: sceneRange?.openedAt, most: titleHere().most });
        if (titleStart > 0 && hookPlan.end - titleStart < 1) {
          log('opening title skipped: the cold open fills the hook (the captions carry it)');
        } else if ((ownRecording || (title && y >= sa.top + 10)) && !span) {
          log('opening title left out: the full video no longer shows it where this section starts');
        } else if (title && y >= sa.top + 10) {
          const titleEnd = span.end;
          await writeFrames('hook_title', title.frames);
          fs.writeFileSync(path.join(dir, 'hook_title.png'), await svgToPngAsync(title.hold));
          const popEnd = Math.min(titleEnd, titleStart + title.frames.length / BEAT_FPS);
          faceOverlays.push({ sequence: { pattern: 'hook_title_%02d.png' }, x: 0, y, start: titleStart, end: popEnd, fadeIn: false, layer: 'behind' });
          faceOverlays.push({ file: path.join(dir, 'hook_title.png'), x: 0, y, start: popEnd, end: titleEnd, fadeIn: false, layer: 'behind' });
          depthUsed = true;
        } else {
          const hook = hookBoxSvg(hookLine, hookRoom(settings, headTopY)); // smaller letters before it lies on your hair
          const row = hookRow(settings, headTopY, hook.h);
          if (hook.overflow) slideIssues.push({ sceneId: hookPlan.sceneId, issue: 'hook line longer than two lines' });
          const file = path.join(dir, 'hook.png');
          fs.writeFileSync(file, await svgToPngAsync(hook.svg));
          faceOverlays.push({ file, x: (1080 - hook.w) / 2, y: row, bottom: row + hook.h, covers: { x: (1080 - hook.w) / 2, y: row, w: hook.w, h: hook.h }, start: titleStart, end: ownRecording ? span.end : hookPlan.end, fadeIn: false });
        }
      }
      const hookOverlays = faceOverlays.slice(beforeHook);
      // The pop-ups: in the space between the top of the frame and your head.
      const zone = insertCardBox({ safeTop: sa.top, headTopY, least: his.above.zone || undefined });
      for (const [n, { beat, stack, start, end }] of pops.entries()) {
        const { frames, hold } = beatFrames(beat, { w: zone.w, h: zone.h, colors, stack });
        await writeFrames(`beat_${n}`, frames);
        fs.writeFileSync(path.join(dir, `beat_${n}.png`), await svgToPngAsync(hold));
        const popEnd = Math.min(end, start + frames.length / BEAT_FPS);
        const bottom = zone.y + beatBottom(beat, { w: zone.w, h: zone.h, colors, stack }); // a zoom keeps his hair clear of it
        const covers = { x: zone.x, y: zone.y, w: zone.w, h: bottom - zone.y };
        faceOverlays.push({ sequence: { pattern: `beat_${n}_%02d.png` }, x: zone.x, y: zone.y, bottom, covers, start, end: popEnd, fadeIn: false });
        if (end > popEnd) faceOverlays.push({ file: path.join(dir, `beat_${n}.png`), x: zone.x, y: zone.y, bottom, covers, start: popEnd, end, fadeIn: false });
        popTimes.push(start);
      }
      // moves hook — resolveWordAnchors uses moveSpoken (built above, before this block)
      // to map anchor.wordIdx back to a real video time.
      const _moveResult = await renderMoveOverlays(db, version.id, dir, shape, moveSpoken, cardStyleObj);
      const moveOvs = _moveResult.overlays;
      moveQcWarning = _moveResult.moveQcWarning;
      for (const o of moveOvs) faceOverlays.push(o);
      // Editor cards (B1): last in the list, so each lies on top of the hook box, the pop-ups and the moves of its zone.
      if (insertDraw) {
        // The split windows (the cold open, each split point) show a whole-frame picture over the full-frame one: no card there.
        const cards = await insertCards({ pkg, clip: presenterAsset, box: insertCardBox({ safeTop: sa.top, headTopY }), dir, settings, solid: solidTestCard(), splitWindows, log });
        for (const o of cards.overlays) faceOverlays.push(o);
        drawnCards.push(...cards.drawn);
        log(`editor cards: ${cards.overlays.length} drawn`);
      }
      // His files over his words: whole pictures, so nothing of his own frame shows beside them, and one thing is on screen at a time.
      if (overPlan.runs.length) {
        const runs = overPlan.runs.map((r) => ({ ...r, insert: { ...r.insert, file: { ...r.insert.file, place: standsAs(r.insert.file.place, place.measured) } } }));
        // Under his file he is the same whole picture, moved down until his head has room there (over.shape.js seamFor): without the punch-in, which would need more.
        const lower = runs.some((r) => r.insert.file.place === 'above') ? await presenter({ ...shot, settings: { ...settings, presenter: { ...settings.presenter, jumpZoom: false } }, sourceFile, out: 'presenter_above.mp4' }) : null;
        const talk = { above: lower, print: presenterFile, half: halfOf(settings, place), zone, around: sceneRange?.around ?? { startsAt: 0, total: Math.round(total * 30), runs } };
        const laid = await drawOverWords({ runs, rows: overRows(db, pkg), screens, dir, talk, tag: labelTag, stage, alone });
        faceOverlays.push(...laid.overlays);
        usedAssets.push(...laid.files.filter((f) => !usedAssets.some((u) => u.assetId === f.id)).map(assetUse));
        [overDrawn, overSeams] = [laid.drawn, laid.seams];
        log(`his files over his words: ${overDrawn.map((d) => `${d.place} at ${d.at}s for ${d.seconds}s`).join(', ')}`);
      }
      // Split points: you on top and the demo below, played over your full-frame clip for their time.
      let splitFile = null;
      if (mixed) {
        const [strip, clips] = await withX264Threads(threads, () => together(
          () => presenter({ ...shot, sourceFile, frame: splitF, faceAt: splitF.faceAt, stand: null, out: 'presenter_split.mp4' }),
          () => mapLimit(encodes, Math.max(1, Math.min(2, slots - 1)), encodeOne),
        ));
        splitFile = await alone(() => stage('split stack', { dir, presenterFile: strip, clipFiles: clips, settings, frame: splitF, total, out: 'split.mp4' }, stackSplit, 'split.mp4'));
      } else if (coldOpenTimings) {
        // A face-first video without split points: a short split picture for the cold open alone (its window was
        // planned with the cold open's length).
        const [coClip, coStrip] = await withX264Threads(threads, () => together(
          () => coldOpenClip(coldOpenSrc, coldOpenEnd, splitF, jobSignal()),
          () => presenter({ ...shot, sourceFile, frame: splitF, faceAt: splitF.faceAt, stand: null, total: coldOpenEnd, out: 'presenter_split_co.mp4' }),
        ));
        splitFile = await alone(() => stage('cold open split', { dir, presenterFile: coStrip, clipFiles: [coClip], settings, frame: splitF, total: coldOpenEnd, out: 'cold_split.mp4' }, stackSplit, 'cold_split.mp4'));
      }
      // A split point slides in: your frame moves up by this much as its clip half rises.
      const lift = (mixed || coldOpenTimings) ? splitLift({ ...sourceSize, faceY: place.faceY, presH: splitF.presH, stand: place, windowAt: splitF.faceAt, order: splitF.order }) : 0;
      const keep = preview && !isRange ? null : stage; // drawn effects are kept as the other stages are
      if (footage) {
        // Effects on your picture are drawn now, to lie under every card; the whips need the joined video, after it.
        const soundsOf = (shown) => (sfxOn ? quietUnder([...entrancesOf(shown, splitWindows), ...shown.filter((o) => o.moveId).map((o) => o.start), ...(coldOpenTimings || hookPlan ? [0] : [])], overSpans) : []);
        // without his cut-out in this render, his face is measured for the effects alone (captions stay as they are)
        const him = shape ?? await alone(() => measureHim(presenterFile, effectsOf(pkg), { dir, seconds: total, log, behind: settings.production.footageHim, ...footageSeams.matte }));
        fx = await planRenderFootage({ db, contentId, pkg, log, asset: presenterAsset, tightened: audio.tightened, isRange, video: { total, presenter: presenterFile, overlays: faceOverlays, windows: splitWindows, takeCuts: audio.cutTimes ?? [], punch: settings.presenter.jumpZoom ? { sceneStarts: shot.sceneStarts, cutTimes, total } : null, busy: busyOf(faceOverlays, hookOverlays), soundsOf, shape: him, faceAt: place.faceAt, measured: place.measured, cutOut: settings.production.footageHim } });
        // for an effect behind him: the empty wall goes through the same crop, look and punch-in as his own picture
        const encode = (file, out, more) => presenter({ ...shot, ...WALL_SHOT, sourceFile: file, out, ...more });
        const cutHim = himFor({ db, contentId, effects: effectsOf(pkg), presenter: presenterFile, encode, zooms: fx.zooms, stand: place, ownRoom: !studioUsed && !depthRoom, log, ...footageSeams.him });
        fx = await alone(() => drawFootage(fx, 'under', { presenter: presenterFile, him: cutHim }, { dir, log, draw: footageSeams.draw, stage: keep }));
      }
      // with the effects under the cards; without them if the picture cannot be put together with them
      composePicture = (effects) => composeOrWithout(effects, (state) => {
        seenOverlays = shownOverlays(faceOverlays, state);
        const laidOverlays = state?.changes.length ? hardEdges(seenOverlays, state.changes) : seenOverlays; // no slide beside a whip
        return alone(() => stage('compose', { dir, presenterFile, overlays: laidOverlays, total, matteFile: depthUsed ? matteFinal : null, splitFile, splitWindows, splitPresH: splitF?.presH, splitLift: lift, splitOrder: splitF?.order ?? 'faceTop', ...(state?.under.length ? { footage: state.under } : {}) }, composeFace, 'video.mp4'));
      }, log);
      fx = await composePicture(fx);
      if (fx) fx = await drawOver(fx, (state) => alone(() => drawFootage(state, 'over', { joined: path.join(dir, 'video.mp4') }, { dir, log, draw: footageSeams.draw, stage: keep })), composePicture);
      if (lifted) log(`something above your head needs more room than you left: you were placed ${lifted}px lower in the studio`);
      else if (place.shift) log(`something above your head needs more room than you left: your picture is ${place.shift}px lower, and your wall goes on above it`);
      else log('your picture stands as you filmed it');
      log(`face-first video encoded: ${mode} clip full frame, ${pops.length} pop-up(s)${depthUsed ? ', opening title behind your head' : ''}${mixed ? `, ${splitWindows.length} split point(s)` : ''}${coldOpenTimings ? `, cold open ${coldOpenTimings.end.toFixed(1)}s` : ''} (${total.toFixed(1)}s of video in ${Math.round((Date.now() - tScenes) / 1000)}s)`);
    } else if (split) {
      // The presenter strip encodes alongside the clip half; two clip encodes at a time keep
      // memory in check on an 8 GB laptop.
      // Auto punch-in: your half reframes inside the long still stretches too.
      autoPunch = autoPunchIns({ settings, mode, total, log, events: plannedEvents({ scenes: timings, cutTimes: audio.cutTimes ?? [] }), starts: sentenceStarts(timings, wordsOf), moving: movingWindowsOf({ scenes: timings }) });
      const video = audio.presenterFile ?? presenterAsset.path;
      const head = frame.byHead && headInSplit(db, sceneRange?.whole ?? sourcePackage, bars);
      const [presenterFile, clips] = await withX264Threads(threads, () => together(
        async () => presenter({ dir, settings, pkg, asset: presenterAsset, sourceFile: video, ...(head ? { faceY: framedBy(settings, pkg, ownFace(head, await displaySize(video))) } : {}), total, narrationWav: path.join(dir, 'narration.wav'), frame, faceAt: frame.faceAt, sceneStarts: timings.map((x) => x.start), ...(autoPunch.length ? { cutTimes: autoPunch } : {}), look: encodeLook }),
        () => mapLimit(encodes, Math.max(1, Math.min(2, slots - 1)), encodeOne),
      ));
      await alone(() => stage('split stack', { dir, presenterFile, clipFiles: clips, settings, frame, total }, stackSplit, 'video.mp4'));
      log(`split screen encoded: ${mode} presenter + ${clips.length} clip segments (${total.toFixed(1)}s of video in ${Math.round((Date.now() - tScenes) / 1000)}s)`);
    } else {
      // zoompan is single-threaded, so encoding a few scenes at once uses the other cores.
      const segments = await withX264Threads(threads, () => mapLimit(encodes, slots, encodeOne));
      fs.writeFileSync(path.join(dir, 'segments.txt'), segments.map((s) => `file '${path.basename(s)}'`).join('\n'), 'utf8');
      await ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'segments.txt', '-c', 'copy', 'video.mp4'], { cwd: dir });
      log(`${segments.length} scenes encoded (${total.toFixed(1)}s of video in ${Math.round((Date.now() - tScenes) / 1000)}s)`);
    }

    // A split or full-screen video has no place for an effect: each one says why.
    if (footage && !face) fx = await planRenderFootage({ db, contentId, pkg, log, asset: presenterAsset, tightened: audio.tightened, isRange, video: { total, split } });

    // Captions: one line on the seam for split screens; real word times for your recordings.
    // Face-first with your face measured: captions may sit lower than Setup's bottom safe area (face-caption-zone.js),
    // on a copy of the settings. Every other layout keeps Setup's value; a face that could not be measured does too, unless he stands so low that they would lie on his mouth.
    // Your face in the finished picture: as your takes were measured (the punch-in brings your chin a little lower), else from your cut-out.
    const seen = place?.measured ? { faceTop: place.hairAt, faceBottom: chinAt(place, settings.presenter.jumpZoom ? JUMP_ZOOM : 0) }
      : shape ? { faceTop: Math.round(shape.headTop * 1920), faceBottom: Math.round(shape.neck * 1920) } : null;
    const capZone = faceCaptionZone(settings, { face, faceMeasured: Boolean(seen ?? place), chin: seen?.faceBottom ?? (place && guessedChin(place)) });
    const zoneSettings = capZone.settings;
    const capSettings = split ? { ...zoneSettings, production: { ...zoneSettings.production, captions: { ...zoneSettings.production.captions, maxLines: frame.captionMaxLines } } } : zoneSettings;
    const c = capSettings.production.captions;
    let captionClearance = face ? { status: seen ? 'measured' : 'unknown', captionSafeBottom: capZone.safeBottom, ...(capZone.capped ? { setupSafeBottom: settings.production.safeArea.bottom } : {}), ...seen } : null;
    if (captionClearance?.status === 'unknown') log(`captions: face clearance could not be measured; captions leave ${capZone.safeBottom} px free under them; check every face-frame caption in the exact render`, null, 'warn');
    // Face-first: captions sit low over your chest, like a full-screen video.
    const capFrame = face ? layoutFrame(zoneSettings) : frame;
    // Your recordings: captions show what you actually said (spelled like the script where it
    // matches); otherwise the script, timed by measured word times or estimated.
    // That needs a transcript in the script's own alphabet: on-device Whisper writes Hindi in
    // Devanagari (or translates it), so Hinglish/Hindi videos keep your script's words, timed by
    // your "next point" markers.
    if (audio.timing?.sentenceTiming === 'heard') log('captions: the words of your script, each timed by what you were heard saying (joined line by line)');
    else if (wantSpoken && !transcriptFits) log(`captions: your script text (${pkg.language === 'en' ? 'transcript not in Latin letters' : `${pkg.language} speech is not transcribed in Roman letters`})`);
    // Split points of a face-first video: one line on the seam, like a split video.
    const [full, seam] = [{ limits: captionLimits(capSettings, capFrame) }, mixed ? { limits: captionLimits(settings, splitF, splitF.captionMaxLines), marginV: 1920 - splitF.captionBottom } : null];
    let cues = videoCaptions({ timings, shown: shownWords, onScreen, lookOf: (i) => (mixed && perScene[i] === 'split' ? seam : full), layouts: mixed ? perScene : [] });
    const overrideIssues = captionsUnplaced(pkg, audio.timing) ? [{ text: 'Your own caption words', reason: 'the captions you changed could not be placed on this video, so it shows the words of the script. A caption you hid shows again', severity: 'warn', kind: 'script_words' }] : [];
    const projected = projectedCaptionPackage(pkg, presenterAsset, total, { log, preview: preview || isRange }); // hand-made captions on the clip rendered; a caption it cannot place stops an export
    overrideIssues.push(...projected.issues);
    cues = editedCaptionCues(cues,projected.pkg,total,overrideIssues).map((cue) => {
      const index = pointAt(timings, cue);
      const last = timings.findIndex((sc) => cue.end > sc.start && cue.end <= sc.end + 0.001);
      if(pkg.editSettings?.captions?.cues && mixed && index !== last)throw invalid('A custom caption crosses a layout change. Split it at the scene boundary.');
      if(mixed && perScene[index] === 'split')return {...cue,marginV:1920-splitF.captionBottom};
      if (!seen || (mixed && perScene[index] === 'split')) return cue;
      // 29 Oct 2026: faceTrack – per-cue extent replaces the global 30 s median so captions
      // clear the face even when the creator moves or tilts their head mid-clip. Full-frame only;
      // split seams are already handled above. Falls back to global shape when samples are absent.
      const cueExtent = settings.production.captions.faceTrack && shape?.samples
        ? faceExtentForCue(shape.samples, cue.start, cue.end, 1920)
        : null;
      return { ...cue,
        faceTop: cueExtent?.faceTop ?? seen.faceTop,
        faceBottom: cueExtent?.faceBottom ?? seen.faceBottom,
        upperBandOccupied: captionUpperBandOccupied(cue, [...faceOverlays, ...stampSpans(fx)]),
      };
    });
    // While his file stands above him he is in the lower part: the captions go between the two.
    cues = seamCues(cues, overSeams, seamOf(settings));
    footageSeams.onCues?.(cues);
    // Speaking freely is fine — but numbers from a source must be said as the source says them.
    const missingFacts = spoken ? missingSpokenFacts(pkg, spoken) : [];
    const ctaUnheard = spoken ? unheardCta(pkg, spoken) : null;
    // moves hook: kinetic captions
    const capKt = settings.production.captions.keyTerms ? captionKeyTerms(pkg) : null;
    // Capture the full build result so the QC overlap check below can read the actual
    // per-cue placements (including any promoted headerHeight) without re-calling captionPlacement.
    // A moving look is decided once from all the video's words, as on the player (capfx/preview.js): a section preview burns only some of them.
    const plainOverHindi = fxLook(c.highlightStyle) && hasHindiLetters(captionTexts(sceneRange?.whole ?? sourcePackage));
    const burnSettings = plainOverHindi ? { ...capSettings, production: { ...capSettings.production, captions: { ...c, highlightStyle: 'colour' } } } : capSettings;
    const assResult = c.style === 'kinetic' ? buildKineticAss(cues, { settings: capSettings, frame: capFrame, keyTerms: capKt, accent: resolveKineticAccent(c.kinetic?.accent ?? 'cardStyle', capSettings, pkg) }) : buildAss(cues, { settings: burnSettings, frame: capFrame, keyTerms: capKt, byHand: Boolean(pkg.editSettings?.captions?.cues), important: c.highlightStyle === 'pop' ? importantOf(pkg) : undefined });
    const { ass, issues: assIssues, headerHeight: captionHeaderHeight, fallbacks: captionFallbacks } = assResult;
    const captionIssues = [...overrideIssues, ...assIssues];
    if (captionFallbacks.length) {
      const modes = [...new Set(captionFallbacks.map(f => f.mode))];
      captionClearance = { ...(captionClearance ?? { status: 'unknown' }), fallbacks: modes, headerHeight: captionHeaderHeight };
      log(`captions: ${modes.join(', ')} fallback${captionHeaderHeight ? ` (${captionHeaderHeight}px reserved header; whole picture preserved)` : ''}; review this placement on the exact render`, null, 'warn');
    }
    // 29 Oct 2026: faceTrack QC – read the rendered placement boxes from assResult.placements so
    // the headerHeight that was actually used is exactly what the QC checks. Re-calling
    // captionPlacement without the promoted headerHeight could check a different band and give
    // a false fail (header clear of face) or a false pass (header crossing the face band).
    if (settings.production.captions.faceTrack && shape?.samples) {
      const overlapping = (assResult.placements ?? []).filter((p) => {
        if (!Number.isFinite(p.faceTop) || !Number.isFinite(p.faceBottom)) return false;
        const captionTop = p.bottom - p.height;
        return captionTop < p.faceBottom && p.bottom > p.faceTop;
      });
      if (overlapping.length) {
        captionClearance = { ...(captionClearance ?? { status: 'measured' }), overlapping, overFace: overFaceTimes(overlapping, cues) };
        log(`captions: ${overlapping.length} cue(s) overlap the face band after per-cue placement; QC will require review`, null, 'warn');
      }
    }
    // Face-first guard: every caption ends above its zone's line and clear of your face, or the log says which do not.
    if (face && seen) {
      const stray = captionZoneReport(assResult.placements ?? [], { safeBottom: capZone.safeBottom, headerIndexes: captionFallbacks.filter((f) => f.mode === 'header').map((f) => f.index) });
      if (stray) {
        const overFace = overFaceTimes(stray.violations.filter((v) => v.kind === 'over-face'), cues);
        captionClearance = { ...captionClearance, zoneViolations: stray.violations, ...(overFace.length ? { overFace } : {}) };
        log(stray.warning, null, 'warn');
      }
    }
    fs.writeFileSync(path.join(dir, 'captions.ass'), ass, 'utf8');
    // SRT/VTT: sentence-level cues on the same clock as the burned-in captions.
    const exportCues = pkg.editSettings?.captions?.cues ? cues : sentenceCaptions({ timings, shown: shownWords, onScreen });
    fs.writeFileSync(path.join(dir, 'captions.srt'), toSrt(exportCues), 'utf8');
    fs.writeFileSync(path.join(dir, 'captions.vtt'), toVtt(exportCues), 'utf8');

    const musicAsset = settings.production.music.enabled ? assetRow(db, settings.production.music.assetId) : null;
    if (musicAsset) usedAssets.push({ kind: 'music', name: musicAsset.original_name, origin: musicAsset.origin, license: musicAsset.license, usage_rights: musicAsset.usage_rights, assetId: musicAsset.id, platforms: parseJson(musicAsset.platforms_allowed_json, []) });
    const tMux = Date.now();
    // Sound design: a whoosh as each new picture comes in (never at the very start): face-first, each card,
    // cutaway or split point; a split or full-screen video, each point's cut to its new clip (18 Oct: the
    // effects were face-first only). A soft pop with each word that pops up; the page re-creation's ticks.
    const entrances = face
      ? entrancesOf(seenOverlays, splitWindows)
      : timings.slice(1).map((x) => x.start).filter((a) => a > 0.3);
    const unhidden = (times) => quietUnder(times, secondsOfRuns(overPlan.runs)); // what one of his files hides makes no sound
    const sfxTimes = sfxOn ? [...new Set(unhidden(entrances).map((s) => Math.round(s * 1000) / 1000))].sort((a, b) => a - b) : [];
    // moves hook
    if (sfxOn) for (const t of unhidden(faceOverlays.filter((o) => o.moveId).map((o) => Math.round(o.start * 1000) / 1000))) sfxTimes.push(t);
    // A soft hit at t = 0 as the opening lands: the cold open's clip, or the hook title over your face.
    const hitTimes = sfxOn && (coldOpenTimings || hookPlan) ? [0] : [];
    const lastPass = (effects) => {
      const fxSounds = effects && sfxOn ? footageSoundTimes(effects) : { whooshes: [], softHits: [] };
      const heard = (times) => (sfxOn ? unhidden(withoutCardSounds(times, cardSounds, effects?.cards)) : []);
      const args = { dir, settings, total, musicAsset, frame: capFrame, sfxTimes: [...sfxTimes, ...fxSounds.whooshes], popTimes: heard(popTimes), keyTimes: heard(pageKeys), clickTimes: heard(pageClicks), buzzTimes: sfxOn ? unhidden(pageBuzz) : [], hitTimes, softHits: fxSounds.softHits, stems: shotStems, log, preview, captionHeaderHeight, over: effects?.over ?? [] };
      footageSeams.onMux?.(args);
      return alone(() => finalMux(args));
    };
    // a part over a cut that the pass cannot take is left out, and the pass runs again
    const muxed = await muxOrWithout(fx, lastPass, composePicture, log);
    fx = muxed.state;
    const finalPath = muxed.result;
    // The voice alone, kept for the critic (src/critic): the finished sound has whooshes and pops in it.
    if (!preview) {
      await ffmpeg(['-y', '-v', 'error', '-i', 'narration.wav', '-ac', '1', '-ar', '16000', '-c:a', 'flac', VOICE_FILE], { cwd: dir })
        .catch((err) => log(`the voice copy for the critic was not kept (${String(err.message).slice(0, 120)})`, null, 'warn'));
    }
    log(`captions, progress bar and loudness pass: ${Math.round((Date.now() - tMux) / 1000)}s`);
    // Every cut checked frame by frame once, on the finished video (QC reads the result).
    const cutTimesFinal = (audio.cutTimes ?? []).slice(0, 200).map((t) => Math.round(t * 1000) / 1000);
    const stray = cutTimesFinal.length && !preview ? await strayFramesIn(finalPath, cutTimesFinal).catch((err) => {
      log(`cuts not checked frame by frame (${String(err.message).slice(0, 160)})`, null, 'warn');
      return null;
    }) : preview ? null : [];
    if (stray?.length) log(`a stray frame at a cut: ${stray.map((s) => `${s.t}s (${s.kind})`).join(', ')}`, null, 'warn');

    // A preview has no cover.
    const coverPath = preview ? null : path.join(dir, 'cover.png');
    if (!preview) {
      const still = withPresenter ? await presenterStill({ dir, pkg, asset: presenterAsset, sourceFile: audio.presenterFile ?? null, look: encodeLook }) : null;
      const cover = face ? coverFaceSvg(pkg, settings, still, pkg.cover.text, place) : split ? coverSplitSvg(pkg, settings, still) : coverSvg(pkg, settings);
      for (const o of cover.overflow ?? []) slideIssues.push({ sceneId: 'cover', issue: o });
      fs.writeFileSync(coverPath, await svgToPngAsync(cover.svg));
    }

    dropIntermediates(dir);

    const probeJson = await probe(finalPath);
    const videoSha = await sha256File(finalPath);
    usedAssets.push(...ownPagesShown(db, fx, pkg, usedAssets).map(assetUse));
    const assets = [
      ...FONT_ASSETS.map((f) => ({ kind: 'font', name: f.name, origin: 'bundled', license: f.license, usage_rights: 'ofl', attribution: f.attribution })),
      { kind: 'tts_voice', name: audio.voiceLabel, origin: audio.provider, license: VOICE_LICENSES[audio.provider] ?? 'Provider terms apply', usage_rights: OWN_VOICE.has(audio.provider) ? 'owned' : 'licensed' },
      ...usedAssets,
    ];
    const timingMethod = audio.mode !== 'upload' ? 'measured_per_scene_audio' : { whisper_aligned: 'measured_word_timestamps', markers: 'scene_markers' }[audio.timing?.method] ?? 'estimated_from_word_count';
    const fxNotes = fx ? timedNotes(footageNotes(fx, pkg, log), { db, contentId, pkg, asset: presenterAsset, tightened: audio.tightened }) : [];
    const burned = captionTimes(cues, onScreen, { byHand: Boolean(pkg.editSettings?.captions?.cues) });
    db.run(
      `UPDATE renders SET fingerprint = ?, status = ?, video_path = ?, video_sha256 = ?, cover_path = ?, srt_path = ?, vtt_path = ?, ass_path = ?, duration_s = ?, probe_json = ?, timings_json = ?, tts_provider = ?, assets_json = ?, cost_usd = ?, finished_at = ? WHERE id = ?`,
      footageFingerprint(storedFingerprint(captionClearance?.status === 'measured' ? fingerprints.measured : fingerprint, stemFailed), fx?.failed), // measured: filed under the fingerprint that includes the capped caption zone
      isRange ? 'range_preview' : preview ? 'preview' : 'succeeded', finalPath, videoSha, coverPath, path.join(dir, 'captions.srt'), path.join(dir, 'captions.vtt'), path.join(dir, 'captions.ass'), total, JSON.stringify(probeJson), // [slice1-range]
      JSON.stringify({
        // V-P1: the lane the QC quality numbers judge this render by (src/qc/media-metrics.js).
        scenes: timings, lane: laneForRender({ tts_provider: audio.provider }, pkg), captionCues: cues.length, ...(insertDraw ? { insertCards: drawnCards } : {}), ...(over ? { overWords: { key: over, drawn: overDrawn } } : {}), ...(lowWall ? { lowWall } : {}), captionClearance, slideIssues, captionIssues, ...(burned ? { captionTimes: burned } : {}), recordingNotes, timingMethod, sentenceTiming: audio.timing?.sentenceTiming ?? null,
        timingCoverage: audio.timing?.coverage ?? null, timingNote: audio.timing?.note ?? null, unheardScenes: audio.timing?.unheardScenes ?? [],
        // Sentence timing from pauses: the points whose part of the recording holds no speech at all.
        unspokenScenes: audio.timing?.sentenceTiming === 'pauses' ? audio.timing.scriptWords.map((w, i) => (w ? -1 : i)).filter((i) => i >= 0) : [],
        captionSource: spoken ? 'spoken' : 'script', ...(split || mixed ? { splitOrder: (split ? frame : splitF).order } : {}), pageNotes, ...(motionNotes.length ? { motionNotes } : {}), ...(pageKeys.length || pageClicks.length ? { pageSounds: { keys: sfxOn ? pageKeys.length : 0, clicks: sfxOn ? pageClicks.length : 0 } } : {}), tightened: audio.tightened ?? null, cleanup: audio.cleanup ?? null, recording: recording && bars ? { ...recording, bars: { w: bars.w, h: bars.h, iw: bars.iw, ih: bars.ih } } : recording, missingFacts, ...(ctaUnheard ? { ctaUnheard } : {}), cutTimes: cutTimesFinal, cutFrames: stray === null ? null : { checked: cutTimesFinal.length, stray: stray.slice(0, 20) }, sfx: sfxTimes.length,
        transcript: audio.timing?.heardText ?? null,
        // His look as measured on this clip: the cover candidates (Studio → Cover) take the same curve.
        ...(look ? { look: { version: LOOK_VERSION, face: look.face, background: look.background, ...(depthRoom ? { depth: DEPTH_VERSION } : depthSkipped ? { depthSkipped } : {}) } } : {}),
        // How the saved transcript's word times were made (asr/manual/estimated/mixed/unspecified).
        transcriptProvenance: audio.timing?.transcriptProvenance ?? null,
        layout: mixed ? 'mixed' : face ? 'face' : split ? 'split' : 'full', popups: popTimes.length, depthTitle: depthUsed, ...(ownRecording && hookPlan ? { hookTitle: { start: coldOpenEnd, end: Math.min(hookPlan.end, titleHere().most) } } : {}),
        ...(coldOpenTimings ? { coldOpen: coldOpenTimings } : {}),
        // Every change of picture this edit made (the critic's still-stretch check reads it), and the auto punch-ins.
        // moves hook — store exact word list so the director can read post-edit times on the next run.
        ...(moveSpoken?.words?.length ? { moveWords: moveSpoken.words.map(({ idx, text, start, end }) => ({ idx, text, start, end })) } : {}),
        ...(moveQcWarning ? { moveQcWarning } : {}),
        visualEvents: [...new Set([...plannedEvents({ scenes: timings, cutTimes: audio.cutTimes ?? [], overlays: faceOverlays, windows: splitWindows }), ...autoPunch, ...faceOverlays.filter((o) => o.moveId).map((o) => Math.round(o.start * 1000) / 1000)])].sort((a, b) => a - b),
        movingWindows: face ? faceMoving(splitWindows, faceOverlays) : movingWindowsOf({ scenes: timings }),
        ...(autoPunch.length ? { autoPunchIns: autoPunch } : {}),
        // Each screen recording's scan: what was blurred, steadied and sped through (QC's privacy.screen_scan).
        ...(screens.size ? { screen: screenTimings(screens, idleSaved) } : {}),
        // Which retention features this video had (Bundle 2), so its numbers are read against them honestly.
        retention: { captionWords: settings.production.captions.maxWordsPerChunk, popScale: Boolean(settings.production.captions.popScale), coldOpen: Boolean(coldOpenTimings), openingHit: hitTimes.length > 0, autoPunchIns: autoPunch.length },
        presenter: withPresenter ? { mode, assetId: presenterAsset.id, ...(place ? { pushedDownPx: place.shift, faceAt: Math.round(place.faceAt * 1000) / 1000 } : {}), ...(measuredFaceY !== null ? { faceY: Math.round(measuredFaceY * 1000) / 1000, faceYInTake: Math.round(faceYInTake * 1000) / 1000 } : {}), ...(shape ? { headTopY: Math.round(shape.headTop * 1920) } : place?.measured ? { headTopY: place.hairAt } : {}), ...(mode === 'camera' ? { background: studioUsed ? 'studio' : 'original' } : {}) } : null,
        // Camera renders always record whether AI Edit ran: { ran: false, reason, step, at } when
        // renderAsRecorded queued this job (aiEditSkip in payload), { ran: true } otherwise.
        // Non-camera videos (face, split, mixed, none) have no AI Edit path: nothing recorded.
        ...(mode === 'camera' ? { aiEdit: aiEditSkip ? { ran: false, ...aiEditSkip } : { ran: true } } : {}),
        ...(fxNotes.length ? { footageNotes: fxNotes } : {}),
        renderSeconds: Math.round((Date.now() - started) / 1000),
      }),
      audio.provider, JSON.stringify(assets), audio.costUsd, nowIso(), renderId
    );
    if (!preview) {
      const fresh = getItem(db, contentId);
      if (fresh.state !== 'rendered') transition(db, contentId, 'rendered', { reason: `Rendered v${version.version_no}` });
      carryOverCover(db, contentId, renderId).catch((err) => log(`cover carry-over skipped: ${String(err.message).slice(0, 160)}`, null, 'warn'));
    }
    log(`${preview ? 'preview' : 'rendered'} ${path.basename(finalPath)} in ${Math.round((Date.now() - started) / 1000)}s`);
    return { renderId, reused: false, durationSeconds: total };
  } catch (err) {
    db.run('UPDATE renders SET status = ?, error = ?, finished_at = ? WHERE id = ?', isRange ? 'range_preview_failed' : preview ? 'preview_failed' : 'failed', String(err.message).slice(0, 1000), nowIso(), renderId); // [slice1-range]
    // A failed render's working files are of no use (hundreds of MB on a full disk); its small text files stay.
    try {
      dropIntermediates(dir, { keepText: true });
    } catch {
      // clearing is best effort: it never hides why the render failed
    }
    // A preview that failed leaves the video as it was; so does a new render of a video in review, which still has its finished one.
    const fresh = getItem(db, contentId);
    if (!preview && ['scripted', 'rendered'].includes(fresh.state)) transition(db, contentId, 'failed', { reason: `Render failed: ${String(err.message).slice(0, 160)}` });
    throw err;
  }
}
