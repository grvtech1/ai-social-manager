/** A missing anatomical measurement is a creator check, never a successful safety claim. */
export function captionClearanceCheck(timings) {
  if (timings?.captionClearance?.status !== 'unknown') return null;
  return {
    id: 'captions.face_clearance', group: 'Captions', label: 'Captions stay below the face', status: 'manual',
    detail: 'The cut-out did not provide a reliable neck boundary. Caption placement uses the configured band; face clearance is unmeasured.',
    fix: 'Watch every face-frame caption on this exact render. Keep every line below the lower lip, including zooms and long captions.',
  };
}
