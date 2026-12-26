// What the app learned: posts made outside the app, as /api/tracked-links gives them. Pure. A number is only shown with its age.
import { LEARN as L } from '../../strings/en.learned.js';
import { agoOf, dayText } from './age.js';

const own = (map, key) => (Object.hasOwn(map, key) ? map[key] : null);
const num = (x) => x.toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** The stored numbers under the names he types them by (the server's own field list; watch time is kept in ms and read in seconds). */
function numbers(link, now) {
  return (link.fields ?? []).flatMap((field) => {
    const reading = own(link.latest ?? {}, field.metric ?? field.key);
    return reading ? [{ label: field.label, value: num(reading.value / (field.scale ?? 1)), age: agoOf(reading.at, now) }] : [];
  });
}

function entry(link, now) {
  return {
    id: link.id,
    platform: own(L.platform, link.platform) ?? link.platform,
    title: link.title || link.url,
    url: String(link.url ?? '').startsWith('https://') ? link.url : null,
    posted: dayText(link.publishedAt),
    numbers: numbers(link, now),
    unavailable: [...new Set((link.unavailable ?? []).map((u) => u.reason).filter(Boolean))].slice(0, 3),
    fields: link.fields ?? [],
    videoFile: link.videoFile ?? null,
  };
}

/** { links, files (his own video files, to match a link to), sources: the names of what comes by itself }. */
export function outsideModel({ links, myVideos, sources }, { now = Date.now() } = {}) {
  return {
    links: (links ?? []).map((link) => entry(link, now)),
    files: (myVideos ?? []).filter((v) => v.source !== 'app').map((v) => v.name),
    sources: Object.entries(L.outside.source).filter(([key]) => sources?.[key]).map(([, name]) => name),
  };
}

/** What he typed, as the server takes it: only filled fields, as numbers. */
export function typedValues(pairs) {
  return Object.fromEntries(pairs.filter(([, v]) => String(v).trim() !== '').map(([k, v]) => [k, Number(v)]));
}

/** What the add form is missing, in words, or ''. */
export function addProblem({ url, day }) {
  if (!String(url ?? '').trim()) return L.outside.urlNeeded;
  return day ? '' : L.outside.dayNeeded;
}
