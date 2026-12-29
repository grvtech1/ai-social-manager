// UI3 step 8 S2: which kind of video the Edit screen was opened on, and which page that kind gets before an edit exists. Pure.
// Only facts the server already sends are used; what they cannot tell apart is 'unknown', never a guess:
//   finishedReel  the draft answer's bakedWarning, or the video answer's finishedVideo / keepsFinishedReel (src/content/baked.js, finished-reel.js)
//   recording     package.generation { method: 'manual', provider: 'recording' } (src/content/recording-package.js; the list's `editable` reads the same)
//   lines         package.takePlan.engine === 'lines' (the list's `editable`)
//   aiVoice       package.disclosures.syntheticVoice is true and there is no take (src/content/presenter.js works that flag out from the facts)
import { isRecordingOrigin } from '../../core/recording-origin.js';

/** 'finishedReel' | 'recording' | 'lines' | 'aiVoice' | 'unknown'. `finished`: the server says the video is a finished reel. */
export function kindOf({ pkg = null, hasTake = false, finished = false } = {}) {
  if (finished === true) return 'finishedReel';
  if (isRecordingOrigin(pkg)) return 'recording';
  // A synthetic voice and no take is an AI voice video even with a lines plan (nothing in src stops that mix): he has nothing to record for it.
  if (pkg?.disclosures?.syntheticVoice === true && !hasTake) return 'aiVoice';
  if (pkg?.takePlan?.engine === 'lines') return 'lines';
  return 'unknown';
}

/**
 * The page for a screen state that is not the edit: 'upload' | 'record' | 'aiVoice' | 'finishedReel' | 'unknown', or null when the state keeps
 * its own page (waiting for the transcription, not split into sentences). Only a recording is ever asked to upload one.
 */
export function pageOf(kind, mode) {
  if (mode === 'noTake') return { recording: 'upload', lines: 'record', aiVoice: 'aiVoice', finishedReel: 'finishedReel' }[kind] ?? 'unknown';
  if (mode === 'notLines' && kind === 'finishedReel') return 'finishedReel';
  return null;
}
