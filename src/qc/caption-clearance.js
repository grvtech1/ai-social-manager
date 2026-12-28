const ROW = Object.freeze({ id: 'captions.face_clearance', group: 'Captions', label: 'Captions stay clear of the face' });
const FIX = 'Watch every caption on this exact render, including zooms and long lines. Confirm the face and lips stay clear, the text is readable and the fallback framing works.';
const MOST = 3; // places named; the seconds count all of them

/** "for 4.3 s: 3.2 s to 5.1 s; 8 s to 10.4 s" (times: render-record.js overFaceTimes) */
const when = (times) => `for ${times.reduce((sum, [from, to]) => sum + to - from, 0).toFixed(1)} s: ${times.slice(0, MOST).map(([from, to]) => `${from} s to ${to} s`).join('; ')}`;

/** Measured against his face: named with its seconds, or clear. A box to tick only where his face could not be measured. */
export function captionClearanceCheck(timings) {
  const clearance = timings?.captionClearance;
  const crossed = (clearance?.zoneViolations ?? []).some((v) => v.kind === 'over-face'); // a render from before the seconds were filed
  const over = clearance?.overFace?.length ? `Captions stand over your face ${when(clearance.overFace)}.` : crossed ? 'Captions stand over your face.' : '';
  // 29 Oct 2026: faceTrack FAIL – at least one caption box overlapped the face/lips band
  // despite the face guard. Stored by render.js when faceTrack is on.
  if (Array.isArray(clearance?.overlapping) && clearance.overlapping.length > 0) {
    return {
      id: 'captions.face_clearance', group: ROW.group, label: ROW.label, status: 'fail', // the id is written out: a guard looks for it beside its 'fail'
      detail: over || `${clearance.overlapping.length} caption(s) overlapped the face or lips band after per-cue placement. Re-render with a wider safe area or adjust the caption position.`,
      fix: 'Enable a larger captionBottom safe area in Setup, or move the caption position upward in Studio → Edit → Captions.',
    };
  }
  if (over) return { ...ROW, status: 'warn', detail: over, fix: 'Shorten those captions in Edit, or hide them.' };
  const unknown = clearance?.status === 'unknown';
  const modes = Array.isArray(clearance?.fallbacks) ? clearance.fallbacks.filter(mode => typeof mode === 'string') : [];
  const header = Number.isFinite(clearance?.headerHeight) && clearance.headerHeight > 0;
  if (!unknown && !modes.length && !header) return null;
  // Above the head is not measured to the end: a zoom brings his hair nearer, and only his chin is moved for it (render.js).
  if (clearance.status === 'measured' && !modes.includes('above-head')) return { ...ROW, status: 'pass', detail: 'Measured on this video: no caption stands over your face.', fix: null };
  const detail = [
    unknown ? 'The cut-out did not provide a reliable neck boundary; face clearance is unmeasured.' : '',
    modes.includes('above-head') ? 'Some captions use the measured space above the head.' : '',
    header || modes.includes('header') ? 'Captions use a reserved header and the whole picture is contained beneath it.' : '',
  ].filter(Boolean).join(' ');
  return {
    ...ROW, status: 'manual',
    detail: detail || 'Caption placement changed to a fallback layout.',
    fix: FIX,
  };
}
