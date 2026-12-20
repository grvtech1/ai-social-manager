// App v5 P06 C1: why a full-size 3D shot failed, as one of three plain reasons (pure). The engine's own words are never drawn: for a master they can
// promise a retry ("The app will try again in about 5 minutes") that a master does not get, because it has one attempt. So the screen keeps only
// WHICH reason the failure stands for: 'space' | 'busy' | 'timeout' | null (any other failure has no reason sentence).
// The error code decides when the answer carries one (error.code); otherwise the start of the message does (the job's error is its first line).
//   space    engine_low_disk                                   | "Not enough free space on ..."
//   busy     engine_low_memory, engine_busy, engine_file_locked, engine_snapshot_busy
//                                                              | "Not enough free memory ...", "Another reel render is using this PC ...", "A file was in use by another program ..."
//   timeout  engine_timeout, job_timeout                       | "The reel engine did not finish within ...", "... ran longer than ...", "Time limit exceeded ..."
const BY_CODE = Object.freeze({
  engine_low_disk: 'space',
  engine_low_memory: 'busy',
  engine_busy: 'busy',
  engine_file_locked: 'busy',
  engine_snapshot_busy: 'busy',
  engine_timeout: 'timeout',
  job_timeout: 'timeout',
});

const BY_MESSAGE = Object.freeze([
  [/^Not enough free space on /i, 'space'],
  [/^Not enough free memory/i, 'busy'],
  [/^Another reel render is using this PC/i, 'busy'],
  [/^A file was in use by another program/i, 'busy'],
  [/^The reel engine did not finish within /i, 'timeout'],
  [/ ran longer than \d+ min/i, 'timeout'],
  [/^Time limit exceeded/i, 'timeout'],
]);

/** error = { code?, message? } of a failed master -> 'space' | 'busy' | 'timeout' | null. A known code wins over the message; an unknown code falls to the message. */
export function failureOf(error) {
  const byCode = Object.hasOwn(BY_CODE, error?.code) ? BY_CODE[error.code] : null;
  if (byCode) return byCode;
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  return BY_MESSAGE.find(([re]) => re.test(message))?.[1] ?? null;
}
