// App v5 (UI3 upload): the words of the cover options on the Post screen (the older Cover tab's fields, in simple English). Pure: no imports.
export const coverOptions = Object.freeze({
  summary: 'More cover options',
  line: 'Cover words',
  lineHelp: 'Two to five words. Put stars around the one word to colour, like ChatGPT *MISSED* it?',
  badge: 'Badge (optional)',
  badgeHelp: 'Up to 14 letters, like 1 FIX or 3 CHECKS',
  prop: 'Topic picture',
  frames: 'Frames to try',
  looks: 'Looks',
  same: 'Use the same frames as the latest covers. Only the words, badge or picture change, and it takes a few seconds.',
  make: 'Make covers',
  making: 'Making covers...',
  slowHelp: 'New frames from your clip take a few minutes on this PC.',
  needLine: 'Write the words for the cover first.',
  needLook: 'Pick at least one look.',
  badgeLong: 'The badge can have up to 14 letters.',
  framesBad: 'Choose 2, 3 or 4 frames.',
  looksNames: Object.freeze({ pro: 'Pro: clean, topic colour', blast: 'Blast: rays, yellow word, red ring', depth: 'Depth: big word behind you' }),
  props: Object.freeze([
    { value: '', label: 'None' }, { value: 'chat', label: 'Chat window' }, { value: 'card', label: 'Bank card' }, { value: 'paper', label: 'Paper: FAKE' },
    { value: 'robot', label: 'AI robot' }, { value: 'phone', label: 'Phone' }, { value: 'money', label: 'Rupee coins' }, { value: 'lock', label: 'Padlock' },
  ]),
});
