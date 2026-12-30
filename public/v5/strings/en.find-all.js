// The search of the top bar (Ctrl K): the names of what it finds, what it says, and the list of the keys that work. Simple English, no dashes.
export const FIND = Object.freeze({
  box: 'Search everything',
  close: 'Close',
  list: 'Search results',
  kind: Object.freeze({ screen: 'Screen', setting: 'Setting', job: 'Automatic job', video: 'Video', all: 'Videos', picture: 'Picture post', file: 'Your file' }),
  looking: 'Looking…',
  none: 'Nothing called "{query}". Try another word.',
  all: 'All videos with “{query}” · {n}',
  lookVideos: 'Enter opens Videos with “{query}”',
  hint: 'Up and Down choose. Enter opens. Type "keys" to see the keys that work.',
  oneResult: '1 result',
  results: '{n} results',
  noResults: 'No results',
  failed: 'Could not read {what}. Close the list and type again.',
  what: Object.freeze({ videos: 'your videos', pictures: 'your picture posts', files: 'your files', settings: 'the settings' }),
  and: ' and ',
  inPlace: 'In Settings, {place}',
  spoken: 'Found by the words in it',
  noName: 'A file with no name',
  untitled: 'No title yet',
  keysTitle: 'Keys that work',
  keysSaid: 'The list of keys is open',
  everyScreen: 'Every screen',
});

/** Other words he may type for a screen. */
export const SCREEN_WORDS = Object.freeze({
  home: 'today start',
  videos: 'my videos list drafts',
  results: 'numbers views stats',
  calendar: 'days week plan schedule',
  pictures: 'picture image posts carousel photo',
  recording: 'record phone video upload add footage camera take takes clip film file',
  settings: 'options setup',
  comments: 'inbox replies',
  ideas: 'find ideas topics news',
  learned: 'rules memory learning',
  files: 'media library uploads recordings music',
  riso: 'paper drawing reel',
});

/** The 13 things the app does by itself (the names of the older Automations page), by their id. */
export const JOBS = Object.freeze({
  research: 'Find ideas',
  scripts: 'Draft scripts',
  imageposts: 'Image post drafts',
  brief: 'Morning plan',
  comments: 'Fetch comments',
  dm: 'Comment to DM',
  numbers: 'Numbers check',
  experiments: 'Check experiments',
  report: 'Weekly report',
  bundle: 'Weekly bundle',
  accounts: 'Sign-in check',
  backup: 'Backup',
  publish: 'Publish at the slot',
});

export const JOB_WAYS = Object.freeze({
  switch: 'Its switch is in Settings',
  button: 'Start it by hand in Settings',
  pause: 'Runs by itself. The pauses are in Settings, under Stop and pause',
  slip: 'Its switch is under the list in Carousel',
});

/** The keys that work, screen by screen. `screen` is a route name; '' is every screen. Each row is read from the screen's own key handler. */
export const KEY_LIST = Object.freeze([
  ['', [['Ctrl K', 'Search'], ['Alt 1, 2, 3, 4, 5', 'Home, Videos, Carousel, Results, Settings'], ['Up and Down', 'Choose a line of the search'], ['Enter', 'Open the chosen line'], ['Escape', 'Close the list or an open question'], ['Tab', 'Go to the next button or box']]],
  ['edit', [['Space', 'Play or stop'], ['Up and Down', 'The sentence before or after'], ['Shift and Left or Right', 'Mark fewer or more words'], ['Ctrl Z', 'Undo'], ['Ctrl Shift Z', 'Redo']]],
  ['make', [['Arrows', 'The shot before or after'], ['Home and End', 'The first or the last shot']]],
  ['record', [['Space or Right', 'The next line'], ['Left', 'The line before'], ['+ and -', 'Bigger or smaller text'], ['R', 'Record'], ['Scrolling text: Space', 'Start or stop'], ['Scrolling text: Up and Down', 'Faster or slower'], ['Scrolling text: M and F', 'Mirror, full screen']]],
  ['plan', [['Watching: Space', 'Play or stop'], ['Watching: Left and Right', 'The shot before or after'], ['Watching: Escape', 'Close']]],
  ['calendar', [['Arrows', 'The day before or after'], ['Page Up and Page Down', 'The week before or after'], ['Home and End', 'The first or last day of the week']]],
  ['comments', [['J or Down', 'The next comment'], ['K or Up', 'The comment before'], ['Enter', 'Press the main button'], ['L', 'Later'], ['I', 'Ignore'], ['U', 'Undo']]],
  ['ideas', [['J or Down', 'The next story'], ['K or Up', 'The story before'], ['Enter', 'Open it'], ['M', 'Make it'], ['L', 'Later']]],
  ['pictures', [['Arrows', 'The slide before or after'], ['Ctrl Z', 'Undo'], ['Ctrl Shift Z or Ctrl Y', 'Redo']]],
  ['settings', [['Ctrl S', 'Save']]],
]);
