// Whether a video was started from his recording (P1C, recording first). Its own small module: the analytics and the
// export read it without loading the story planner (recording-package.js re-exports it).
export const RECORDING_PROVIDER = 'recording';

/** Whether a package was made from his recording (recording first), not from a script. */
export const isRecordingOrigin = (pkg) => pkg?.generation?.method === 'manual' && pkg?.generation?.provider === RECORDING_PROVIDER;
