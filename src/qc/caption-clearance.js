/** Unknown anatomy or a fallback layout needs the creator's judgment on the exact render. */
export function captionClearanceCheck(timings) {
  const clearance = timings?.captionClearance;
  const unknown = clearance?.status === 'unknown';
  const modes = Array.isArray(clearance?.fallbacks) ? clearance.fallbacks.filter(mode => typeof mode === 'string') : [];
  const header = Number.isFinite(clearance?.headerHeight) && clearance.headerHeight > 0;
  if (!unknown && !modes.length && !header) return null;
  const detail = [
    unknown ? 'The cut-out did not provide a reliable neck boundary; face clearance is unmeasured.' : '',
    modes.includes('above-head') ? 'Some captions use the measured space above the head.' : '',
    header || modes.includes('header') ? 'Captions use a reserved header and the whole picture is contained beneath it.' : '',
  ].filter(Boolean).join(' ');
  return {
    id: 'captions.face_clearance', group: 'Captions', label: 'Captions stay clear of the face', status: 'manual',
    detail: detail || 'Caption placement changed to a fallback layout.',
    fix: 'Watch every caption on this exact render, including zooms and long lines. Confirm the face and lips stay clear, the text is readable and the fallback framing works.',
  };
}
