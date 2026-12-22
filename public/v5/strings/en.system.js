// App v5 (UI3 Settings slice B3): the words of the System group that are new on this screen. The names and hints of the 31 settings are the older
// screens' own (STRINGS.settingsA.system.fields in public/v2/strings/en.settings.js, read by system.words.js); the card titles and lines are the
// older ones too, copied here so the model reads its card words from this file and not from the older strings (test/v5-settings-system-model.test.js
// holds them equal). The model still imports the older field list, and that file loads the older strings for its own messages: none of those words
// are used by the model. Only three things
// are new: the Kaggle line says where the token is saved now (under Accounts) and says "make your videos" where the older one says "render" (the plain-words
// scan of the v5 screens refuses that word), and the one plain line on a card whose buttons live under Operations.
// Same rules as en.js: simple English, no Hinglish, no emoji. Pure: no imports.
export const system = Object.freeze({
  cards: Object.freeze({
    backup: Object.freeze({
      title: 'Backups',
      sub: 'How many backups to keep and when the daily one runs.',
      ops: 'Actions for this are under Operations: back up now, test, restore and delete.',
    }),
    cloud: Object.freeze({
      title: 'Free GPU on Kaggle',
      sub: 'Make your videos on a free Kaggle GPU instead of this PC. Needs the Kaggle token, saved under Accounts.',
      ops: 'Actions for this are under Operations: check the Kaggle connection and see the recent cloud batches.',
    }),
    clips: Object.freeze({ title: 'AI clips', sub: 'Short generated clips made on the Kaggle GPU.' }),
    research: Object.freeze({ title: 'Research and content mix', sub: 'What the channel covers and how often the app looks for ideas.' }),
    reports: Object.freeze({ title: 'Reports', sub: 'When posts are measured and when the weekly report is made.' }),
    riso: Object.freeze({
      title: 'Series (Riso)',
      sub: 'Show the Series page in the menu and enable all Series routes.',
      ops: 'When this is on, its engine actions are under Operations.',
    }),
  }),
  // The errors the other fields do not have. A list that must hold numbers (the older words: "Use numbers only, one on each line."); a number with a
  // fraction (the app's own rule in plain words: "use a whole number"); and the limits of the lists, which are the app's own ({itemsMax} and the like are filled in by code).
  errors: Object.freeze({
    numbers: 'Use numbers only, one on each line.',
    whole: 'Use a whole number.',
    entryRange: 'Each number must be from {entryMin} to {entryMax}.',
    itemsFew: 'Add a number. This list cannot be empty.',
    itemsMany: 'Use at most {itemsMax} numbers.',
    linesMany: 'Use at most {itemsMax} lines.',
    lineLong: 'Each line must be at most {lineMax} characters.',
  }),
});
