// An owner's attestation about the exact camera render. Measurements cannot decide these.
export function creatorReviewChecks(pkg, render) {
  if (!render || !(render.tts_provider === 'camera' || pkg?.presenter?.mode === 'camera')) return [];
  return [
    { id: 'creator.delivery', group: 'Creator review', label: 'Real voice, expressions and complete delivery', status: 'manual', detail: 'Watch the complete final video with sound. Confirm the voice is your recorded voice, lip movement and expressions look natural, and no words or the ending were cut.', fix: 'If the take is incomplete or delivery feels forced, upload a better camera take and review the new render.' },
    { id: 'creator.visuals', group: 'Creator review', label: 'Face, colours, captions and demo at phone size', status: 'manual', detail: 'Check hair and skin colour, mouth detail, crop and background edges. Read every demo/code card and caption on a phone; confirm captions match the words you actually said.', fix: 'Use the original background/neutral grade if the studio edit changes your appearance. Simplify cards or use a full-screen demo cutaway when text is too small.' },
    { id: 'creator.payoff', group: 'Creator review', label: 'Hook earns attention and the promised result is shown', status: 'manual', detail: 'Confirm the opening states a concrete viewer problem, the example demonstrates the lesson, and the ending delivers the promised result. A working file or a phrase check cannot certify engagement.', fix: 'Edit the hook or visuals. Use a real screen recording for any claimed test/result, and remove an unanswered promise.' },
  ];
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
