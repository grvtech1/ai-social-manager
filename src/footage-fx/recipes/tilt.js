// Tilt card: for a moment the picture is a print lying on the desk, then it is the picture again.
export default {
  id: 'tilt',
  v: 1,
  name: 'Tilt card',
  pack: 'camera',
  hook: 'under',
  starts: 'rest',
  ends: 'rest',
  needs: [],
  big: true,
  controls: {
    lean: { kind: 'choice', simple: true, options: { left: -0.042, right: 0.042 }, start: 'left' },
    sound: { kind: 'toggle', start: true },
  },
  saved: [],
  shutter: [0.4, 0.4],
  // into / away: frames to lie down and to come up; least: frames on screen at the least; tail: frames after the words
  tracks: [{ place: 'ground', lean: '$lean', into: 11, away: 9, least: 40, tail: 12 }],
  sound: [{ cue: 'soft-hit', at: 'words.start', level: 0.35 }],
};
