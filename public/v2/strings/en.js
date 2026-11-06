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
  // R4-V2 P6-B1: the Image posts pages (list and carousel editor). {n}, {total}, {name} are filled in by code.
  posts: {
    title: 'Image posts',
    back: 'All image posts',
    kinds: { news: 'AI and tech news', daily: 'AI trick', work: 'Office hack' },
    templates: {
      auto: { name: 'Auto', help: 'The app picks the look that fits the post.' },
      breaking: { name: 'Breaking news', help: 'A news look with a red BREAKING bar: what happened, how, what to learn.' },
      chat: { name: 'Chat screenshot', help: 'A phone chat: a wrong reply, the prompt, then the right reply.' },
      quiz: { name: 'Quiz', help: 'A game show: a question, A or B, then the answer.' },
      mistake: { name: 'Mistake vs right', help: 'Three mistakes in a reply, then the right reply and its prompt.' },
      top3: { name: 'Top 3 countdown', help: 'A new colour on each slide: number 3, then 2, then 1.' },
      classic: { name: 'Classic', help: 'The first look: a gradient cover and white cards.' },
    },
    templateNotFor: 'Not for {kind}',
    states: { making: 'Being made', review: 'Your turn', approved: 'Ready', publishing: 'Publishing', published: 'Published', failed: 'Needs fix', rejected: 'Rejected' },
    filters: { label: 'Show', all: 'All', review: 'Your turn', approved: 'Ready', published: 'Published', failed: 'Needs fix' },
    summary: { needs: { one: '{n} post needs you', other: '{n} posts need you' }, total: { one: '{n} post in total', other: '{n} posts in total' }, none: 'Nothing needs you right now', totalCapped: '{n} or more posts in total', capNote: 'Only the newest 60 posts are shown, so the numbers can be higher.' },
    list: {
      label: 'Image posts', shown: { one: '{n} post shown', other: '{n} posts shown' }, noneShown: 'No posts in this view', slides: { one: '{n} slide', other: '{n} slides' },
      aboutMinute: 'About a minute', postedOn: 'Posted on {names}', notPosted: 'Not posted yet', open: 'Open', loadFailed: 'Image posts did not load. Check that the app is running, then try again.', retry: 'Try again',
      showMore: 'Show {n} more', moreShown: { one: '{n} more post shown', other: '{n} more posts shown' }, keysHint: 'Press J or K to move between posts, Enter to open one.',
    },
    empty: {
      title: 'No image posts yet', body: 'Pick a kind: AI and tech news, an AI trick or an office hack. The app writes the slides and the caption in about a minute. Nothing is posted until you approve it.',
      note: 'Instagram gets a carousel. Facebook gets the same pictures. YouTube is a step you do by hand.',
    },
    make: {
      button: 'Make a post', title: 'Make a post', kind: 'What kind of post?', kindHints: { news: 'Fresh AI news the app trusts', daily: 'A trick people can use today', work: 'A hack for office work' },
      note: 'What should it be about? (optional)', noteHint: 'For example: a tool, a topic or a rule. Leave it empty and the app picks.', submit: 'Make post', cancel: 'Cancel',
      started: 'Making the post. It takes about a minute.', failed: 'The post was not started: {why}',
    },
    detail: {
      loadFailed: 'This post did not load. Go back to the list and open it again.', retry: 'Try again',
      eyebrow: '{kind} · {template} template', eyebrowSlides: '{kind} · {template} template · {slides} · 1080 × 1350',
      bigLabel: 'Slide {i} of {n}: {text}', stripLabel: 'Slides', slideLabel: 'Slide {i} of {n}: {text}', prev: 'Previous slide', next: 'Next slide', position: '{i} / {n}',
      drawnNote: 'This is the real picture the app drew. It will be posted exactly like this.', noImage: 'This slide has no picture yet.',
      slideSaid: 'Slide {i} of {n}', made: 'The app is writing and drawing the slides. This page refreshes by itself.',
    },
    status: {
      making: { line: 'The app is writing and drawing the slides.', sub: 'About a minute. This page refreshes by itself. Nothing to do.' },
      interrupted: { line: 'This post was interrupted before it finished.', sub: 'Nothing was posted. Ask the app to make it again.', button: 'Try again' },
      review: { line: 'Your turn: read every slide, then approve.', sub: 'Approving locks these exact pictures and this caption. Any edit sends it back to Your turn.', button: 'Approve' },
      approved: { line: 'Ready: publish the carousel.', sub: '{pictures} · locked when you approved · any edit sends it back to Your turn', button: 'Publish to Instagram' },
      approvedNoInstagram: { line: 'Approved. The app cannot publish to Instagram yet.', sub: 'Post it by hand and mark it posted, or fix what is missing under Where it goes.' },
      publishing: { line: 'Publishing now.', sub: 'The app is sending the pictures. This page refreshes by itself.' },
      publishingStopped: { line: 'Publishing stopped halfway.', sub: 'Check Instagram first. If the post is there, mark it posted. If not, press Publish again: it carries on and never posts twice.', button: 'Publish to Instagram' },
      published: { line: 'Published on {names}.', sub: 'Comments arrive in Inbox.' },
      failed: { line: 'Needs a fix. {why}', sub: 'Nothing was posted.', button: 'Try again' },
      rejected: { line: 'Rejected. It will not be posted.', sub: 'Ask the app to make a new one, or leave it.' },
      lastError: 'The last attempt said: {why}', publishedNone: 'Published.',
    },
    reasons: { limit: 'The AI service has reached its limit. Try again later.', busy: 'The AI service was busy. Try again.', slow: 'The AI service took too long. Try again.', other: 'The app could not finish this post. Try again.', technical: 'Technical details' },
    pictures: { one: '{n} picture', other: '{n} pictures' },
    slide: {
      textTitle: 'Slide {i} text', cover: 'cover', last: 'last slide', save: 'Save and draw again', saving: 'Saving…', saved: 'Saved. The app is drawing the slides again.', noFields: 'This slide has no text you can edit here.',
      starNote: 'Put stars around one or two key words, like *this*. They are drawn in colour.', words: { one: 'word on this slide', other: 'words on this slide' }, wordsTip: '25 or fewer reads best',
      noChange: 'Nothing to save: you have not changed any slide text.', removeTitle: 'Remove slide {i}?', removeBody: 'This takes your own picture out of the post. The app draws the slides again.', cancel: 'Cancel', moreHooks: 'More hooks', hooksNote: 'Other covers the app wrote. Use one and the slides are drawn again.', useHook: 'Use this', hookUsed: 'Hook changed. The app is drawing the cover again.',
      remove: 'Remove this slide', removed: 'Slide removed. The app is drawing the slides again.',
      locked: 'The cover stays first and the last slide stays last.', onlyPhoto: 'Only your own photo or screenshot slides can be removed.', atMin: 'A post needs at least {min} slides.', atMax: 'A post has at most {max} slides.',
      limits: '{n} of {max} slides · {min} to {max} allowed',
      fields: {
        badge: 'Badge', hook: 'Hook', sub: 'Line under the hook', heading: 'Headline', body: 'Text', items: 'Items, one per line', steps: 'Steps, one per line', label: 'Label', prompt: 'Prompt', note: 'Note',
        value: 'Number', headline: 'Headline', beforeLabel: 'Before label', before: 'Before', afterLabel: 'After label', after: 'After', caption: 'Caption', credit: 'Photo credit',
        options: 'Answers to guess, one per line', statement: 'Statement', quote: 'What was said', truthLabel: 'Truth label', truth: 'The truth', word: 'Answer word', kicker: 'Best for',
        name: 'Name', tag: 'Price or plan', why: 'Why', text: 'Reply', points: 'Points, one per line', teaser: 'Swipe line at the bottom',
      },
    },
    caption: {
      title: 'Caption and hashtags', label: 'Caption', counter: '{n} of {max}', withTags: 'With hashtags {n} of {max} on Instagram', noLinks: 'No links: Instagram captions cannot link.',
      tags: 'Hashtags', tagsCount: 'of {max}', addLabel: 'Add a hashtag', addPlaceholder: '#OneWord', add: 'Add', remove: 'Remove {tag}', atMax: '{max} is the limit.',
      tagBad: 'A hashtag is letters, digits or _ , 2 to 40 characters.', tagSame: 'That hashtag is already there.', save: 'Save caption', saved: 'Caption saved.', copy: 'Copy caption and hashtags', copied: 'Caption and hashtags copied.', copyFailed: 'Copy did not work. Select the text and copy it by hand.',
      overCaption: 'The caption is longer than {max} characters.', overInstagram: 'With the hashtags it is longer than {max} characters, the Instagram limit.',
    },
    check: {
      title: 'Value check {passed} of {total}', mustPass: 'must pass', passed: 'Passed', todo: 'To fix', shrunk: 'Some text was shrunk to fit: {list}', sources: 'Sources: check the facts',
    },
    look: { label: 'Look', dialogTitle: 'Make a new post with this look', title: 'Look: {name}', note: 'Pick another look and the app makes a new post about the same thing. This post is set aside.', apply: 'Make it with this look', instructions: 'What should change? (optional)', rewriting: 'Making a new post with this look.' },
    where: {
      title: 'Where it goes', instagram: 'Instagram carousel, {pictures} (2 to 10 allowed)', facebook: 'Facebook Page, the same pictures', youtube: 'YouTube: post it by hand, then mark it posted',
      schedule: 'Image posts cannot be scheduled. Publish when you are ready.', publishFacebook: 'Publish to Facebook', publishFacebookPage: 'Publish to Facebook ({page})', publishing: 'Publishing…',
      missingTitle: 'What the app is missing', markTitle: 'Posted it by hand?', markUrl: 'Link to the post (optional)', mark: 'Mark posted on {name}', marked: 'Marked as posted on {name}.',
      postedAt: 'Posted on {name}', openPost: 'Open the post', youtubeHow: 'In YouTube Studio choose Create, then Create post. Add the pictures in order, paste the caption and post.',
      facebookAgain: 'The request already reached Facebook once. Press Publish again: it looks for that post first and never posts twice.', download: 'Download slide {n}',
      igFor: 'Instagram', fbFor: 'Facebook', ytFor: 'YouTube',
    },
    actions: {
      reject: 'Reject', rejectTitle: 'Reject this post?', rejectBody: 'It will not be posted. You can make a new one.', rejectReason: 'Why? (optional, helps the next one)', rejected: 'Post rejected.',
      rewrite: 'Ask the app to rewrite', approved: 'Approved. It is locked and ready to publish.', publishStarted: 'Publishing to Instagram. This page refreshes by itself.', facebookStarted: 'Publishing to Facebook. This page refreshes by itself.',
      failed: 'That did not work: {why}', unsaved: 'You have unsaved changes. Save them first with the Save buttons in the forms.', busy: 'Wait for the app to finish this post.', unknown: 'Something went wrong. Try again.',
    },
    sources: 'Sources',
  },
});
