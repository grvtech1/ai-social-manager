// Prompts for AI B-roll made in Google Veo 3.1 (Flow or the Gemini app), one per scene. A clip
// illustrates the point while the creator keeps talking; it never stands in for a real demo.
// Structure: subject + action, setting, camera, light, style, then the hard rules. Text is
// left out of the frame on purpose: the video's own cards and captions carry every word
// (generated text comes out garbled), and no app screen is shown that could pass for real.
import { presenterMode } from './presenter.js';

export const VEO_SETTINGS = 'Veo 3.1 (Fast for everyday shots, Quality for the opening), the aspect the prompt names (16:9 for the half under your face, 9:16 for full screen), 8 seconds, 1080p';

// Where the clip plays decides its shape. The clip half under your face is wider than tall, so a
// landscape clip fills most of it. AI clips are shown whole there (never cropped, so the Veo
// watermark of the Pro plan stays), which makes a large, centred subject read best.
const FRAME_HALF = 'Landscape 16:9 frame, about 8 seconds, one continuous shot; main subject centred and large in the frame, it plays in a smaller window.';
const FRAME_FULL = 'Vertical 9:16 frame, about 8 seconds, one continuous shot.';

export const VEO_RULES = [
  'Photorealistic, natural light, shallow depth of field, gentle slow camera movement.',
  'Phone and laptop screens face away from the camera or are softly out of focus.',
  'No text, letters, numbers, subtitles, logos or brand names anywhere in the frame.',
  'No real or famous people; anyone shown is an ordinary, unidentifiable person, faces turned away or out of frame.',
  'No dialogue and no voice-over; only quiet ambient sound.',
].join(' ');

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Full frame without a presenter or on a point set to your face layout; else the clip half. */
const frameFor = (scene, pkg) => (presenterMode(pkg) === 'none' || scene.layout === 'face' ? FRAME_FULL : FRAME_HALF);

/** What the scene is about, in a few words, from its on-screen visual or its narration. */
function subjectOf(scene) {
  const v = scene.visual ?? {};
  const bits = [v.heading, v.headline, v.label, ...(v.items ?? []), ...(v.steps ?? [])].map(clean).filter(Boolean);
  return bits.length ? bits.slice(0, 4).join(' · ') : clean(scene.narration).slice(0, 140);
}

/**
 * A starting prompt for one scene: the scene's own written prompt if it has one, else a
 * template the creator edits into a concrete shot ("hands slide a credit card towards a
 * laptop at a café table…") before pasting it into Flow.
 */
export function veoPrompt(scene, pkg) {
  const rules = `${frameFor(scene, pkg)} ${VEO_RULES}`;
  if (scene.aiPrompt) return `${clean(scene.aiPrompt)} ${rules}`;
  const topic = clean(pkg.topic?.title);
  return `B-roll for a short explainer about "${topic}". Show a concrete, everyday moment that illustrates: ${subjectOf(scene).replace(/[.?!]+$/, '')}. Describe one subject doing one action in one place. ${rules}`;
}
