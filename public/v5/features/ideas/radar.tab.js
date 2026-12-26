// App v5 Ideas, Trending and Other channels: read what is moving, look again on his press, turn a row into a topic or a picture post. Browser wiring.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { addTopic, loadChannels, loadTrending, makePicturePost, refreshChannels, refreshTrending, useChannelTopic } from './ideas.api.js';
import { createJobWatch, jobError } from './job-watch.js';
import { channelRows, trendingRows } from './lists.model.js';
import { unreadList } from './frame.view.js';
import { channelsView, trendingView } from './radar.view.js';

const EVERY_MS = 4_000;
const LOOKS = 15; // about a minute
const why = (err) => `${err?.message ?? err}`.replace(/\.?$/, '.');
/** Did the server keep this new topic off his board? */
const keptOff = (ctx, made) => Boolean(ctx.data().offTopics?.some((t) => t.id === made?.id));

export function createTrendingTab(ctx) {
  let raw = null;
  let failed = null; // the list was never read
  let ui = { looking: false, say: '', bad: false, picture: '', used: new Set() };

  const set = (patch) => { ui = { ...ui, ...patch }; ctx.redraw(); };
  const read = async () => {
    try {
      const next = await loadTrending(ctx.api);
      if (ctx.alive()) { raw = next; failed = null; ctx.redraw(); }
      return next;
    } catch (err) {
      if (ctx.alive() && !raw) { failed = err; ctx.redraw(); }
      else if (ctx.alive()) set({ say: fmt(W.trending.lookFailed, { why: why(err) }), bad: true });
      return null;
    }
  };
  async function looked(end, job) {
    if (end === 'failed') { set({ looking: false, say: fmt(W.trending.lookFailed, { why: jobError(job) }), bad: true }); return; }
    if (end !== 'done') { set({ looking: false, say: W.trending.slow, bad: false }); return; }
    await read();
    if (!ctx.alive()) return;
    set({ looking: false });
    ctx.reloadTopics();
  }
  const watch = createJobWatch(ctx, { every: EVERY_MS, looks: LOOKS, onEnd: looked });
  async function look() {
    if (ui.looking) return;
    set({ looking: true, say: '', bad: false });
    try {
      const job = await refreshTrending(ctx.api);
      if (ctx.alive()) watch.start(job?.id);
    } catch (err) {
      if (ctx.alive()) set({ looking: false, say: fmt(W.trending.lookFailed, { why: why(err) }), bad: true });
    }
  }
  async function picture(topicId) {
    if (ui.picture) return;
    set({ picture: topicId, say: '' });
    try {
      const made = await makePicturePost(ctx.api, topicId);
      if (ctx.alive()) ctx.go(`#/pictures/${encodeURIComponent(made?.post?.id ?? '')}`);
    } catch (err) {
      if (ctx.alive()) set({ picture: '', say: fmt(W.trending.pictureFailed, { why: why(err) }), bad: true });
    }
  }
  async function use(title) {
    if (ui.used.has(title)) return;
    set({ used: new Set([...ui.used, title]), say: '' });
    try {
      const made = await addTopic(ctx.api, title);
      await ctx.reloadTopics();
      if (ctx.alive()) { set({ say: keptOff(ctx, made) ? W.trending.savedOff : fmt(W.trending.used, { title }), bad: false }); ctx.say(ui.say); }
    } catch (err) {
      if (ctx.alive()) set({ used: new Set([...ui.used].filter((x) => x !== title)), say: fmt(W.trending.useFailed, { why: why(err) }), bad: true });
    }
  }

  return Object.freeze({
    open() { read(); watch.resume(); },
    close: watch.pause,
    body: () => (failed ? unreadList(W.trending.head, failed) : trendingView(raw ? trendingRows(raw, ctx.now()) : null, { ...ctx.ui(), ...ui, now: ctx.now() })),
    click(act, el) {
      if (act === 'reread') { failed = null; ctx.redraw(); read(); return true; }
      if (act === 'look') { look(); return true; }
      if (act === 'picture') { picture(el.dataset.id); return true; }
      if (act === 'topic') { use(el.dataset.title); return true; }
      if (act === 'readnews') { ctx.readNews(el.dataset.url); return true; }
      return false;
    },
  });
}

export function createChannelsTab(ctx) {
  let raw = null;
  let failed = null;
  let ui = { looking: false, say: '', bad: false, used: new Set() };

  const set = (patch) => { ui = { ...ui, ...patch }; ctx.redraw(); };
  async function read() {
    try {
      const next = await loadChannels(ctx.api);
      if (ctx.alive()) { raw = next; failed = null; ctx.redraw(); }
    } catch (err) {
      if (ctx.alive() && !raw) { failed = err; ctx.redraw(); }
      else if (ctx.alive()) set({ say: fmt(W.channels.lookFailed, { why: why(err) }), bad: true });
    }
  }
  async function looked(end, job) {
    if (end === 'failed') { set({ looking: false, say: fmt(W.channels.lookFailed, { why: jobError(job) }), bad: true }); return; }
    await read();
    if (ctx.alive()) set({ looking: false, say: end === 'done' ? '' : W.channels.looking });
  }
  const watch = createJobWatch(ctx, { every: EVERY_MS, looks: LOOKS, onEnd: looked });
  async function look() {
    if (ui.looking) return;
    set({ looking: true, say: '', bad: false });
    try {
      const job = await refreshChannels(ctx.api);
      if (!ctx.alive()) return;
      set({ say: W.channels.looking });
      watch.start(job?.id);
    } catch (err) {
      if (ctx.alive()) set({ looking: false, say: fmt(W.channels.lookFailed, { why: why(err) }), bad: true });
    }
  }
  async function use(videoId) {
    if (ui.used.has(videoId)) return;
    set({ used: new Set([...ui.used, videoId]), say: '' });
    try {
      const made = await useChannelTopic(ctx.api, videoId);
      await ctx.reloadTopics();
      if (ctx.alive()) { set({ say: keptOff(ctx, made) ? W.trending.savedOff : W.channels.used, bad: false }); ctx.say(ui.say); }
    } catch (err) {
      if (ctx.alive()) set({ used: new Set([...ui.used].filter((x) => x !== videoId)), say: fmt(W.channels.useFailed, { why: why(err) }), bad: true });
    }
  }

  return Object.freeze({
    open() { read(); watch.resume(); },
    close: watch.pause,
    body: () => (failed ? unreadList(W.channels.head, failed) : channelsView(raw ? { rows: channelRows(raw.videos, ctx.now()), channels: raw.channels ?? [], keyConfigured: raw.keyConfigured } : null, ui)),
    click(act, el) {
      if (act === 'reread') { failed = null; ctx.redraw(); read(); return true; }
      if (act === 'look') { look(); return true; }
      if (act === 'use') { use(el.dataset.id); return true; }
      return false;
    },
  });
}
