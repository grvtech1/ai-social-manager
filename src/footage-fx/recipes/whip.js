// Whip: a fast blurred slide from one picture to the next, centred on a change of picture that is already there.
// Only the two shots' own pixels are used.
export default {
  id: 'whip',
  v: 1,
  name: 'Whip',
  pack: 'joins',
  hook: 'over',
  starts: 'cut',
  ends: 'cut',
  needs: [],
  big: true,
  controls: {
    // where the old picture goes: [x, y] of the step from the old picture to the new one
    direction: { kind: 'choice', simple: true, options: { left: [1, 0], right: [-1, 0], up: [0, 1], down: [0, -1] }, start: 'left' },
    // how many times faster than a straight slide it is in the middle
    feel: { kind: 'choice', simple: true, options: { snappy: 3.2, soft: 2.2 }, start: 'snappy' },
    blur: { kind: 'amount', min: 0, max: 1, start: 0.7 },
    fringe: { kind: 'amount', min: 0, max: 1, start: 0.3 },
    sound: { kind: 'toggle', start: true },
  },
  saved: [],
  shutter: [0.5, 1],
  // length: the whole part, centred on the change (the second when another change is close); reach: how far from its words
  tracks: [{ place: 'join', curve: '$feel', axis: '$direction', length: [12, 10], reach: 15 }],
  sound: [{ cue: 'whoosh', at: 'change', level: 1 }],
};
