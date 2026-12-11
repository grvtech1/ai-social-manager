// The fixed limits of the Make screen (P1D plan, Q3 and Q4). Numbers only: no logic, nothing to read from the disk.
export const REMAKES_PER_VIDEO = 10; // shots made again for one video version
export const WAITING_PER_VIDEO = 3; // shot jobs of one video that may wait at once
export const CLIPS_PER_MIX = 2; // AI clips one "Mix looks for me" may plan; also the most AI clips one video may have (apply and remake)
export const HISTORY_KEEP = 20; // earlier runs an estimate looks at

export const LIMITS = Object.freeze({ REMAKES_PER_VIDEO, WAITING_PER_VIDEO, CLIPS_PER_MIX, HISTORY_KEEP });
