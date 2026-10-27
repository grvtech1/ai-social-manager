// Prompts for AI B-roll made in Google Veo 3.1 (Flow or the Gemini app), one per scene. A clip
// illustrates the point while the creator keeps talking; it never stands in for a real demo.
// Each prompt is a full shot brief: the shot, when its action happens, camera, light, continuity,
// what stays out of frame, and sound. Text is kept out on purpose: the video's own cards and
// captions carry every word (generated text comes out garbled), and no app screen is shown
// that could pass for real.
import { presenterMode } from './presenter.js';

export const VEO_SETTINGS = 'Choose an available Veo model and check its current credits in Flow before generating. Use the aspect the prompt names (16:9 for the clip half, 9:16 for full screen); this prompt describes an 8-second shot. Keep the opening and real demonstrations on your own footage or screen';

// Where the clip plays decides its shape. The clip half under your face is wider than tall, so a
// landscape clip fills most of it. AI clips are shown whole there (never cropped, so the Veo
// watermark of the Pro plan stays), which makes a large, centred subject read best.
const FRAME_HALF = 'Landscape 16:9, one continuous 8-second shot; main subject centred and large in the frame, it plays in a smaller window.';
const FRAME_FULL = 'Vertical 9:16, one continuous 8-second shot.';

// Hinglish narration runs at about this pace; a point is on screen for its words' worth of time.
const SPOKEN_WORDS_PER_SECOND = 2.3;
const ACTION_SECONDS = { min: 3, max: 8 };

const CAMERA = 'Eye level or slightly above, 50 mm lens look, shallow depth of field, one slow push-in or gentle slide; no cuts, no sudden zooms.';
const LIGHT = 'Photorealistic, soft natural light, true-to-life colours, real skin and material textures; no filters, no cartoon look.';
const CONTINUITY = 'Only the people and hands described appear: no extra hands or people walk in. Every object keeps its count, shape and size and may never duplicate or morph. Physically correct, unhurried motion.';
const KEEP_OUT = 'Text, letters, numbers, subtitles, logos, brand names and readable screens (screens face away or are out of focus). No real or famous people; anyone shown is ordinary and unidentifiable, faces turned away or out of frame.';
const SOUND = 'Quiet ambient sound only; no dialogue, voice-over or music.';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** The clip's shape: 'portrait' full frame (no presenter, or a point set to your face layout), else 'landscape' (the clip half). */
export const clipShape = (scene, pkg) => (presenterMode(pkg) === 'none' || scene.layout === 'face' ? 'portrait' : 'landscape');

const frameFor = (scene, pkg) => (clipShape(scene, pkg) === 'portrait' ? FRAME_FULL : FRAME_HALF);

/** How long the point is on screen (3–8 s), so the shot's action lands before the cut. */
export function clipSeconds(scene) {
  const words = clean(scene.narration).split(' ').filter(Boolean).length;
  return Math.min(ACTION_SECONDS.max, Math.max(ACTION_SECONDS.min, Math.round(words / SPOKEN_WORDS_PER_SECOND)));
}

/** What the scene is about, in a few words, from its on-screen visual or its narration. */
export function subjectOf(scene) {
  const v = scene.visual ?? {};
  const bits = [v.heading, v.headline, v.label, ...(v.items ?? []), ...(v.steps ?? [])].map(clean).filter(Boolean);
  return bits.length ? bits.slice(0, 4).join(' · ') : clean(scene.narration).slice(0, 140);
}

/**
 * A full shot brief for one scene. SHOT is the scene's own written shot if it has one, else a
 * template the creator edits into a concrete shot ("hands slide a credit card towards a laptop
 * at a café table…") before pasting it into Flow.
 */
export function veoPrompt(scene, pkg) {
  const shot = scene.aiPrompt
    ? clean(scene.aiPrompt)
    : `B-roll for a short explainer about "${clean(pkg.topic?.title)}". Show a concrete, everyday moment that illustrates: ${subjectOf(scene).replace(/[.?!]+$/, '')}. Describe one subject doing one action in one place.`;
  const s = clipSeconds(scene);
  return [
    `SHOT: ${shot}`,
    `TIMING: The key action is complete within the first ${s} seconds (the clip is cut there); after it the camera holds steady on the result.`,
    `CAMERA: ${frameFor(scene, pkg)} ${CAMERA}`,
    `LIGHT: ${LIGHT}`,
    `CONTINUITY: ${CONTINUITY}`,
    `KEEP OUT: ${KEEP_OUT}`,
    `SOUND: ${SOUND}`,
  ].join('\n');
}
