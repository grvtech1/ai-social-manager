// Slow push: moves in the whole time the words are said (at least 2 s), rests a moment and eases back.
export default {
  id: 'push',
  v: 1,
  name: 'Slow push',
  pack: 'camera',
  hook: 'under',
  starts: 'rest',
  ends: 'rest',
  needs: [],
  big: { unless: { size: 'small' } },
  controls: {
    size: { kind: 'choice', simple: true, options: { small: 1.05, medium: 1.09, big: 1.14 }, start: 'medium' },
    feel: { kind: 'choice', simple: true, options: { soft: 'glide', steady: 'linear' }, start: 'soft' },
    focus: { kind: 'point', start: 'face' },
    hold: { kind: 'seconds', min: 0.2, max: 4, start: 'words' },
    blur: { kind: 'amount', min: 0, max: 1, start: 0.5 },
    sound: { kind: 'toggle', start: false },
  },
  saved: ['size'],
  shutter: [0.3, 0.9],
  // from start: the move takes the whole time from the start of the part to its arrival, at least minRise frames
  tracks: [{ place: 'camera', to: '$size', motion: '$feel', from: 'start', arrive: 'words.end', lead: 4, minRise: 60, minHold: 8, back: 24 }],
  sound: [{ cue: 'soft-hit', at: 'words.start', level: 0.4 }],
};
