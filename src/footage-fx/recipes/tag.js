// Number tag: a small numbered paper tag pinned beside him when he counts the points of a list.
export default {
  id: 'tag',
  v: 1,
  name: 'Number tag',
  pack: 'marks',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: [],
  big: false,
  controls: {
    number: { kind: 'choice', simple: true, options: { 1: '1', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9' }, start: '1' },
    colour: { kind: 'choice', simple: true, options: { red: 'red', navy: 'navy' }, start: 'red' },
    sound: { kind: 'toggle', start: true },
  },
  saved: ['colour'],
  shutter: [0.3, 0.3],
  // lead: frames before the contact; least/tail: frames on screen at least, and after the words; lean: radians it hangs askew
  tracks: [{ place: 'tag', number: '$number', colour: '$colour', lead: 2, least: 45, tail: 60, lean: 0.05 }],
  sound: [{ cue: 'soft-hit', at: 'word.stress', level: 0.45 }],
};
