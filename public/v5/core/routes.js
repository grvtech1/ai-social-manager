// App v5: the screens, each loaded only when first opened. Later screens join here behind their own flags.
// Each screen also says which of the bar's five places it belongs to (`place`), so the bar cannot have a second, stale list of screens;
// test/v5-top-current.test.js fails on a screen without one. `video`: its address ends in a video's id (so the search does not offer
// it on its own, and it can be opened at that video in the older look). `older`: another page of the older look that holds the same things.
const screen = (place, load, more) => Object.assign(load, { place, ...more });
const ofVideo = Object.freeze({ video: true });

export const ROUTES = Object.freeze({
  home: screen('home', () => import('../features/home/home.route.js')),
  videos: screen('videos', () => import('../features/videos/videos.route.js')),
  results: screen('results', () => import('../features/results/results.route.js')),
  edit: screen('videos', () => import('../features/edit/edit.route.js'), ofVideo),
  post: screen('videos', () => import('../features/post/post.route.js'), ofVideo),
  review: screen('videos', () => import('../features/review/review.route.js'), ofVideo),
  script: screen('videos', () => import('../features/script/script.route.js'), ofVideo),
  make: screen('videos', () => import('../features/make/make.route.js'), ofVideo),
  record: screen('videos', () => import('../features/record/record.route.js'), ofVideo),
  calendar: screen('home', () => import('../features/calendar/calendar.route.js')),
  pictures: screen('pictures', () => import('../features/pictures/pictures.route.js'), { older: 'posts' }),
  recording: screen('videos', () => import('../features/recording/recording.route.js')),
  settings: screen('settings', () => import('../features/settings/settings.route.js')),
  comments: screen('results', () => import('../features/comments/comments.route.js')),
  ideas: screen('home', () => import('../features/ideas/ideas.route.js'), { onePage: true }), // its views and stories are one page
  plan: screen('videos', () => import('../features/plan/plan.route.js'), ofVideo),
  takes: screen('videos', () => import('../features/takes/takes.route.js'), ofVideo),
  learned: screen('results', () => import('../features/learned/learned.route.js')),
  files: screen('home', () => import('../features/files/files.route.js'), { onePage: true }), // its dividers and search are one page
  page: screen('videos', () => import('../features/pagecard/page.route.js'), ofVideo),
  riso: screen('videos', () => import('../features/riso/riso.route.js')),
  how: screen('videos', () => import('../features/how/how.route.js'), ofVideo),
  captions: screen('videos', () => import('../features/captions/captions.route.js'), ofVideo),
});
