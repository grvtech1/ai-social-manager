// App v5: the words of Settings > AI that are new in this look (UI3 slice B2): the card titles, the money words, the "saves at once" marks and the
// plain sentences for what can go wrong. The names and hints of the 32 AI settings, the five AI choices, the free AIs, the price lines and the
// three switches are the older screen's own words (strings settingsA.ai in public/v2/strings/en.settings.js); this file does not copy them.
// Same rules as en.js: simple English, no jargon, no emoji. Pure: no imports. {n} and {model} are filled in by code.
export const ai = Object.freeze({
  fileOnly: 'This is set on the laptop, in a file. It cannot be changed here.', // under a setting the app only lets the laptop's own file change
  cards: Object.freeze({
    free: Object.freeze({ title: 'Free AIs', sub: 'Each one needs its own key, saved under Accounts. The list below says which one does which task.' }),
    tasks: Object.freeze({ title: 'Which AI does each task', sub: 'If the chosen AI is busy, the next free AI runs and the job records which one wrote it.' }),
    spending: Object.freeze({ title: 'Spending limits', sub: 'Paid calls above these limits are refused.' }),
    advanced: Object.freeze({ title: 'Advanced', sub: 'Most people never change these. The Claude settings show only while Claude is the main AI.' }),
  }),
  main: Object.freeze({
    title: 'Main AI',
    sub: 'For everything that has no free AI of its own. Picking another one changes nothing until you press Save.',
    costs: 'Costs money',
    free: 'Free',
    staged: 'Not saved yet. Press Save to use it.',
    loadingList: 'Loading the list of models…',
    notChosen: 'Not chosen', // the first choice of the model list while no model is saved: nothing is shown as chosen that was not
    unknownKey: 'Key not checked',
    newer: 'A newer free model is ready: {model}.',
    useNewer: 'Use it',
  }),
  // The answer at the top: which AI writes his scripts, is it free, does it work (ai.model.js writerOf follows the app's own order).
  answer: Object.freeze({
    free: '{name} writes your scripts. It is free, and its key {works}.',
    paid: '{name} writes your scripts. It costs money for every use, and its key {works}.',
    works: Object.freeze({ live: 'works', saved: 'is saved' }),
    unchecked: '{name} is set to write your scripts. Its key was not checked.',
    spent: '{name} writes your scripts, but it has used up its free calls of today. It goes on tomorrow, or the next free AI helps out.',
    instead: '{main} is the main AI, but the free AI picked for scripts comes first.',
    change: 'Change who writes scripts',
    local: 'The AI on this PC writes your scripts. It is free, and nothing is sent. It must be running when a script is written.',
    none: 'No AI writes your scripts now. The app can only fill in a fixed pattern, in English. It is free, and nothing is sent.',
    stuck: 'No AI can write a script now: none of the free AIs has a key.',
    noKey: 'No AI can write a script now: the main AI has no key.',
    closed: 'No AI can write a script now: your main AI, GitHub Models, is closed. Choose another main AI.',
  }),
  // The chosen AI no longer exists (ai.model.js notesOf).
  closed: Object.freeze({
    order: 'GitHub closed GitHub Models, the only AI in your free order. The app added no other AI in its place. The AI set for each task is still used. Change the free order under More AI settings.',
    main: 'GitHub closed GitHub Models, your main AI. Nothing is sent to it. Choose another main AI.',
  }),
  fold: Object.freeze({ title: 'More AI settings', inside: 'Ask for changes in Edit, the free AIs, who does which task, spending limits' }),
  // The switch "aiEdit.proposals": what he asks for in Edit comes back as a list to tick (src/web/api-editor-propose.js).
  changes: Object.freeze({
    title: 'Ask for changes',
    label: 'Ask for changes in Edit',
    help: 'In Edit you write in your own words what should be different. The app answers with a list of changes: you tick the ones you want, and they go into your draft. One Undo takes them back. No video is made or posted.',
    needsFree: 'Not possible while the AI for editing is the main AI, because that can cost money.',
    savedOn: 'Ask for changes is on. You find it in Edit, under More.',
    savedOff: 'Ask for changes is off.',
    reader: Object.freeze({
      google: 'Google\'s free AI reads your request, the words kept in this edit, matching captions, and a caption you typed for a sentence that still matches, never the picture or the sound.',
      here: 'The AI on this computer reads your words. Nothing is sent.',
      noKey: 'It needs a free Gemini key, and none is saved.',
      billed: 'It does not work now: your Gemini key has billing on, and this uses only free AI.',
      unknown: 'Only Google\'s free AI or the AI on this computer reads your words, as text, never the picture or the sound.',
    }),
  }),
  legs: Object.freeze({ title: 'Free AIs and their keys', empty: 'The state of the keys could not be read, so they are not listed as saved or missing.' }),
  keys: Object.freeze({ line: 'Keys are saved under Accounts.', link: 'Open the AI keys' }),
  // Why AI calls failed (ai.model.js failureLines): one line per service. The classes are the app's own (src/ai/failure-class.js).
  failures: Object.freeze({
    title: 'AI calls that failed',
    line: '{name}: {parts} in {days} days',
    names: Object.freeze({ gemini: 'Gemini', openrouter: 'OpenRouter', groq: 'Groq', cloudflare: 'Cloudflare', anthropic: 'Claude', openai_compatible: 'ChatGPT or your server', local: 'AI on this computer' }),
    many: Object.freeze({
      busy: '{n} busy', limit: '{n} over a limit', limit_day: '{n} over the daily limit', limit_minute: '{n} over the limit per minute', timeout: '{n} too slow', offline: '{n} with no connection',
      bad_answer: '{n} unusable answers', refused: '{n} refused', key: '{n} with a key or account problem', other: '{n} for another reason', unknown: '{n} with no reason stored',
    }),
    one: Object.freeze({ bad_answer: '1 unusable answer' }),
  }),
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
  phone: Object.freeze({ title: 'Main AI', switches: 'Switches', model: 'Model', none: 'Not set' }),
});
