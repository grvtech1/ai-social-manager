// Zoom in: lands on the stress of the word around his eyes, drifts very slowly while it holds, and comes back without a bump.
export default {
  id: 'zoom',
  v: 1,
  name: 'Zoom in',
  pack: 'camera',
  hook: 'under',
  starts: 'rest',
  ends: 'rest',
  needs: [],
  big: { unless: { size: 'small' } },
  controls: {
    size: { kind: 'choice', simple: true, options: { small: 1.08, medium: 1.15, big: 1.25 }, start: 'medium' },
    feel: { kind: 'choice', simple: true, options: { soft: 'glide', snappy: 'snappy', springy: 'springy' }, start: 'snappy' },
    focus: { kind: 'point', start: 'face' },
    hold: { kind: 'seconds', min: 0.2, max: 4, start: 'words' },
    blur: { kind: 'amount', min: 0, max: 1, start: 0.7 },
    fringe: { kind: 'amount', min: 0, max: 1, start: 0.3 },
    sound: { kind: 'toggle', start: false },
  },
  saved: ['size'], // the choices written into a new effect; the others stay at their start until he changes them
  shutter: [0.3, 0.9], // blur 0 and 1, as a part of one frame: a fast move is never drawn without blur
  // lead: frames before the first word; minHold: after arrival; back: frames of the return; drift: zoom per second while held
  tracks: [{ place: 'camera', to: '$size', motion: '$feel', arrive: 'word.stress', lead: 8, minHold: 24, back: 12, drift: 0.006 }],
  sound: [{ cue: 'soft-hit', at: 'word.stress', level: 0.5 }],
};
