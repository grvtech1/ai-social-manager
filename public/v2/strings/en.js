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
  // R4-V2 P4-B1: the Today page (public/v2/features/today). {placeholders} are filled in by code; the video title is passed as data, never glued in.
  today: {
    title: 'Today',
    hero: {
      stopped: { marker: 'Publishing stopped', title: 'Release publishing first.', accent: 'publishing', context: 'Nothing goes out until you release it. Scheduled videos keep their time.', button: 'Release publishing' },
      account: { marker: 'Your turn', title: 'Connect an account first.', accent: 'account', context: '{video} is ready, but no account is connected for {platforms}.', button: 'Connect an account' },
      ready: { marker: 'Your turn', title: 'Publish the ready video.', accent: 'ready', context: '{video} is approved.', more: '{n} more are ready too.', button: 'Publish or schedule…', open: 'Open the video' },
      review: { marker: 'Your turn', title: 'Review the next video.', accent: 'next', context: '{video} is ready to watch.', more: '{n} more wait for a review.', button: 'Review' },
      record: { marker: 'Your turn', title: 'Record the next one.', accent: 'next', context: '{video} has its script and waits for your recording.', more: '{n} more wait for a recording.', button: 'Open the video' },
      none: { marker: 'All caught up', title: 'Nothing needs you right now.', accent: 'you', context: 'The app is quiet. Start a video if you have a topic.', contextProblems: 'Nothing waits for a review or a recording, but the app has problems. They are listed above.', button: 'Start a video', poster: 'Your next video', posterHook: 'Your *next* video' },
    },
    facts: {
      failed: { one: '{n} check failed', other: '{n} checks failed' },
      warned: { one: '{n} warning accepted', other: '{n} warnings accepted' },
      passed: 'All checks passed',
      length: '{s} s',
    },
    day: { problems: { one: '{n} problem', other: '{n} problems' } },
    jobs: { running: { one: '{n} job is running.', other: '{n} jobs are running.' }, failed: { one: '{n} job failed in the last 24 hours.', other: '{n} jobs failed in the last 24 hours.' } },
    record: { title: 'Ready to record', waiting: 'Waiting for your recording', open: 'Open', more: 'and {n} more', all: 'See all' },
    working: { title: 'Videos in progress', all: 'All videos', empty: 'The app is not making a video right now.' },
    plan: { title: 'Today’s plan', open: 'Open' },
    mine: { title: 'My videos', numbers: 'Numbers', empty: 'Videos you posted show up here.', posted: 'Posted {date}', added: 'Added {date}', noViews: 'no numbers yet' },
    uploads: { open: 'Opening the video that needs a fix.' },
    retry: 'Try again', openSystem: 'Open System',
    loadFailed: 'Today could not be loaded. The app may be restarting. Nothing is lost: your videos, drafts and schedule are saved on this PC.',
    done: { published: 'Done. The video is going out.', scheduled: 'Scheduled.', released: 'Publishing is released.', resumed: 'Background work is running again.', failed: 'That did not work. Try again, or open System.' },
  },
  // R4-V2 P4-B2: the Videos pages (list, one video, schedule). {n}, {stage}, {title} and the like are filled in by code.
  videos: {
    title: 'Your videos', accent: 'videos', stripLoading: 'Videos',
    strip: { one: 'Videos · {n} video in total', other: 'Videos · {n} videos in total' },
    toolbar: { searchLabel: 'Search videos', searchPlaceholder: 'Search by title', viewLabel: 'View', byStage: 'By stage', schedule: 'Schedule' },
    found: { one: '{n} video found', other: '{n} videos found' },
    noMatch: 'No video matches "{q}".', clearSearch: 'Clear search',
    groups: { needs: 'Needs you', working: 'App is working', scheduled: 'Scheduled', live: 'Live, newest first' },
    filter: { showing: 'Showing {stage} · {n}', showAll: 'Show all', none: 'No videos in {stage} right now.', ideas: { one: '{n} idea waits in Ideas, not here.', other: '{n} ideas wait in Ideas, not here.' }, openIdeas: 'Open Ideas' },
    more: {
      live: { one: '{n} more live video', other: '{n} more live videos' }, showAllLive: 'Show all {total}',
      record: { one: '{n} more waits for your recording', other: '{n} more wait for your recording' }, showThem: 'Show them',
    },
    empty: { title: 'Your first video starts here', body: 'Type a topic or paste a link. The app writes the script and tells you what to record.', action: 'New video' },
    errors: {
      list: 'Your videos could not be loaded. Check the connection and try again.', detail: 'This video could not be loaded. Try again.',
      missing: 'This video is not in your list any more.', action: 'That did not work: {why}', approve: 'The video was not approved: {why}',
    },
    row: {
      approved: 'Approved {ago}', review: 'Ready for review {ago}', record: 'Script ready {ago}', writing: 'Script is being written', editing: 'Editing',
      publishing: 'Uploading now', live: 'Live {ago}', uploadFailed: '{platform} upload failed', renderFailed: 'The video could not be made',
    },
    ago: { today: 'today', yesterday: 'yesterday', days: '{n} days ago' },
    platforms: { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' },
    schedule: {
      next: 'Next 3 slots', later: 'Later', free: 'Free slot', none: 'Nothing is scheduled yet. Approve a video, then press Publish or schedule.',
    },
    detail: {
      back: 'All videos', edit: 'Edit video', editHint: 'Captions, scenes, voice, music and moves in one place', tabsLabel: 'Video sections', details: 'Video details',
      eyebrow: '{seconds} s · 9:16 video', scene: 'Scene {n}', roles: { hook: 'Hook', context: 'Context', explanation: 'Explanation', takeaway: 'Takeaway', cta: 'Call to action' }, noVideo: 'No video yet. The cover and stills are drafts from the script.',
      tabs: { checks: 'Checks', script: 'Script', takes: 'Takes', details: 'Details' },
    },
    status: {
      fix: 'Needs a fix: {why}', fixSub: 'The other platforms are not affected.', fixSubAll: 'Press the button to try again.',
      ready: 'Your turn: publish it.', readySub: '{passed} checks passed · {warns} warnings accepted', readySubNone: 'Approved. Nothing is waiting except publishing.',
      review: 'Your turn: watch it once with sound, then tick what you checked.', reviewSub: '{passed} checks passed · {warns} warnings to accept · {manual} to check yourself',
      record: 'Your turn: record your lines.', recordSub: 'Recording shows one line at a time.',
      writing: 'The app is writing the script.', writingSub: 'About 1 minute. Nothing to do.',
      editing: 'The app is making the video.', editingSub: 'Nothing to do. This page updates by itself.',
      publishing: 'The app is sending it out.', publishingSub: 'Nothing to do. Keep the PC on.',
      whenUnknown: 'its planned time', scheduled: 'Scheduled for {when}.', scheduledSub: '{platforms}. Keep the PC on then.',
      live: 'Live on {platforms}.', liveDue: 'Add the 24 hour numbers now. It takes about 1 minute.', liveDone: 'Numbers are in. See Stats.',
      idea: 'This is an idea, not a video yet.', ideaSub: 'Open Ideas to start it.',
      waitPaused: 'Waiting: background work is paused.', waitQuota: 'Waiting: the daily limit must reset first.', waitRetry: 'The app tries again by itself.',
    },
    actions: {
      approve: 'Approve', publish: 'Publish or schedule…', record: 'Record', retry: 'Try again', retryRender: 'Make it again', makeFb: 'Make the 90 second Facebook version',
      checkAgain: 'Open the checks', addNumbers: 'Add numbers', openIdeas: 'Open Ideas',
    },
    gate: {
      ready: 'Approve is ready.',
      tick: { one: 'Tick {n} check to approve', other: 'Tick {n} checks to approve' }, tickMore: { one: 'Tick {n} more check to approve', other: 'Tick {n} more checks to approve' },
      mustFix: { one: 'Fix {n} check to approve', other: 'Fix {n} checks to approve' }, needReason: { one: 'Write a reason for {n} check to approve', other: 'Write a reason for {n} checks to approve' },
    },
    done: { retry: 'Trying again.', render: 'Making the video again.', fb: 'Making the Facebook version.' },
    approved: { toast: 'Approved. It is ready to publish.', said: 'Approved. The video is ready to publish.' },
    checks: {
      none: 'Checks run after the edit. Nothing to check yet.', approved: 'Approved, version {n}', passed: { one: '{n} check passed', other: '{n} checks passed' },
      warns: { one: '{n} warning', other: '{n} warnings' }, warnsNote: 'Approving accepts these warnings.', warnsDone: 'Accepted when you approved.',
      seekFrom: 'Play from {time}', manual: 'Check these yourself', manualLeft: { one: '{n} to check yourself', other: '{n} to check yourself' }, manualDone: 'All {n} checked by you',
      fails: { one: '{n} check failed', other: '{n} checks failed' }, mustFix: 'Must be fixed first. It cannot be overridden.', reasonLabel: 'Why is it fine to publish anyway? (3 to 300 characters)',
    },
    script: { empty: 'The script is not written yet.', recordLink: 'Start recording' },
    takes: { loading: 'Loading takes…', failed: 'Takes could not be shown: {why}' },
    details: { version: 'Version', madeWith: 'Made with', cost: 'Cost so far', platforms: 'Platforms' },
    player: { play: 'Play preview', pause: 'Pause preview', seek: 'Position in the video', of: 'of', chapters: 'Steps', warnings: 'Warnings in the video', accepted: 'accepted' },
    publish: { failed: 'Publishing could not start: {why}' },
  },
});
