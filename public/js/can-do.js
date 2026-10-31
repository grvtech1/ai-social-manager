/**
 * Capability guards — pure functions, no DOM, no imports.
 * Each returns { ok: true } or { ok: false, reason, fix }.
 */

export function canEditVideo(item) {
  if (item?.urls?.video) return { ok: true };
  return { ok: false, reason: 'Render the full video first.', fix: 'Make preview' };
}

export function canPreviewPart(item) {
  if (item?.urls?.video) return { ok: true };
  return { ok: false, reason: 'No rendered video yet.', fix: 'Make preview' };
}

export function canAnimatedPresenter(item, settings) {
  if (settings?.animatedRigConfigured) return { ok: true };
  return { ok: false, reason: 'Animated rig not set up.', fix: 'Set up the presenter in Settings' };
}

export function canTrialReel(account) {
  if (account?.details?.trialReelIneligible) return { ok: false };
  return { ok: true };
}

export function canCoverFromFace(presenterMode) {
  if (presenterMode === 'camera' || presenterMode === 'avatar') return { ok: true };
  return { ok: false, reason: 'Needs a clip of you.', fix: 'Use a text cover in the Cover step' };
}

export function canPublish(item) {
  const duration = item?.render?.duration_s ?? 0;
  const hasFb = Boolean(item?.urls?.fb);
  if (duration > 90 && !hasFb) {
    return { ok: false, reason: 'Videos over 90 s need a Facebook version first.', fix: 'Make Facebook version' };
  }
  return { ok: true };
}

export function canElevenLabs(engines) {
  const e = Array.isArray(engines) ? engines.find((en) => en.id === 'elevenlabs') : null;
  if (e?.ready) return { ok: true };
  return { ok: false, reason: 'ElevenLabs is not set up.', fix: 'Add an ElevenLabs API key in Settings → Voice' };
}
