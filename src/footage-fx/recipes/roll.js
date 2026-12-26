// Print roll: the picture before a change is a print that is pulled up and out, the next print following on the same strip.
export default {
  id: 'roll',
  v: 1,
  name: 'Print roll',
  pack: 'joins',
  hook: 'over',
  starts: 'cut',
  ends: 'cut',
  needs: [],
  big: true,
  controls: {
    sound: { kind: 'toggle', start: true },
  },
  saved: [],
  shutter: [0.18, 0.18],
  // curve: how many times faster than a straight pull it is in the middle; length: centred on the change
  tracks: [{ place: 'join', kind: 'roll', curve: 2.6, axis: [0, 1], length: [14, 12], reach: 15 }],
  sound: [{ cue: 'whoosh', at: 'change', level: 0.8 }],
};
