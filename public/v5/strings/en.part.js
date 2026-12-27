// App v5: "Play a part" under his video on the Edit screen: from which sentence to which, then that part alone. Simple English, no dash characters, no emoji.
// Pure: no imports. {from}, {to}, {s}, {quote} are filled in by code.
export const PART = Object.freeze({
  open: 'Play a part',
  first: 'Press the first sentence of the part in your text.',
  last: 'From “{quote}”. Now press the last sentence.',
  out: 'That sentence is not in your video. Press another one.',
  cancel: 'Cancel',
  chosen: '{from} to {to}, {s} seconds',
  play: 'Play this part',
  stop: 'Stop',
  clear: 'Clear',
  changed: 'Play what changed',
  // a section of the real video ("Preview this section") is shorter than the words he chose
  over: 'A section is 10 seconds at most, so it ends before your part does.',
});
