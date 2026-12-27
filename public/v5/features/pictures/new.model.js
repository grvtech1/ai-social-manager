// A new picture post: what it can be about, which looks suit it, and what is sent. Pure: the answer of GET /api/image-posts/options and what he picked
// in, the page model and the body of POST /api/image-posts out. The rules are the server's (src/web/api-imageposts.js createBody, generate.js chooseTemplate):
// news needs a story from the list, his own words are for a trick or for work, and a look must suit the kind of post.
import { MAKE } from '../../strings/en.pictures-make.js';
import { fmt } from '../../strings/en.js';

const N = MAKE.new;
export const OWN = Object.freeze({ min: 3, max: 80 });
export const NOTE_MAX = 500;
export const FIRST_STORIES = 4; // the best one large and three beside it; the rest fold away
const THEME_KINDS = Object.freeze(['daily', 'work']);
const TOPIC_ID = /^[\w-]{3,64}$/; // what the server accepts
const LOOK_ID = /^[a-z0-9]{2,20}$/;

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

const storyOf = (r) => Object.freeze({ key: `news:${r.topicId}`, topicId: r.topicId, title: text(r.title), publisher: text(r.publisher), trending: r.trending === true, at: text(r.publishedAt) || null });

/** The themes of a kind, the next one in turn first. */
function themesOf(kind, raw) {
  const all = list(raw?.all).map(text).filter(Boolean);
  const next = text(raw?.next);
  const ordered = [...(next ? [next] : []), ...all.filter((t) => t !== next)];
  return Object.freeze(ordered.map((theme, i) => Object.freeze({ key: `${kind}:${i}`, theme })));
}

const lookOf = (t) => Object.freeze({
  id: t.id, name: MAKE.look.name[t.id] ?? (text(t.name) || t.id), help: MAKE.look.help[t.id] ?? text(t.help), kinds: Object.freeze(list(t.kinds)), src: `/api/image-posts/templates/${t.id}/preview`,
});

/** The page: { news, daily, work, looks, look (his usual one, or 'auto'), ai }. Rows the page cannot use are left out. */
export function newModel(options) {
  const o = options && typeof options === 'object' ? options : {};
  const looks = list(o.templates).filter((t) => t && LOOK_ID.test(String(t.id))).map(lookOf);
  return Object.freeze({
    news: Object.freeze(list(o.news).filter((r) => r && TOPIC_ID.test(String(r.topicId)) && text(r.title)).map(storyOf)),
    daily: themesOf('daily', o.themes?.daily),
    work: themesOf('work', o.themes?.work),
    looks: Object.freeze(looks),
    look: looks.some((l) => l.id === o.template) ? o.template : 'auto',
    shapes: o.designTools === true, // the server takes a kind of post only with the design tools on
    ai: o.daily?.ai ?? null,
  });
}

/** What he did on the page. `about` = the key of a story or a theme, or 'own'; look null = his usual one. */
export const START = Object.freeze({ about: null, own: '', ownKind: 'daily', note: '', look: null, shape: 'carousel' });
/** Whether what he is making is a short guide. */
export const isGuide = (model, st) => Boolean(model?.shapes) && st.shape === 'guide';

/** What the post is about: { kind, topicId } or { kind, theme }, with its words; or { why }: what is still missing. */
export function pickOf(model, st) {
  if (st.about === 'own') {
    const theme = st.own.trim();
    if (theme.length < OWN.min) return { kind: st.ownKind, why: fmt(N.own.short, OWN) };
    if (theme.length > OWN.max) return { kind: st.ownKind, why: fmt(N.own.long, { ...OWN, n: theme.length }) };
    return { kind: st.ownKind, theme, title: theme };
  }
  const story = model.news.find((s) => s.key === st.about);
  if (story) return { kind: 'news', topicId: story.topicId, title: story.title };
  for (const kind of THEME_KINDS) {
    const row = model[kind].find((t) => t.key === st.about);
    if (row) return { kind, theme: row.theme, title: row.theme };
  }
  return { kind: null, why: N.bar.pick };
}

/** The looks that suit a kind of post (all of them while he has picked nothing). */
export const looksFor = (model, kind) => (kind ? model.looks.filter((l) => l.kinds.includes(kind)) : model.looks);

/** The look in force: his pick when it suits, else the app's choice; `dropped` = the name of the pick that does not suit. */
export function lookFor(model, wanted, kind) {
  const id = wanted ?? model.look;
  if (id === 'auto') return { id: 'auto', name: MAKE.look.auto, dropped: null };
  const hit = looksFor(model, kind).find((l) => l.id === id);
  if (hit) return { id: hit.id, name: hit.name, dropped: null };
  const named = model.looks.find((l) => l.id === id);
  return { id: 'auto', name: MAKE.look.auto, dropped: named?.name ?? null };
}

/** The body of the one request, or null with the reason why not. The look is always sent: leaving it out would mean his usual one, which may not suit. */
export function bodyOf(model, st) {
  const pick = pickOf(model, st);
  if (pick.why) return { body: null, why: pick.why };
  const about = pick.kind === 'news' ? { topicId: pick.topicId } : { theme: pick.theme };
  const note = st.note.trim().slice(0, NOTE_MAX);
  // A guide is always in the classic look (the server sets it).
  const look = isGuide(model, st) ? { shape: 'guide' } : { template: lookFor(model, st.look, pick.kind).id };
  return { body: { kind: pick.kind, ...about, ...look, ...(note ? { instructions: note } : {}) }, why: null };
}

/** Who writes it and what that costs, in one line. */
export const aiLine = (model) => N.bar[model.ai === 'free' || model.ai === 'main' ? model.ai : 'other'];
