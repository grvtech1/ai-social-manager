// Prompts for AI B-roll made in Google Veo 3.1 (Flow or the Gemini app), one per scene. A clip
// illustrates the point while the creator keeps talking; it never stands in for a real demo.
// Structure: subject + action, setting, camera, light, style, then the hard rules. Text is
// left out of the frame on purpose: the video's own cards and captions carry every word
// (generated text comes out garbled), and no app screen is shown that could pass for real.

export const VEO_SETTINGS = 'Veo 3.1 (Fast for everyday shots, Quality for the opening), aspect 9:16 portrait, 8 seconds, 1080p';

export const VEO_RULES = [
  'Vertical 9:16 frame, about 8 seconds, one continuous shot.',
  'Photorealistic, natural light, shallow depth of field, gentle slow camera movement.',
  'Phone and laptop screens face away from the camera or are softly out of focus.',
  'No text, letters, numbers, subtitles, logos or brand names anywhere in the frame.',
  'No real or famous people; anyone shown is an ordinary, unidentifiable person, faces turned away or out of frame.',
  'No dialogue and no voice-over; only quiet ambient sound.',
].join(' ');

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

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
  if (scene.aiPrompt) return `${clean(scene.aiPrompt)} ${VEO_RULES}`;
  const topic = clean(pkg.topic?.title);
  return `B-roll for a short explainer about "${topic}". Show a concrete, everyday moment that illustrates: ${subjectOf(scene).replace(/[.?!]+$/, '')}. Describe one subject doing one action in one place. ${VEO_RULES}`;
}
