// Torn paper: the picture before a change is a sheet that tears away and uncovers the next one.
export default {
  id: 'tear',
  v: 1,
  name: 'Torn paper',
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
  shutter: [0.22, 0.22], // a short shutter: the sheet and its edge stay readable as it leaves
  // length: the whole part; lead: its frames before the change (the sheet lets go on the change); reach: how far from its words
  tracks: [{ place: 'join', kind: 'tear', axis: [1, 0], length: [11], lead: 3, reach: 15 }],
  sound: [{ cue: 'soft-hit', at: 'change', level: 0.9 }],
};
