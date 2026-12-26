// App v5: the words of Settings > AI that are new in this look (UI3 slice B2): the card titles, the money words, the "saves at once" marks and the
// plain sentences for what can go wrong. The names and hints of the 32 AI settings, the five AI choices, the free AIs, the price lines and the
// three switches are the older screen's own words (strings settingsA.ai in public/v2/strings/en.settings.js); this file does not copy them.
// Same rules as en.js: simple English, no jargon, no emoji. Pure: no imports. {n} and {model} are filled in by code.
export const ai = Object.freeze({
  fileOnly: 'This is set on the laptop, in a file. It cannot be changed here.', // under a setting the app only lets the laptop's own file change
  cards: Object.freeze({
    free: Object.freeze({ title: 'Free AIs', sub: 'These run after the main AI, or when it is busy. Each one needs its own key, saved under Accounts.' }),
    tasks: Object.freeze({ title: 'Which AI does each task', sub: 'If the chosen AI is busy, the next free AI runs and the job records which one wrote it.' }),
    spending: Object.freeze({ title: 'Spending limits', sub: 'Paid calls above these limits are refused.' }),
    advanced: Object.freeze({ title: 'Advanced', sub: 'Most people never change these. The Claude settings show only while Claude is the main AI.' }),
  }),
  main: Object.freeze({
    title: 'Main AI',
    sub: 'This AI writes your scripts. The list of models comes from your own key. Picking one changes nothing until you press Save.',
    money: 'ChatGPT and Claude cost money for every use. Gemini costs money unless your key is on the free plan. The AI on this PC and "No AI" are free.',
    costs: 'Costs money',
    free: 'Free',
    staged: 'Not saved yet. Press Save to use it.',
    loadingList: 'Loading the list of models…',
    notChosen: 'Not chosen', // the first choice of the model list while no model is saved: nothing is shown as chosen that was not
    unknownKey: 'Key not checked',
    newer: 'A newer free model is ready: {model}.',
    useNewer: 'Use it',
  }),
  legs: Object.freeze({ title: 'Free AIs and their keys', empty: 'The state of the keys could not be read, so they are not listed as saved or missing.' }),
  keys: Object.freeze({ line: 'Keys are saved under Accounts.', link: 'Open the AI keys' }),
  instant: Object.freeze({
    mark: 'Saves as soon as you switch it. No Save needed.',
    saving: 'Your changes are being saved. Switches work again when that is done.',
    switching: 'A switch is being saved. Press Save again in a moment.',
  }),
  reload: 'Reload page', // for a page that is out of date: trying again would meet the same refusal
  pause: 'The main AI ({model}) is skipped for now, so scripts use a free AI. The app tries again by itself, or at once when you save a new key.',
  warn: Object.freeze({
    none: 'The free AIs are on, but no key is saved. Add a Gemini, OpenRouter, Groq or Cloudflare key, or they cannot work.',
    public_only: 'Only a Groq or Cloudflare key is saved. They do public work only. Add a Gemini or OpenRouter key for private work such as comments and your own requests.',
  }),
  errors: Object.freeze({
    listFailed: 'The list of models could not be loaded. The main AI was not changed.',
    noModels: 'No models were listed for this AI, so the main AI was not changed.',
    laptop: 'Only on the laptop. Nothing was changed.',
    stale: 'This page is out of date. Reload it, then try again.',
    offline: 'The app did not answer. What is shown is what the app reports now.',
    other: 'The app did not accept this change. What is shown is what the app reports now.',
    unread: 'The change may have gone through, but the page could not read the new setting. Reload the page to see it.',
    differs: 'The app did not keep this change. What is shown is what the app reports now.',
  }),
  said: Object.freeze({ refreshed: 'The list of models is up to date.' }),
  phone: Object.freeze({ title: 'Main AI', model: 'Model', none: 'Not set' }),
});
