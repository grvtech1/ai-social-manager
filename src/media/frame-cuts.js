// Where the pictures of a video that are joined end to end are cut, in whole frames.
//
// A point lasts as long as its voice (1.985 s), a picture lasts whole frames (60 = 2.000 s). Rounding each point by itself added up: the tenth
// picture of such a video came 135 ms after its words. Here the running total is rounded, so every cut is within half a frame of the voice
// however many points came before it. The voice, the captions and the length of the video stay as they were.

const secondsOf = (frames, fps) => Math.floor((frames * 1000) / fps) / 1000;

/**
 * One slot per beat (`durations`: the seconds of each point's voice, in order): { start, frames, seconds }.
 * `start` is the second its first frame shows; `seconds` is the length to give an encoder, `frames` frames cut down to the millisecond, so that
 * neither rounding it nor keeping every frame that starts before it gives one frame more (2.067 s would keep a 63rd). At least one frame each.
 */
export function pictureSlots(durations, fps = 30) {
  return durations.reduce(({ slots, spoken, cut }, d) => {
    const next = Math.max(cut + 1, Math.round((spoken + d) * fps));
    const frames = next - cut;
    return { slots: [...slots, { start: cut / fps, frames, seconds: secondsOf(frames, fps) }], spoken: spoken + d, cut: next };
  }, { slots: [], spoken: 0, cut: 0 }).slots;
}

/** A slot in two parts, cut `at` seconds after its start: together exactly its frames. One part when less than a frame is left. */
export function cutSlot(slot, at, fps = 30) {
  const first = Math.max(1, Math.round(at * fps));
  const parts = first < slot.frames ? [first, slot.frames - first] : [slot.frames];
  return parts.map((frames) => ({ frames, seconds: secondsOf(frames, fps) }));
}
