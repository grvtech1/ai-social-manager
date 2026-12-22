// App v5 (UI3 Settings slice B3): the words of the System group that are new on this screen. The names and hints of the 31 settings are the older
// screens' own (STRINGS.settingsA.system.fields in public/v2/strings/en.settings.js, read by system.words.js); the card titles and lines are the
// older ones too, copied here so the model stays free of the older strings (test/v5-settings-system-model.test.js holds them equal). Only three things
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
  // The one error the other fields do not have: a list that must hold numbers (the older words: "Use numbers only, one on each line.").
  errors: Object.freeze({ numbers: 'Use numbers only, one on each line.' }),
});
