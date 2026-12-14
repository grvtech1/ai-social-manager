export const ownRecordedVoice = (render, pkg) => ['upload', 'camera', 'avatar'].includes(render.tts_provider) && !pkg.disclosures.aiTwin;

/** No narration at all: the render says 'none' AND the package names no cloned voice (a wrong import label must not hide one). */
const noVoice = (render, pkg) => render.tts_provider === 'none' && !pkg.disclosures?.aiTwin && !pkg.presenter?.clonedVoice;

/** True when the "synthetic voice" disclosure is wrong for this narration. A video with no voice has nothing to disclose. */
export const voiceDisclosureMismatch = (render, pkg) => !noVoice(render, pkg) && ownRecordedVoice(render, pkg) === pkg.disclosures.syntheticVoice;

export function humanOnlyCheck(settings, pkg, render, recorded = ownRecordedVoice(render, pkg)) {
  if (!settings.review?.humanOnly) return null;
  const ai = [];
  if (pkg.disclosures.aiTwin) ai.push('your AI twin (cloned voice and AI lip movements; use the camera clip itself)');
  else {
    if (!recorded) ai.push('a synthetic voice or an unverified narration source (record your own: Studio → Record voice)');
    if (pkg.presenter?.mode === 'avatar') ai.push('an AI avatar presenter (use your photo or camera clip)');
  }
  const broll = [pkg.disclosures.syntheticVideo ? 'AI clips' : null, pkg.disclosures.aiGeneratedVisuals ? 'AI images' : null].filter(Boolean);
  const base = { id: 'human.only', group: 'Human', label: 'Human-only: own recorded narration and no AI presenter (labelled AI B-roll allowed)' };
  return ai.length
    ? { ...base, status: 'fail', detail: `This video uses ${ai.join('; ')}.`, fix: 'Record the narration yourself (or use your camera clip) and make the video again. Or, if this video may use your AI voice or avatar, switch Human-only off in Settings → Publishing rules: only you can, on the laptop.' }
    : { ...base, status: 'pass', detail: broll.length ? `Your recorded voice; ${broll.join(' and ')} as labelled B-roll.` : 'Recorded narration; no AI presenter. Natural delivery still needs playback review.', fix: null };
}

// Safety settings take effect now, even for a QC report made before the setting changed.
export function withCurrentHumanPolicy(qc, settings, pkg, render) {
  if (!qc || qc.render_id !== render?.id) return qc;
  const current = humanOnlyCheck(settings, pkg, render);
  const checks = qc.checks.filter(c => c.id !== 'human.only');
  if (current) checks.push(current);
  const unexplainedFailure = qc.result === 'fail' && !qc.checks.some(c => c.status === 'fail');
  const result = unexplainedFailure || checks.some(c => c.status === 'fail') ? 'fail' : checks.some(c => ['warn', 'manual'].includes(c.status)) ? 'warn' : 'pass';
  return { ...qc, result, checks, checks_json: JSON.stringify(checks) };
}
