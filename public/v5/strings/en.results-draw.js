// App v5 Results as a drawing: the bars, the groups, what people asked, time and money. Also the minutes box of Approve.
// Same rules as en.js: simple English, no Hinglish, no emoji. Nothing here says more than the numbers hold. Pure: no imports.
const freeze = Object.freeze;

export const DRAW = freeze({
  title: 'Your videos side by side',
  platform: 'Platform of the drawing',
  number: 'Which number',
  metric: freeze({ views: 'Views', watched: 'Part watched', skipped: 'Skipped' }),
  what: freeze({
    views: 'Views about 3 days after posting, so old and new videos are judged alike. Most views first.',
    watched: 'How much of each video people watched, about 3 days after posting. Most watched first.',
    skipped: 'People who left in the first 3 seconds, about 3 days after posting. Fewest first: fewer is better.',
  }),
  replays: 'Facebook counts replays too, so this can look high.',
  percent: '{n}%',
  usual: 'usual {v}',
  cut: 'The longest bar is cut: {v}.',
  usualWhy: 'The line is the usual value, {v}: the middle of these {n} videos.',
  thin: 'Only {n} videos here, so the usual value can still move a lot.',
  fewOne: 'Only 1 video here. Too few to say what is usual.',
  fewMany: 'Only {n} videos here. Too few to say what is usual.',
  standout: freeze({ views: 'far above the rest', watched: 'held people far longer', skipped: 'far fewer left' }),
  flat: 'No video stands far from the others.',
  more: 'Show {n} more in between',
  empty: 'No number to draw for {platform} yet.',
  unreadOne: '1 video has no number yet from about 3 days after posting.',
  unreadMany: '{n} videos have no number yet from about 3 days after posting.',
  lowOne: '1 video with under 100 views is not drawn: too few views to say.',
  lowMany: '{n} videos with under 100 views are not drawn: too few views to say.',
  saidOne: '{platform}, {metric}: 1 video.',
  saidMany: '{platform}, {metric}: {n} videos.',
});

export const FRESH = freeze({
  line: 'Newest numbers: {list}.',
  one: '{platform} {age}',
  none: 'none yet',
  nothing: 'nothing posted',
  now: 'in the last hour',
  hour: '1 hour ago',
  hours: '{n} hours ago',
  day: '1 day ago',
  days: '{n} days ago',
  failed: 'When the numbers last came could not be read.',
});

export const GROUPS = freeze({
  title: 'Your videos in groups',
  note: '{platform}, {metric}. Change these above the bars.',
  by: freeze({ length: 'By length', series: 'By series', topic: 'By topic', opening: 'By opening' }),
  guess: 'Topic and opening are the app’s guess from the words and can be wrong.',
  why: 'Why people leave',
  one: '1 video',
  many: '{n} videos',
  fewOne: '1 video, too few to say',
  fewMany: '{n} videos, too few to say',
  usual: 'usual {v}',
  none: 'No number to group yet.',
  // A way of grouping with one group only: said in one sentence.
  one1: '1 video: {name}.',
  only: freeze({ length: 'All {n} are {name}.', series: 'All {n} are in “{name}”.', topic: 'All {n} are “{name}”.', opening: 'All {n} open with “{name}”.' }),
  onlyUnknown: freeze({ length: 'The length of these {n} is not known.', series: 'None of the {n} is in a series.',
    topic: 'The app could not tell the kind of any of the {n}.', opening: 'The app could not tell how any of the {n} open.' }),
  unknown: freeze({ length: 'Length not known', series: 'No series', topic: 'Kind not known', opening: 'Opening not known' }),
  length: freeze({ '<30s': 'Under 30 seconds', '30–45s': '30 to 45 seconds', '45s+': '45 seconds or more' }),
});

export const ASKED = freeze({
  title: 'What people asked',
  note: 'Questions in your comments that you have not answered.',
  make: 'Make a video of this',
  saving: 'Saving…',
  saved: 'Saved as a video idea. Give it a day on the Calendar.',
  had: 'Already saved as a video idea.',
  calendar: 'Open the Calendar',
  failed: 'Could not save the video idea: {why} Try again.',
  unknown: 'No answer came, so it may be saved already. Look on the Calendar before you press again.',
  none: 'No open question in your comments.',
  unread: 'The questions could not be read here. They are in Comments.',
  comments: 'Open Comments',
  moreOne: 'Show 1 more question',
  more: 'Show {n} more questions',
  newest: 'Only the newest {n} are here. All of them are in Comments.',
});

export const COST = freeze({
  title: 'Time and money',
  span: 'The last {n} days.',
  time: 'Your time',
  money: 'Money',
  loading: 'Reading…',
  failed: 'Could not read the time and money.',
  retry: 'Try again',
  noVideo: 'You approved no video in this time.',
  noMinutes: 'No minutes written yet. You can write them when you approve a video.',
  minutes: 'About {m} minutes a video.',
  minute: 'About 1 minute a video.',
  timed: 'From {timed} of {all} videos you approved.',
  timedOne: 'From the 1 video you approved.',
  nothing: 'Nothing spent.',
  each: 'About {usd} a video.',
  tiny: 'Under $0.01 a video.',
  shared: '{usd} spent in all, shared over the {n} videos you approved.',
  sharedOne: '{usd} spent in all, and you approved 1 video.',
  spentOnly: '{usd} spent, and no video approved, so there is no cost for one video.',
  // The answer in the closed line.
  aMinutes: '{m} minutes a video',
  aMinute: '1 minute a video',
  aEach: '{usd} a video',
  aNothing: 'nothing spent',
  aSpent: '{usd} spent',
  aUnread: 'could not be read',
});

export const MINUTES = freeze({
  label: 'Minutes this video took you',
  note: 'You can leave this empty. Results shows your time from it.',
  bad: 'Minutes: write a whole number from 1 to 600, or leave the box empty. Nothing was approved.',
});
