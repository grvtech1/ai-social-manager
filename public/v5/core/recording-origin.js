// Whether a video was started from his recording: the one rule, for the server (src/content/recording-origin.js) and the screens. Pure.
export const RECORDING_PROVIDER = 'recording';

/** Whether a package was made from his recording (recording first), not from a script. */
export const isRecordingOrigin = (pkg) => pkg?.generation?.method === 'manual' && pkg?.generation?.provider === RECORDING_PROVIDER;
