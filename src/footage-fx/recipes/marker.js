// Marker line: a stroke that grows word by word with his voice, under or through words on a page or on the picture.
export default {
  id: 'marker',
  v: 1,
  name: 'Marker line',
  pack: 'marks',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: [],
  big: false,
  controls: {
    stroke: { kind: 'choice', simple: true, options: { under: 'under', through: 'through' }, start: 'under' },
    colour: { kind: 'choice', simple: true, options: { red: 'red', navy: 'navy', yellow: 'yellow' }, start: 'red' },
    speed: { kind: 'choice', options: { quick: 9, steady: 18 }, start: 'steady' },
    sound: { kind: 'toggle', start: false },
    from: { kind: 'page', max: 200 }, // its own web page and words; left out: the page of the point
  },
  saved: ['stroke'],
  shutter: [0.3, 0.3],
  // step: frames a stroke as long as a line takes; tail: frames it stays after the last word (on a page: as long as the page)
  tracks: [{ place: 'front', words: '$box.words', each: 'word', step: '$speed', stroke: '$stroke', colour: '$colour', tail: 20 }],
  sound: [{ cue: 'soft-hit', at: 'words.start', level: 0.25 }],
};
