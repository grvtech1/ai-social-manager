// Every word the v2 shell says, in plain English, in one place (simple English, sentence case; plan section 9 rule 9).
// Hinglish belongs to scripts and captions, never to the interface: test/no-hinglish-ui.test.js walks this file with no allowlist.
// Pure: no DOM, no imports.

const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};

export const STRINGS = deepFreeze({
  app: { name: 'AI PopUp' },
  // Names in the rail and the bottom bar (plan 2.1). One name everywhere.
  nav: {
    today: 'Today',
    videos: 'Videos',
    ideas: 'Ideas',
    inbox: 'Inbox',
    calendar: 'Calendar',
    posts: 'Image posts',
    stats: 'Stats',
    automations: 'Automations',
    media: 'Media library',
    settings: 'Settings',
    more: 'More',
    moreTitle: 'More pages',
  },
  // The browser tab names the page, as the menu does.
  titles: {
    today: 'Today',
    videos: 'Videos',
    edit: 'Edit video',
    ideas: 'Ideas',
    inbox: 'Inbox',
    calendar: 'Calendar',
    posts: 'Image posts',
    stats: 'Stats',
    automations: 'Automations',
    media: 'Media library',
    settings: 'Settings',
  },
  // The system pill (it opens Automations): what the app is doing, in words (colour never tells it alone).
  system: {
    running: { text: 'Running', label: 'Background work: running. Open Automations' },
    paused: { text: 'Paused', label: 'Background work: paused. Open Automations' },
    stopped: { text: 'Stopped', label: 'Background work: publishing is stopped. Open Automations' },
  },
  theme: { auto: 'Auto', dark: 'Dark', light: 'Light', autoHint: 'follows this device', prefix: 'Theme', change: 'Change theme' },
  // R4-V2 P3-B3: the page bar, the badges, the backup line, the command bar and the keys sheet. {n} and {name} are filled in by code.
  shell: {
    search: 'Search', searchLabel: 'Search or do anything', topSearch: 'Search and actions', newVideo: 'New video',
    keysLabel: 'Keyboard shortcuts', keysHelp: 'Keyboard help', themeLabel: 'Change theme', themeSaid: 'Theme: {name}',
    loadFailed: 'This did not load. Reload the page to try again.',
  },
  backup: { ok: 'Backup OK at {time}', okNoTime: 'Backup OK', failed: 'Last backup failed', none: 'No backup yet' },
  counts: {
    problems: { one: '{n} problem on Today', other: '{n} problems on Today' },
    videos: { one: '{n} video needs you', other: '{n} videos need you' },
    inbox: { one: '{n} comment is waiting', other: '{n} comments are waiting' },
    posts: { one: '{n} image post needs you', other: '{n} image posts need you' },
  },
  command: {
    title: 'Search or do anything', inputLabel: 'Search pages, videos and actions', singleKeysOff: 'Turn single-key shortcuts off', singleKeysOn: 'Turn single-key shortcuts on', placeholder: 'Type a page, a video or an action', list: 'Results', close: 'Close',
    hint: 'Use the up and down arrows, then press Enter.',
    groups: { do: 'Do', go: 'Go to', settings: 'Settings', videos: 'Open video' },
    results: { one: '{n} result', other: '{n} results', none: 'No results' },
    settingsNames: { accounts: 'Accounts', brand: 'Brand and look', voice: 'Voice and video', ai: 'AI and keys', rules: 'Publishing rules', system: 'System' },
    videosFailed: 'Videos could not be searched. Pages and actions still work.', untitled: 'Untitled video',
  },
  keys: {
    title: 'Keyboard shortcuts', close: 'Close', singleKeys: 'Single-key shortcuts', singleKeysHint: 'Turn this off to stop letter keys such as N and G from doing anything. Ctrl+K and Esc always work.', singleKeysOnSaid: 'Single-key shortcuts are on', singleKeysOffSaid: 'Single-key shortcuts are off', then: 'then', or: 'or', keyHeading: 'Keys', doesHeading: 'What it does', whereHeading: 'Where',
    scopes: { global: 'Everywhere', lists: 'In lists', triage: 'Inbox and Ideas', tabs: 'In tabs', dialog: 'In dialogs' },
    rows: {
      search: 'Search or do anything', goToday: 'Go to Today', goVideos: 'Go to Videos', goIdeas: 'Go to Ideas', goInbox: 'Go to Inbox', goStats: 'Go to Stats',
      newVideo: 'New video', keys: 'Show this list', next: 'Next item', previous: 'Previous item', keep: 'Keep or send', later: 'Later', drop: 'Drop', edit: 'Edit', undo: 'Undo',
      tabs: 'Move between tabs', close: 'Close the dialog',
    },
  },
  errors: {
    page: 'Could not load this page.',
    pageNext: 'Reload the page to try again. If it keeps happening, open Today.',
    settings: 'Settings did not load. Reload the page to try again.',
    viewName: 'That is not a plain view name',
  },
  // R4-V2 P6-B3: the Ideas page. {n}, {done}, {left}, {why} are filled in by code.
  ideas: {
    title: 'Ideas', strip: 'Ideas · picked for you', loadFailed: 'Ideas did not load. Try again.', retry: 'Try again', loading: 'Loading ideas…',
    summary: { some: { one: '{n} idea to sort.', other: '{n} ideas to sort.' }, capped: '{n} or more ideas to sort.', hint: 'Start sends one to writing. Later moves it to the back. Drop removes it.', none: 'Nothing to sort.' },
    writing: { one: '{n} video is being written.', other: '{n} videos are being written.', link: 'See them' },
    actions: { own: 'Start your own video', research: 'Find new ideas', researchQueued: 'Looking for new ideas. Come back in a minute.', researchFailed: 'Could not start the search for ideas: {why}' },
    queue: { label: 'Ideas waiting', progress: '{done} done this session', left: '{left} left', leftCapped: '{left} or more left', progressLabel: '{done} done, {left} left', progressLabelCapped: '{done} done, {left} or more left', more: 'And {n} more in the queue' },
    focus: {
      region: 'The open idea', sources: { one: '{n} source', other: '{n} sources' }, big: 'Big story', timeSensitive: 'Time-sensitive',
      few: 'Only {n} sources so far. The script will mark anything that is not confirmed.', none: 'No source yet. The script will mark anything that is not confirmed.', sourcesLabel: 'Where it comes from', open: 'Open the story',
      kinds: { news: 'AI news', tool: 'AI tool', howto: 'How-to', gadget: 'Gadget', security: 'Security', other: 'Idea' },
      takeaway: 'The point of the video',
    },
    facts: { summary: 'Check the facts before you start', loading: 'Checking the sources…', failed: 'The facts did not load: {why}', disputed: 'The sources disagree: {context}: {values}. Say this instead: {useInstead}', none: 'No fact is confirmed by 2 independent sources, so the script will use advice only.', refused: 'Not used: {url}. {reason}' },
    buttons: { start: 'Start video', later: 'Later', drop: 'Drop' },
    toasts: {
      started: 'Started. The script is being written.', startedPaused: 'Started. The script waits until background work resumes.', dropped: 'Idea dropped.',
      droppedAnnounce: 'Idea dropped. Undo is available.', undo: 'Undo', undone: 'Undone. The idea is back in the queue.', later: 'Moved to the back of the queue.',
      startFailed: 'Could not start this video: {why}', dropFailed: 'Could not drop this idea: {why}',
    },
    empty: { title: 'No more ideas today', body: 'Find new ideas, or start one of your own.' },
    own: {
      title: 'Start a video', label: 'What is the video about?', hint: 'One sentence, 5 to 120 characters.', submit: 'Start video', cancel: 'Cancel', close: 'Close',
      errors: { empty: 'Write what the video is about.', short: 'Write at least 5 characters.', long: 'Keep it to 120 characters or less.' }, failed: 'Could not start the video: {why}',
    },
  },
  // R4-V2 P6-B3: the Stats page. Every number on it comes with its own n; a hint is never called a rule.
  stats: {
    title: 'Stats', strip: 'Stats · numbers from the platforms', loadFailed: 'Stats did not load. Try again.', retry: 'Try again', loading: 'Loading numbers…',
    tabsLabel: 'Stats sections', tabs: { week: 'This week', videos: 'All videos', learning: 'Learning', more: 'Check-ins and imports' },
    summary: { some: '{with} of {n} published videos have numbers.', dueOne: '{n} check-in is due.', dueMany: '{n} check-ins are due.', empty: 'No video has been published from the app yet.' },
    empty: { title: 'No numbers yet', body: 'Numbers show up about a day after a video goes live. A lesson needs at least 3 videos of one kind.', action: 'See videos' },
    week: {
      lessonTitle: 'This week’s lesson', bestTitle: 'Best in the last 7 days', viewsLabel: '{platform} views so far', open: 'Open the video', daysAgo: { one: 'Posted {n} day ago', other: 'Posted {n} days ago' }, today: 'Posted today',
      none: 'No video from the last 7 days has numbers yet.', basis: 'Ranked on YouTube first, then Instagram, then Facebook. The platforms count views in their own ways, so they are never added together.', videosLabel: 'Videos in the last 7 days',
    },
    lesson: {
      none: 'Too few videos per kind to compare yet (n {n} with YouTube numbers).',
      pair: '{a}: median {am} YouTube views (n {an}). {b}: median {bm} (n {bn}).',
      hint: 'The middle halves of the two kinds overlap, or there are few videos, so this is a hint, not a rule. Try the leading kind again and check.',
      gap: 'The gap is bigger than the usual spread. Lean into the leading kind, and keep checking.',
      from: 'From {n} of {all} published videos.', leftOut: 'Kinds with fewer than {min} videos are left out.', swing: 'Small numbers swing a lot; one viral video can pull the typical number up.',
    },
    show: { label: 'Show as', charts: 'Charts', table: 'Table' },
    chart: {
      youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', panel: '{platform} · median {median} (n {n})', median: 'median {median}', n: 'n {n}',
      noNumber: 'no number', noNumbersYet: 'no numbers yet', none: 'No video has numbers yet.',
      barsHeading: 'Views of the newest {count} videos', barsNote: 'Same scale in both panels. The dashed line is the median of each panel. A dashed box means the number is missing, with the reason.',
      barsTitle: 'Views of the newest {count} videos with numbers', barsDesc: 'Two panels on the same scale, YouTube and Instagram. The dashed line is the median of each panel. A dashed box means the number is missing. The table view lists every number.',
      stripHeading: 'Which kind of video works', stripNote: 'YouTube views, {n} videos. One dot per video. With fewer than 10 videos in a kind, treat its median as a rough guide.',
      stripTitle: 'YouTube views by kind of video', stripDesc: 'One dot per video. The dark tick is the median. The pale band is the middle half of the videos, shown when a kind has 4 or more. The table view lists every number.',
    },
    table: { short: { days: 'Days', youtube: 'YT', instagram: 'IG', facebook: 'FB' }, heading: 'All {n} published videos', caption: 'Every published video and its views so far', video: 'Video', who: 'Who speaks', days: 'Days', youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' },
    missing: { failed: 'failed', notPosted: 'not posted', under24: 'under 24 h', notIn: 'not in yet', unknown: 'unknown' },
    more: { loading: 'Loading…', failed: 'This part did not load: {why}' },
  },
});
