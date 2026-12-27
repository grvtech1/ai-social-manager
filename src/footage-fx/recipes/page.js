// Page close-up: one passage of a real page fills the frame, on the light paper desk. It cuts in on the first word,
// stays long enough to read, and cuts back.
export default {
  id: 'page',
  v: 1,
  name: 'Page close-up',
  pack: 'page',
  hook: 'under',
  starts: 'cut',
  ends: 'cut',
  needs: ['page'],
  big: true,
  controls: {
    tilt: { kind: 'amount', min: 0, max: 1, start: 0.6 },
    push: { kind: 'amount', min: 0, max: 1, start: 0.6 },
    hold: { kind: 'seconds', min: 1.5, max: 8, start: 'words' },
    sound: { kind: 'toggle', start: false },
    from: { kind: 'page', max: 200 }, // its own web page and words; left out: the page of the point
  },
  saved: [],
  shutter: [0.3, 0.3],
  // lead: frames before the first word; least/tail: frames on screen at least and after the last word;
  // lean: radians of tilt at 1; turn: radians it lies askew; push: how much closer it comes over its whole time
  tracks: [{ place: 'page', box: '$box.passage', words: '$box.words', lead: 4, least: 60, tail: 10, lean: 0.12, turn: 0.017, push: 0.065 }],
  sound: [{ cue: 'soft-hit', at: 'words.start', level: 0.3 }],
};
