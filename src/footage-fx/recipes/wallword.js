// Word on the wall: one or two words he says, printed large on his own wall, his head and shoulders in front of them.
export default {
  id: 'wallword',
  v: 1,
  name: 'Word on the wall',
  pack: 'him',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: ['him'],
  big: true,
  controls: {
    word: { kind: 'text', max: 18, start: '' },
    colour: { kind: 'choice', simple: true, options: { navy: 'navy', red: 'red', yellow: 'yellow', white: 'white' }, start: 'navy' },
    size: { kind: 'choice', simple: true, options: { small: 200, medium: 270, big: 340 }, start: 'medium' },
    place: { kind: 'choice', simple: true, options: { auto: 'auto', left: 'left', right: 'right', high: 'high' }, start: 'auto' },
    feel: { kind: 'choice', options: { paint: 'paint', paper: 'paper' }, start: 'paint' },
    sound: { kind: 'toggle', start: true },
  },
  saved: ['size'],
  shutter: [0.3, 0.3],
  // lead: frames before the first word; least/tail: frames on screen at least, and after the words
  tracks: [{ place: 'wall', shape: 'word', colour: '$colour', motion: '$feel', lead: 2, least: 45, tail: 30 }],
  sound: [{ cue: 'soft-hit', at: 'words.start', level: 0.4 }],
};
