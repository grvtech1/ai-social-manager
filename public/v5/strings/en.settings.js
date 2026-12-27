// App v5: the Settings screen words (UI3 parity, slice A: the Reel engine and sound, Brand and look, Voice and video and Publishing rules
// settings). Kept apart from en.js to keep that file under 800 lines. The names and hints of each setting are the older screens' own words
// (STRINGS.settingsB in public/v2/strings/en.settings.js); only the frame of the page is written here.
// Same rules as en.js: simple English, no Hinglish, no emoji. Pure: no imports. {n} is filled in by code.
export const settings = Object.freeze({
  title: 'Settings',
  link: 'Settings', // the top bar link
  sectionsLabel: 'Settings sections',
  jumpsLabel: 'Parts of this section',
  /** Names that replace the older look's, and the parts of a live section (its headings are drawn by its own file). */
  titles: Object.freeze({ 'brand-memory': 'Notes for the AI' }),
  jumps: Object.freeze({ accounts: Object.freeze([['acc-h-youtube', 'YouTube'], ['acc-h-instagram', 'Instagram'], ['acc-h-facebook', 'Facebook'], ['acc-h-phone', 'Phone'], ['acc-h-telegram', 'Telegram'], ['acc-h-keys', 'Keys']]) }),
  start: 'Often changed', // the first card of the drawer: the page as it opens
  back: 'All settings', // on a phone an open section fills the page: this leads back to the drawer
  drawer: Object.freeze({ videos: 'Your videos', posting: 'Posting', app: 'Behind the app' }),
  groups: Object.freeze({ brand: 'Look and captions', voice: 'Voice and sound', 'reel-engine': '3D and paper reels', personal: 'Your voice and photo', accounts: 'Accounts', rules: 'Posting rules', safety: 'Stop and pause', ai: 'AI', system: 'Cloud and research', operations: 'Backups and repairs' }),
  // The second line of each card: what is inside, in the words he looks for.
  inside: Object.freeze({
    brand: 'Colours, captions, length, presenter',
    voice: 'Voice, sound effects, recordings',
    'reel-engine': 'The two drawn kinds of reel',
    personal: 'Your own clip, your photo',
    accounts: 'YouTube, Instagram, Facebook, keys',
    rules: 'Time, places, comments',
    safety: 'Stop all posting at once',
    ai: 'Who writes, and what it may cost',
    system: 'Kaggle, topics, reports, backup times',
    operations: 'What runs now, backups, clean-up',
  }),
  // Only a section that does not wait for Save says so. In the others the bar at the bottom says it, when there is something to save.
  about: Object.freeze({
    safety: 'A switch here works at once. The emergency stop asks first.',
    ai: 'Three switches here work at once. Everything else waits for Save.',
    accounts: 'Each button works at once. Disconnecting or removing something asks first.',
    personal: 'A change here asks first, and then works at once.',
  }),
  more: 'More options ({n})',
  allVideos: 'This changes it for all your videos.', // under the switches that act on every video
  notSet: 'Not set', // a colour with no saved value: nothing is sent until one is picked
  autoOnly: 'These rules work only when "How videos go out" is set to "Post by itself".',
  autoOpen: 'Open that setting',
  on: 'On',
  off: 'Off',
  phoneLine: 'Change this at the laptop',
  loading: 'Loading your settings…',
  loadFailed: 'Your settings did not load. Try again.',
  retry: 'Try again',
  olderTitle: 'Older screens',
  olderHelp: 'They are still there if you want to compare.',
  olderLink: 'Open the older screens',
  leave: 'You have changes that are not saved. If you leave now they are lost. Leave anyway?',
  dropTyped: 'What you typed or picked here is not saved. If you open another setting it is lost. Open it anyway?', // a token, a key or voice words, before a search result leaves their group
  bar: Object.freeze({
    region: 'Unsaved changes',
    elsewhere: Object.freeze({ one: '1 change in another section is not saved yet.', other: '{n} changes in another section are not saved yet.' }),
    goThere: 'Go there',
    unsaved: Object.freeze({ one: '{n} change not saved', other: '{n} changes not saved' }),
    save: 'Save',
    discard: Object.freeze({ one: 'Undo it', other: 'Undo them' }),
    keys: 'or press Ctrl+S', // shown only where there is a keyboard
  }),
  // The line beside the page's name: what is true now, and what waits for him.
  now: Object.freeze({
    names: Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' }),
    stopped: 'Posting is stopped.',
    paused: 'Paused: {list}.',
    signIn: '{name} needs you to sign in again.',
    soon: 'The {name} sign-in ends soon.',
    good: 'Nothing is stopped, and your sign-ins work.',
    running: 'Nothing is stopped or paused.',
    openStop: 'Open Stop and pause',
    openAccount: 'Open {name}',
  }),
  // A choice that cannot work yet: what is missing, and the way to it.
  sample: Object.freeze({
    title: 'How it will look, roughly',
    words: 'Three free tools for your notes today and all of next week',
    moves: 'Word by word moves, so a still picture cannot show it.',
  }),
  colours: Object.freeze({
    hook: Object.freeze(['3 FREE', 'AI TOOLS']),
    post: Object.freeze(['3 free', 'AI tools', 'to try']),
    video: 'In a video',
    picture: 'On a picture post',
  }),
  firstEdit: 'From all my takes: the app makes a first edit from all your takes and asks you where it is not sure.',
  firstEditAlways: 'Edit your recording always works this way. This choice is for recordings you added before, or in the older look.',
  // Who reads his words for the first edit (needs.page.js readerOf): the reader that is saved, not one that is only chosen.
  reader: Object.freeze({
    google: 'The words of your recording go to Google\'s free AI as text, never the picture or the sound.',
    here: 'The AI on this computer reads your words. Nothing is sent.',
    none: 'The app uses simple rules. Nothing is sent.',
    unknown: 'If Google is your free AI, the words of your recording go to it as text, never the picture or the sound.',
  }),
  needs: Object.freeze({
    kaggle: 'This needs a Kaggle token, and none is saved.',
    voice: 'This voice needs its key, and none is saved.',
    add: 'Add it',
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
