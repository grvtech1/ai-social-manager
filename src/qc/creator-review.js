// The owner's own judgments about the exact render, which no measurement can make: they are
// "manual" checks, so approval needs each one acknowledged by id, and a new render or version
// needs them again (approvals are bound to the content hash and the video's sha256). A generic
// privacy acknowledgment does not cover them. Unknown = not acknowledged = not approved.
import { STORED_NARRATION_ENGINES } from '../media/voice-engines.js';
const VISUALS = { id: 'creator.visuals', group: 'Creator review', label: 'Face, colours, captions and demo at phone size', status: 'manual', detail: 'Check hair and skin colour, mouth detail, crop and background edges. Read every demo/code card and caption on a phone; confirm captions match the words actually spoken.', fix: 'Use the original background/neutral grade if the studio edit changes your appearance. Simplify cards or use a full-screen demo cutaway when text is too small.' };
const PAYOFF = { id: 'creator.payoff', group: 'Creator review', label: 'Hook earns attention and the promised result is shown', status: 'manual', detail: 'Confirm the opening states a concrete viewer problem, the example demonstrates the lesson, and the ending delivers the promised result. A working file or a phrase check cannot certify engagement.', fix: 'Edit the hook or visuals. Use a real screen recording for any claimed test/result, and remove an unanswered promise.' };

function cameraChecks() {
  return [
    { id: 'creator.delivery', group: 'Creator review', label: 'Real voice, expressions and complete delivery', status: 'manual', detail: 'Watch the complete final video with sound. Confirm the voice is your recorded voice, lip movement and expressions look natural, and no words or the ending were cut.', fix: 'If the take is incomplete or delivery feels forced, upload a better camera take and review the new render.' },
    VISUALS,
    PAYOFF,
  ];
}

// AI avatar / AI twin: the face is real footage but the mouth is generated (and the voice may be
// a clone). These are the judgments behind earlier rejections; only the creator can make them.
function avatarChecks(pkg) {
  const cloned = Boolean(pkg?.disclosures?.syntheticVoice || pkg?.disclosures?.aiTwin || pkg?.presenter?.clonedVoice);
  return [
    { id: 'creator.avatar_identity', group: 'Creator review', label: 'Mouth, lips and teeth are still yours', status: 'manual', detail: 'Play the exact final video at normal speed, then the mouth at full size, next to the real source take. Lips keep their own colour and creases (no pale rim, gloss or lipstick line), teeth keep their real shade, shape and gaps (never whitened or evened), corners and beard stay sharp, nothing flickers; eyes, glasses and brows stay steady. A sharpness or detail ratio does not decide this.', fix: 'Reject the render; use a different source stretch or a real recording for that line. Do not hide the mouth with a smaller face.' },
    ...(cloned ? [{ id: 'creator.voice', group: 'Creator review', label: 'The cloned voice sounds like you, naturally', status: 'manual', detail: 'Listen to the whole video with sound at normal speed: your voice and accent, Hindi and English words (tech terms such as Docker, Kubernetes, ChatGPT), questions that rise like questions, natural pauses and breath, no robotic pace. Speech recognition matching the script or a pitch number does not decide this.', fix: 'Regenerate only the failing lines, or record them yourself.' }] : []),
    { id: 'creator.delivery', group: 'Creator review', label: 'Talks with the viewer, not reading', status: 'manual', detail: 'Watch with sound: eyes, head movement and expressions fit what is being said (a smile on a warning or a frown on a joke fails), no reading look, words and the ending complete, lips in time with the voice.', fix: 'Use a source stretch whose expression fits the line, or record that line.' },
    VISUALS,
    PAYOFF,
  ];
}

// A faceless explainer still needs a human to judge the narration, visuals and payoff.
// ASR matching and a completed render cannot stand in for these judgments.
function narrationChecks(pkg, render) {
  const cloned = Boolean(pkg?.disclosures?.aiTwin || pkg?.presenter?.clonedVoice || (pkg?.voice?.engine != null && STORED_NARRATION_ENGINES.has(pkg.voice.engine)) || (render?.tts_provider != null && STORED_NARRATION_ENGINES.has(render.tts_provider)));
  return [
    ...(cloned ? [{ id: 'creator.voice', group: 'Creator review', label: 'The cloned narration sounds like you', status: 'manual', detail: 'Listen to this exact render beside your voice reference. Confirm your accent, pronunciation, natural questions and pauses; reject a robotic or changed voice. Transcript agreement is only a diagnostic.', fix: 'Replace the failing narration lines and review the new render.' }] : []),
    { id: 'creator.delivery', group: 'Creator review', label: 'Narration is natural and the explanation stays interesting', status: 'manual', detail: 'Watch the whole final video with sound. Listen for complete words, natural pauses, clear Hindi and English pronunciation, and a story that explains what happened before giving advice. A voice model finishing does not certify delivery.', fix: 'Rewrite the unclear lines or replace the weak voice takes, then review the new render.' },
    { ...VISUALS, label: 'Visuals and captions explain the story at phone size', detail: 'Read every source, screen and caption at phone size. Confirm the visual shows what is being explained, captions match the heard words, and generated illustrations are labelled and never presented as real proof.' },
    PAYOFF,
  ];
}

export function creatorReviewChecks(pkg, render) {
  if (!render) return [];
  if (render.tts_provider === 'camera' || pkg?.presenter?.mode === 'camera') return cameraChecks();
  if (render.tts_provider === 'avatar' || pkg?.presenter?.mode === 'avatar') return avatarChecks(pkg);
  if (pkg?.presenter?.mode === 'none' || pkg?.fullAi || STORED_NARRATION_ENGINES.has(render.tts_provider) || ['kokoro', 'elevenlabs', 'piper'].includes(render.tts_provider)) return narrationChecks(pkg, render);
  return [];
}

// Retrofit current review requirements onto legacy reports without mutating stored QC/data.
export function withCreatorReview(qc, pkg, render) {
  if (!qc || qc.render_id !== render?.id) return qc;
  const required = creatorReviewChecks(pkg, render);
  if (!required.length) return qc;
  const ids = new Set(required.map(c => c.id));
  const checks = [...qc.checks.filter(c => !ids.has(c.id)), ...required];
  return { ...qc, checks, checks_json: JSON.stringify(checks), result: qc.result === 'fail' || checks.some(c => c.status === 'fail') ? 'fail' : 'warn' };
}
