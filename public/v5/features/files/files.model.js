// UI3 "Your files": the rules of the list and of one file, without a DOM.
import { FILES as F } from '../../strings/en.files.js';
import { fmt } from '../../strings/en.js';

export const GROUP_ORDER = Object.freeze(['takes', 'screens', 'pictures', 'pages', 'clips', 'music']);
/** The thing each kind is drawn as, so kinds are told apart by shape. */
export const SHAPE = Object.freeze({ takes: 'tape', screens: 'screen', pictures: 'photo', pages: 'page', clips: 'film', music: 'cassette' });

/** What the address asks for: '#/files?kind=music&q=rain' -> { kind: 'music', q: 'rain' }. An unknown kind is "all". */
export const viewOfAddress = (params = {}) => ({ kind: GROUP_ORDER.includes(params.kind) ? params.kind : '', q: String(params.q ?? '').slice(0, 80) });

export function addressOf({ kind = '', q = '' } = {}) {
  const params = new URLSearchParams(Object.entries({ kind, q }).filter(([, value]) => value)).toString();
  return `#/files${params ? `?${params}` : ''}`;
}

/** The server writes an underscore for a space in a file's name; he reads it as the space. */
export const nameOf = (item) => (item.name ? item.name.replace(/_+/g, ' ') : F.unnamed);
export const kindName = (item) => F.kind[item.kind] ?? item.kind;

export function lengthText(seconds) {
  if (!(seconds > 0)) return '';
  const whole = Math.max(1, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function dayText(iso, now = Date.now()) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const year = at.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' };
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...year });
}

const count = (n, one, many) => (n === 1 ? one : n > 1 ? fmt(many, { n }) : '');

/** "in 2 videos, in 1 picture post": where it is used, in a few words. */
export function usedText(usedIn = []) {
  const of = (type) => usedIn.filter((u) => u.type === type).length;
  const parts = [
    count(of('video'), F.inVideo, F.inVideos),
    count(of('picture'), F.inPost, F.inPosts),
    of('video') ? '' : of('edit') ? F.inEdit : of('made') ? F.inMade : '',
    of('settings') ? F.inSettings : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : F.unused;
}

const videoLink = (id) => `#/edit/${encodeURIComponent(id)}`;

/** One line and one link for each place that uses a file. */
export const usedRows = (usedIn = []) => usedIn.map((u) => {
  const title = u.title || F.sheet.untitled;
  if (u.type === 'settings') return { text: F.sheet.settings[u.what] ?? F.sheet.settings.other, href: '#/settings' };
  if (u.type === 'picture') return { text: fmt(F.sheet.picture, { title }), href: `#/pictures/${encodeURIComponent(u.id)}` };
  if (u.type === 'edit') return { text: fmt(F.sheet.edit, { title }), href: videoLink(u.id) };
  if (u.type === 'made') return { text: fmt(F.sheet.made, { title }), href: videoLink(u.id) };
  return { text: fmt(u.now === false ? F.sheet.videoOld : F.sheet.video, { title }), href: videoLink(u.id) };
});

export const rightText = (item) => F.rights[item.rights] ?? F.rightUnknown;

/** Where a take, a camera recording or his voice is changed: the screen of its video (the voice sample: Settings). */
export function elsewhereLink(item) {
  if (item.kind === 'voice_ref') return { text: F.sheet.settingsOpen, href: '#/settings' };
  const id = item.video?.id;
  if (!id || !['take_video', 'presenter_video', 'audio_narration', 'avatar_video'].includes(item.kind)) return null;
  return item.kind === 'take_video' ? { text: F.sheet.takes, href: `#/takes/${encodeURIComponent(id)}` } : { text: F.sheet.edit_open, href: videoLink(id) };
}

/** How the preview of a file is shown: 'video', 'audio', 'image' or '' (missing, or a type the browser cannot show). */
export function previewOf(item) {
  if (item.missing || !item.url) return '';
  const url = item.url.toLowerCase();
  if (/\.(png|jpe?g|webp|gif)$/.test(url)) return 'image';
  if (/\.(mp4|mov|webm)$/.test(url)) return item.kind === 'audio_narration' ? 'audio' : 'video';
  return /\.(mp3|wav|m4a|ogg)$/.test(url) ? 'audio' : '';
}

/** The "I looked" press is offered only once he has had it in front of him: played (sound or picture), or a still opened. */
export const canSayLooked = (item, { played = false, shown = false } = {}) => item.needsLook && !item.checked && !item.missing
  && (previewOf(item) === 'image' ? shown : played);

/** The list with one file changed or gone, as a new object. `change` = null removes it. */
export function withItem(data, id, change) {
  let gone = 0;
  const counts = { ...data.counts };
  const groups = data.groups.map((group) => {
    if (!group.items.some((item) => item.id === id)) return group;
    if (change) return { ...group, items: group.items.map((item) => (item.id === id ? { ...item, ...change } : item)) };
    gone += 1;
    if (counts[group.kind] > 0) counts[group.kind] -= 1;
    return { ...group, count: group.count - 1, items: group.items.filter((item) => item.id !== id) };
  });
  return { ...data, total: data.total - gone, counts, groups };
}

/** The next page of one kind added under what is on screen (nothing twice, when a new file moved the pages meanwhile). */
export function withMore(data, more) {
  const groups = data.groups.map((group) => {
    const next = more.groups.find((g) => g.kind === group.kind);
    if (!next) return group;
    const have = new Set(group.items.map((item) => item.id));
    return { ...group, count: next.count, next: next.next, items: [...group.items, ...next.items.filter((item) => !have.has(item.id))] };
  });
  return { ...data, groups };
}

export const findItem = (data, id) => data?.groups.flatMap((group) => group.items).find((item) => item.id === id) ?? null;
