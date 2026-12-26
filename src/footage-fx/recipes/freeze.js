// Photo print: on a strong word the picture stops for a moment, he is a cut-out print on his own dimmed wall, then life
// goes on from the exact frame. His voice never stops.
export default {
  id: 'freeze',
  v: 1,
  name: 'Photo print',
  pack: 'him',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: ['him'],
  big: true,
  controls: {
    edge: { kind: 'choice', simple: true, options: { thin: 9, medium: 15, wide: 23 }, start: 'medium' },
    hold: { kind: 'seconds', simple: true, min: 0.6, max: 1.6, start: 1 },
    light: { kind: 'choice', options: { soft: 0.75, medium: 0.68, deep: 0.6 }, start: 'medium' },
    sound: { kind: 'toggle', start: true },
  },
  saved: ['edge', 'hold'],
  shutter: [0.3, 0.3],
  // lead: frames of live picture before the stop, the sharpest of which becomes the print
  tracks: [{ place: 'print', lead: 8 }],
  sound: [{ cue: 'soft-hit', at: 'word.stress', level: 0.5 }],
};
