// Hand circle: a marker loop drawn round a word, on a page or on the picture, when he says it.
export default {
  id: 'circle',
  v: 1,
  name: 'Hand circle',
  pack: 'marks',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: [],
  big: false,
  controls: {
    colour: { kind: 'choice', simple: true, options: { red: 'red', navy: 'navy', yellow: 'yellow' }, start: 'red' },
    sound: { kind: 'toggle', start: false },
    from: { kind: 'page', max: 200 }, // its own web page and words; left out: the page of the point
  },
  saved: ['colour'],
  shutter: [0.3, 0.3],
  // tail: frames it stays after the words; least: frames on screen at the least, so the loop is seen whole
  tracks: [{ place: 'front', shape: 'circle', words: '$box.words', colour: '$colour', tail: 24, least: 30 }],
  sound: [{ cue: 'soft-hit', at: 'words.start', level: 0.25 }],
};
