// App v5: the screens, each loaded only when first opened. Later screens join here behind their own flags.
export const ROUTES = Object.freeze({
  home: () => import('../features/home/home.route.js'),
  videos: () => import('../features/videos/videos.route.js'),
  results: () => import('../features/results/results.route.js'),
  edit: () => import('../features/edit/edit.route.js'),
  post: () => import('../features/post/post.route.js'),
  review: () => import('../features/review/review.route.js'),
  script: () => import('../features/script/script.route.js'),
  make: () => import('../features/make/make.route.js'),
  record: () => import('../features/record/record.route.js'),
  calendar: () => import('../features/calendar/calendar.route.js'),
  pictures: () => import('../features/pictures/pictures.route.js'),
  settings: () => import('../features/settings/settings.route.js'),
  comments: () => import('../features/comments/comments.route.js'),
  ideas: Object.assign(() => import('../features/ideas/ideas.route.js'), { onePage: true }), // its views and stories are one page
  plan: () => import('../features/plan/plan.route.js'),
  takes: () => import('../features/takes/takes.route.js'),
  learned: () => import('../features/learned/learned.route.js'),
  files: Object.assign(() => import('../features/files/files.route.js'), { onePage: true }), // its dividers and search are one page
  page: () => import('../features/pagecard/page.route.js'),
  riso: () => import('../features/riso/riso.route.js'),
  captions: () => import('../features/captions/captions.route.js'),
});
