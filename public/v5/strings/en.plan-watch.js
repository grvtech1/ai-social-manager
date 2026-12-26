// UI3 "Before the voice is made": the words of the picture plan screen (Watch the plan, Say what to change, Quick video), and how the app names the Kaggle time of AI clips
// (core/kaggle-words.js: the same on Make and on the plan). Simple English. Data only, no imports. {n} {count} {at} {total} are filled by the views.
export const CLIPS = Object.freeze({
  cost: 'That is about {m}.',
  left: 'You have about {left} left this week.',
  leftUnknown: 'The app does not know how much of your Kaggle week is left.',
  used: 'Your Kaggle hours of this week are used.',
  short: 'That may not be enough.',
});

// one box for what he wants changed, and what became of it ({n} = the scenes, {text} = his own words, {reply} = the AI's)
export const SAY = Object.freeze({
  title: 'Say what to change',
  example: 'For example: scene 3 full screen',
  send: 'Change the plan',
  okEnds: 'A change ends your OK on this plan.',
  what: 'It changes pictures, never your words.',
  // who reads an order that the app cannot read by itself
  reads: Object.freeze({
    google: 'Simple orders stay on this laptop. Others go to Google\'s free AI with your script.',
    local: 'Everything stays on this laptop.',
    main: 'Simple orders stay on this laptop. Others go with your script to the main AI of your Settings, which can cost money.',
    none: 'No AI is set up for this, so say it simply: the scene, then "full screen", "half screen", "only my face" or "again".',
  }),
  empty: 'Write what to change first.',
  busy: 'Working on it: "{text}"',
  doneOne: 'Scene {n} is changed. Look at it, then give your OK.',
  doneMany: 'Scenes {n} are changed. Look at them, then give your OK.',
  doneOther: 'Done. Look at the plan, then give your OK.',
  some: 'The rest of it was not possible.',
  same: 'It was like that already, so nothing changed.',
  none: 'Nothing was changed. To change a scene by hand, press it.',
  ai: 'The AI says: "{reply}"',
  draft: 'It is in your edit now, not in this plan.',
  proposal: 'Suggestions are being prepared in Edit. Nothing changes before you tick one.',
  edit: 'Open Edit',
  noAi: 'The app could not read this by itself, and no AI is set up to read it. Say it like "scene 3 full screen", "scene 2 only my face" or "scene 4 again".',
  moved: 'The plan changed while this was being made, so your change was left out. Send it again.',
  stopped: 'It stopped.',
  jobs: 'See the list of jobs',
  refused: 'The app did not take this. Look at the plan, then try again.',
  lost: 'The app did not answer. Look at the plan before you press again.',
});

// the quick video: the real thing in a small picture, with the voice
export const QUICK = Object.freeze({
  title: 'Quick video',
  what: 'The real video in a small picture, with its voice. It is made on this laptop in a few minutes, costs nothing and changes nothing.',
  make: 'Make a quick video',
  see: 'Quick video', // the way there from Watch the plan
  making: 'It is being made. You can leave this page. Until it is there, the plan cannot be changed or approved.',
  ready: 'Made of the plan as it is now.',
  old: 'Made of an earlier version. The plan may have changed since.',
  renew: 'Make it again',
  stopped: 'It stopped, so there is no new quick video.',
  jobs: 'See the list of jobs',
  again: 'Try again',
});

export const WATCH = Object.freeze({
  open: 'Watch the plan',
  close: 'Back to the plan',
  play: 'Play',
  pause: 'Pause',
  again: 'Play again',
  next: 'Next scene',
  restart: 'Start again',
  change: 'Change this scene',
  // where the times and the sound come from
  guess: 'There is no voice yet, so the times are a guess from your words.',
  older: 'The voice speaks older words, so it is not played. The times are a guess.',
  voice: 'This is the voice of your video, at its own times.',
  silent: 'The voice could not be played, so the pictures go on without it.',
  less: 'Less motion is on: each press shows the next scene.',
  clock: '{at} of {total}',
  clockGuess: '{at} of about {total}',
  scene: 'Scene {n} of {count}',
  sceneAt: 'Scene {n}, at {at}',
  prints: 'Every scene. Press one to go there.',
  keys: 'Space stops and starts it. The arrow keys go to the scene before or after.',
});
