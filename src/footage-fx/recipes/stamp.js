// Stamp: a short word slapped onto the picture on the stress of a spoken word, on a free spot that is not him.
export default {
  id: 'stamp',
  v: 1,
  name: 'Stamp',
  pack: 'marks',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: [],
  big: false,
  controls: {
    word: { kind: 'text', max: 14, start: '' },
    colour: { kind: 'choice', simple: true, options: { red: 'red', navy: 'navy' }, start: 'red' },
    size: { kind: 'choice', simple: true, options: { small: 88, medium: 112, big: 136 }, start: 'medium' },
    sound: { kind: 'toggle', start: true },
  },
  saved: ['size'],
  shutter: [0.3, 0.3],
  // lead: frames before the contact; least/tail: frames on screen at least, and after the words; lean: radians it lies askew
  tracks: [{ place: 'stamp', text: '$word', size: '$size', colour: '$colour', lead: 4, least: 36, tail: 18, lean: 0.075 }],
  sound: [{ cue: 'soft-hit', at: 'word.stress', level: 0.6 }],
};
