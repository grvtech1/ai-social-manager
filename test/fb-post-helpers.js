// Shared by the Facebook double-post tests: an approved image post made without a browser, and a fake graph.facebook.com
// in place of fetch. Nothing here (or in a test using it) ever reaches the internet.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { approveImagePost, createImagePost, getImagePost, setRender } from '../src/imageposts/store.js';

export const PAGE = Object.freeze({ page_token: 'EAApage', page_id: '111', page_name: 'AI PopUp' });

const SLIDES = [
  { type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: 'Bas apni zarurat batao' },
  { type: 'steps', heading: 'Kaise', steps: ['Columns ke naam batao', 'Kya chahiye likho', 'Formula paste karo'] },
  { type: 'prompt', label: 'Copy karo', prompt: 'Column A mein naam, B mein sales hai. Har naam ka total nikalne ka Excel formula do.', note: null },
  { type: 'cta', headline: 'Save karo', sub: 'Follow karo' },
];
const SPEC = Object.freeze({
  kind: 'work', template: 'classic', title: 'Excel formula', slides: SLIDES,
  caption: 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula sabse zyada use karte ho?', hashtags: ['#AI', '#Excel'],
});

export function connectFacebook(db) {
  saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], token_expires_at: null, last_error: null });
}

/** Draw (stand-in picture files, or what `jpg(i)` gives) and approve a post in `db`; the settings must already allow publishing. */
export async function addApprovedPost(db, { jpg = (i) => `jpg ${i}` } = {}) {
  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  const dir = path.join(paths.media, 'image-posts', post.id, '20261125T000000Z');
  fs.mkdirSync(dir, { recursive: true });
  const files = SLIDES.map((slide, i) => {
    const file = { png: path.join(dir, `${i + 1}.png`), jpg: path.join(dir, `${i + 1}.jpg`), type: slide.type };
    fs.writeFileSync(file.png, `png ${i}`);
    fs.writeFileSync(file.jpg, jpg(i));
    return file;
  });
  await setRender(db, post.id, { spec: SPEC, files, renderDir: dir });
  await approveImagePost(db, post.id);
  return getImagePost(db, post.id);
}

/** A database with publishing on, the Page connected and one approved post. */
export async function approvedWorld(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectFacebook(db);
  const post = await addApprovedPost(db);
  const secrets = { has: () => false, get: async () => null, getJson: async (k) => (k === 'facebook_tokens' ? PAGE : null), setJson: async () => {} };
  return { db, settings, post, secrets, base: { db, secrets, settings, postId: post.id, getToken: async () => PAGE }, get: () => getImagePost(db, post.id) };
}

export const reply = (status, body) => () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
/** What fetch throws when the network fails: `code` is the socket error underneath. */
export const networkError = (code) => () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code } }); };
export const timeout = () => () => { throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }); };

/** A post on the Page's recent list, as the search sees it. */
export const onPage = (message, id = '111_555', at = new Date()) => reply(200, { data: [{ id, message, created_time: at.toISOString(), permalink_url: 'https://www.facebook.com/111/posts/555' }] });

/**
 * graph.facebook.com in place of fetch. `script.photo|feed|search|read` replaces the normal answer of that request;
 * `count(kind)` says how often it was asked. Any other address throws.
 */
export function fakeFacebook() {
  const real = globalThis.fetch;
  const calls = [];
  const script = {};
  const normal = {
    photo: () => reply(200, { id: String(900 + calls.length) })(),
    feed: reply(200, { id: '111_222' }),
    search: reply(200, { data: [] }),
    read: reply(200, { permalink_url: 'https://www.facebook.com/111/posts/222' }),
  };
  globalThis.fetch = async (url, options = {}) => {
    const { host, pathname } = new URL(url);
    if (host !== 'graph.facebook.com') throw new Error(`test: no network (${url})`);
    const post = options.method === 'POST';
    const kind = post && pathname.endsWith('/photos') ? 'photo' : post && pathname.endsWith('/feed') ? 'feed' : !post && pathname.endsWith('/posts') ? 'search' : 'read';
    calls.push(kind);
    return (script[kind] ?? normal[kind])();
  };
  return {
    calls, script,
    count: (kind) => calls.filter((c) => c === kind).length,
    reset: () => { calls.length = 0; for (const k of Object.keys(script)) delete script[k]; },
    restore: () => { globalThis.fetch = real; },
  };
}
