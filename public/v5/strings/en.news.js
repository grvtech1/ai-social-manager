// "New since version 4: 1 sentence less, 1 caption changed." on Check, above the video (features/review/news.model.js). Simple English. Pure: no imports.
export const NEWS = Object.freeze({
  line: 'New since version {n}: {what}.',
  sentences: Object.freeze({ one: '1 sentence', many: '{n} sentences' }),
  cuts: Object.freeze({ one: '1 cut', many: '{n} cuts' }),
  captions: Object.freeze({ one: '1 caption', many: '{n} captions' }),
  effects: Object.freeze({ one: '1 effect', many: '{n} effects' }),
  clips: Object.freeze({ one: '1 clip or picture', many: '{n} clips or pictures' }),
  more: '{what} more',
  less: '{what} less',
  changed: '{what} changed',
});
