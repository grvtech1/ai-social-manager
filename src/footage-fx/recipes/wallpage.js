// Page on the wall: one passage of a real page as a sheet, taped to the wall behind him. It swings once and hangs still.
export default {
  id: 'wallpage',
  v: 1,
  name: 'Page on the wall',
  pack: 'him',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: ['him', 'page'],
  big: true,
  controls: {
    size: { kind: 'choice', simple: true, options: { small: 660, medium: 780, big: 900 }, start: 'medium' },
    place: { kind: 'choice', simple: true, options: { auto: 'auto', left: 'left', right: 'right', high: 'high' }, start: 'auto' },
    sound: { kind: 'toggle', start: true },
    from: { kind: 'page', max: 200 }, // its own web page and words; left out: the page of the point
  },
  saved: ['size'],
  shutter: [0.3, 0.3],
  // lead: frames before the first word; least/tail: frames on screen at least and after the words; swing: radians once
  tracks: [{ place: 'wall', shape: 'sheet', lead: 4, least: 75, tail: 24, swing: 0.06 }],
  sound: [{ cue: 'soft-hit', at: 'words.start', level: 0.35 }],
};
