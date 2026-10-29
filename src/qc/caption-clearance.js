/** Unknown anatomy or a fallback layout needs the creator's judgment on the exact render. */
export function captionClearanceCheck(timings) {
  const clearance = timings?.captionClearance;
  // 29 Oct 2026: faceTrack FAIL – at least one caption box overlapped the face/lips band
  // despite the face guard. Stored by render.js when faceTrack is on.
  if (Array.isArray(clearance?.overlapping) && clearance.overlapping.length > 0) {
    return {
      id: 'captions.face_clearance', group: 'Captions', label: 'Captions stay clear of the face',
      status: 'fail',
      detail: `${clearance.overlapping.length} caption(s) overlapped the face or lips band after per-cue placement. Re-render with a wider safe area or adjust the caption position.`,
      fix: 'Enable a larger captionBottom safe area in Setup, or move the caption position upward in Studio → Edit → Captions.',
    };
  }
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
