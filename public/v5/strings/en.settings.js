// App v5: the Settings screen words (UI3 parity, slice A: the Reel engine and sound, Brand and look, Voice and video and Publishing rules
// settings). Kept apart from en.js to keep that file under 800 lines. The names and hints of each setting are the older screens' own words
// (STRINGS.settingsB in public/v2/strings/en.settings.js); only the frame of the page is written here.
// Same rules as en.js: simple English, no Hinglish, no emoji. Pure: no imports. {n} is filled in by code.
export const settings = Object.freeze({
  title: 'Settings',
  link: 'Settings', // the top bar link
  intro: 'Change how your videos are made and where they go. A change counts only after you press Save.',
  sectionsLabel: 'Settings sections',
  groups: Object.freeze({ safety: 'Safety', 'reel-engine': 'Reel engine and sound', brand: 'Brand and look', voice: 'Voice and video', ai: 'AI', accounts: 'Accounts', personal: 'Personalization', system: 'System', operations: 'Operations', rules: 'Publishing rules' }),
  about: Object.freeze({
    safety: 'Stop all posting, pause parts of the app, and see what is running. These act at once: there is no Save.',
    'reel-engine': 'The 3D reel engine, sound effects and cuts.',
    brand: 'Who you are on screen: your name, colours, card styles, presenter and the notes the AI keeps in mind.',
    voice: 'How your videos sound and look when they are made: the voice, the captions, the video and your recordings.',
    ai: 'Which AI writes for you, what it may spend, which free AIs help and what each job uses. Three switches here save as soon as you flip them.',
    accounts: 'Connect YouTube, Instagram and Facebook, turn Facebook posting on or off, set up your phone and Telegram, and keep your keys. Each change happens when you press its button.',
    personal: 'Your voice sample, your own voice clip, your presenter photo and your brand memory. Every button here acts at once and asks first: there is no Save bar for it. Nothing here changes a video that is already made.',
    system: 'Backups, the free Kaggle GPU, AI clips, research and reports, and the Series switch. Jobs, health, costs and the buttons that back up and restore are under Operations.',
    operations: 'Jobs, health, costs, cloud accounts, data and logs, backups and clean-up. Each card reads on its own and has its own Refresh, which only reads. Anything that changes something asks first and says what it touches.',
    rules: 'When and where videos go out, what the app may do by itself, and how it treats comments.',
  }),
  more: 'More options ({n})',
  allVideos: 'This changes it for all your videos.', // under the switches that act on every video
  notSet: 'Not set', // a colour with no saved value: nothing is sent until one is picked
  // Our own words for the older note on the automatic rules: this screen has cards, not tabs.
  autoOnly: 'These rules apply only when "How videos go out" is set to "Post by itself" (in the card called When and where).',
  on: 'On',
  off: 'Off',
  saveHint: 'Press Ctrl+S to save your changes.',
  phoneLine: 'Change this at the laptop',
  loading: 'Loading your settings…',
  loadFailed: 'Your settings did not load. Try again.',
  retry: 'Try again',
  olderTitle: 'Older screens',
  olderHelp: 'The older screens are still there if you want to compare.',
  olderLink: 'Open the older screens',
  leave: 'You have changes that are not saved. If you leave now they are lost. Leave anyway?',
  dropTyped: 'What you typed or picked here is not saved. If you open another setting it is lost. Open it anyway?', // a token, a key or voice words, before a search result leaves their group
  bar: Object.freeze({
    region: 'Unsaved changes',
    unsaved: Object.freeze({ one: '{n} unsaved change', other: '{n} unsaved changes' }),
    save: Object.freeze({ one: 'Save {n} change', other: 'Save {n} changes' }),
    discard: 'Discard',
  }),
  // What the server's refusals say here, in plain words (the server's own sentence for these two names a file).
  refusal: Object.freeze({
    laptop: 'Change this at the laptop.',
    local: 'This setting can only be changed on the laptop itself, outside this page.',
    other: 'The app did not accept this change.',
    stale: 'This page is out of date. Reload it, then save again.',
    more: 'And {n} more.',
  }),
});
