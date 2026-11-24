// range.mjs - the requested part of a 3D reel on ONE clock (Slice 1A, B1). Pure: no process, no fs. The same contract as the Stage engine's
// render/range.mjs (Slice 0): the interval is resolved once to whole frames [f0, f1) end-exclusive (f0 = round(a*fps), f1 = round(b*fps)), and the
// picture (frame i = (f0 + i) / fps) and the audio (cut from f0/fps to f1/fps) both use it.
//   --audio-mode full        (default) the audio file covers the whole reel; it is cut to the same interval
//   --audio-mode pretrimmed  the caller already cut the audio so it starts at the range start
// The fps comes from the spec (lib/spec.mjs specFps): the 3D runner has no --fps flag, so Stage's resolveFps has no counterpart here.
const NUM = /^\d+(\.\d+)?$/;
export const AUDIO_MODES = Object.freeze(['full', 'pretrimmed']);

function parseRange(text) {
  const parts = typeof text === 'string' ? text.split(':') : [];
  if (parts.length !== 2) throw new Error(`--range ${text}: give it as a:b in seconds (e.g. --range 20:28)`);
  const [a, b] = parts.map((p) => p.trim());
  for (const v of [a, b]) if (!NUM.test(v)) throw new Error(`--range ${text}: "${v}" is not a number of seconds >= 0`);
  return [Number(a), Number(b)];
}

/** the reel length on the frame grid (the windows cover round(dur*fps) frames), as the Stage engine's core/timeline.js snapDur */
export function snapDur(dur, fps) {
  if (!(dur > 0)) throw new Error(`dur: ${dur} is not a positive number of seconds`);
  return Math.round(dur * fps) / fps;
}

/** text: the --range value (undefined/null = the whole reel); dur: the reel's length (s, on its frame grid: snapDur); fps: the spec's -> frozen { f0, f1, frames, start, end } */
export function resolveRange(text, { dur, fps }) {
  const [a, b] = text === undefined || text === null ? [0, dur] : parseRange(text);
  if (!(b > a)) throw new Error(`--range ${text}: the end (${b}) must come after the start (${a})`);
  if (b > dur + 1e-9) throw new Error(`--range ${text}: ends at ${b} s, beyond the reel (${dur} s)`);
  const f0 = Math.round(a * fps), f1 = Math.round(b * fps);
  if (f1 <= f0) throw new Error(`--range ${text}: shorter than one frame at ${fps} fps`);
  return Object.freeze({ f0, f1, frames: f1 - f0, start: f0 / fps, end: f1 / fps });
}

export const frameTime = (range, i, fps) => (range.f0 + i) / fps;

/** the finished file must hold exactly the frames asked for (apad pads the audio, so -shortest never ends early) */
export const frameCountProblem = (n, total) => (n === total ? null : `frame count ${n} != ${total}`);

export function audioMode(mode, audio) {
  if (mode !== undefined && mode !== null && !audio) throw new Error('--audio-mode needs --audio <wav>');
  if (!audio) return null;
  if (mode === undefined || mode === null) return 'full';
  if (!AUDIO_MODES.includes(mode)) throw new Error(`--audio-mode ${mode}: use ${AUDIO_MODES.join(' or ')}`);
  return mode;
}

/** apad: audio shorter than the picture is padded with silence, so -shortest ends at the LAST VIDEO frame */
export function audioFilter(range, mode) {
  if (mode === 'pretrimmed') return 'apad';
  return `atrim=start=${range.start.toFixed(6)}:end=${range.end.toFixed(6)},asetpts=PTS-STARTPTS,apad`;
}
