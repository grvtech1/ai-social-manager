// Whether a video was started from his recording (P1C, recording first). Its own small module: the analytics and the
// export read it without loading the story planner (recording-package.js re-exports it).
export { RECORDING_PROVIDER, isRecordingOrigin } from '../../public/v5/core/recording-origin.js';

/** What he typed for this video: names written there come out spelled right in his words. */
export const typedFor = (pkg) => [...new Set([pkg.topic?.title, pkg.topic?.question].filter(Boolean))];

/** Why what he said cannot be rewritten: the line edit and the AI rewrite both say it. */
export const CHANGE_IN_EDIT = 'This video uses your recording. Change it in Edit.';
