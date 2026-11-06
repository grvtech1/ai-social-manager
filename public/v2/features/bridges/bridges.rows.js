// R4-V2 P6-BRIDGES: the route rows of the "More tools" pages. Pure (no DOM), so core/routes.js can import it. The ONE change the captain makes
// in public/v2/core/routes.js: import { BRIDGE_ROWS } from '../features/bridges/bridges.rows.js'; and put ...BRIDGE_ROWS at the START of ROUTES
// (first match wins, so #/inbox/tools reaches these rows and never the page owners' rows).
//   #/inbox/tools  #/ideas/tools  #/posts/tools  #/posts/<id>/tools  #/videos/<id>/tools
import { STRINGS as S } from '../../strings/en.js';

/** A video id as the studio API takes it (same shape the posts bridge accepts): one safe path part. */
export const VIDEO_ID = /^[A-Za-z0-9][\w-]{0,79}$/;
const toolsOf = (name) => (p) => p.name === name && p.rest.length === 1 && p.rest[0] === 'tools';
const row = (key, nav, match) => Object.freeze({
  key, nav, title: S.bridges.titles[nav], kind: 'v2', match,
  load: () => import('./bridges.route.js').then((m) => m.forArea(nav)),
});

export const BRIDGE_ROWS = Object.freeze([
  row('inbox-tools', 'inbox', toolsOf('inbox')),
  row('ideas-tools', 'ideas', toolsOf('ideas')),
  row('posts-tools', 'posts', (p) => toolsOf('posts')(p) || (p.name === 'posts' && p.rest.length === 2 && p.rest[1] === 'tools')),
  row('videos-tools', 'videos', (p) => p.name === 'videos' && p.rest.length === 2 && p.rest[1] === 'tools' && VIDEO_ID.test(p.rest[0])),
]);
