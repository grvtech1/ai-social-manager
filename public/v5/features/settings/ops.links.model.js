// App v5 (UI3 E1): the links of the videos he posted by hand (the file posted_urls.csv of a week's folder), read on the page only to SHOW its lines before
// he sends them, and the app's answer about each line afterwards. The text is cut into lines by the app's own rules (src/core/csv.js; a test holds the two
// together), so what he sees is what the app will read. Links are never opened and never made into something to press. Pure: no DOM, no network.
import { opsRoutines } from '../../strings/en.ops-routines.js';
import { clip, countOf, isObject, plainLine, plural } from './ops.text.model.js';

const L = opsRoutines.week.links;
const COLUMNS = Object.freeze(['content_id', 'platform', 'url']);
const MAX_ROWS = 500; // the app's own limit, with the line of names
export const MAX_CHARS = 400_000; // the app takes 500 KB in one request

/** The lines of a CSV text as lists of cells: quotes, commas and line breaks inside quotes; a line with nothing in it is left out. */
function cellsOf(text) {
  const s = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.some((x) => x.trim() !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; } else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      endRow();
    } else cell += c;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}

const bad = (why) => Object.freeze({ ok: false, why });

/** The text of the file -> { ok: true, lines: [{ line, id, title, platform, url }], links, empty } or { ok: false, why: 'empty' | 'big' | 'other' }. */
export function readLinks(text) {
  if (typeof text !== 'string' || !text.trim()) return bad('empty');
  if (text.length > MAX_CHARS) return bad('big');
  const [header = [], ...rows] = cellsOf(text);
  if (COLUMNS.some((name) => !header.includes(name))) return bad('other');
  if (rows.length >= MAX_ROWS) return bad('big');
  const at = (row, name) => (row[header.lastIndexOf(name)] ?? '').trim(); // a name that stands twice: the last one counts, as in the app
  const lines = rows.map((row, i) => Object.freeze({ line: i + 2, id: at(row, 'content_id'), title: clip(at(row, 'title'), 90), platform: at(row, 'platform'), url: at(row, 'url') }));
  const links = lines.filter((l) => l.url).length;
  return Object.freeze({ ok: true, lines: Object.freeze(lines), links, empty: lines.length - links });
}

export const platformName = (platform) => (Object.hasOwn(L.platforms, platform) ? L.platforms[platform] : clip(platform, 30));

// The app's own reasons (src/publishing/publisher.js, post-url.js), said in words he can act on. Another reason comes through as one plain line.
const REASONS = Object.freeze([
  [/only approved content/i, L.why.noOk],
  [/is not selected for this video/i, L.why.notMeant],
  [/already recorded/i, L.why.already],
  [/not found/i, L.why.unknown],
  [/full post url|use the https|is not an? \w+ url|post id in that url|fb\.watch|unknown platform/i, L.why.notALink],
]);
const reasonOf = (error) => REASONS.find(([re]) => re.test(String(error)))?.[1] ?? plainLine(error);

/** The app's answer { recorded, skipped, errors[] } with the lines that were sent -> { recorded, text, head, refused: [{ line, title, platform, why }] }, or null when it cannot be read. */
export function linksOutcome(answer, lines = []) {
  const recorded = countOf(answer?.recorded);
  const skipped = countOf(answer?.skipped);
  if (recorded === null || skipped === null || !Array.isArray(answer.errors)) return null;
  const refused = answer.errors.filter(isObject).map((e) => {
    const sent = lines.find((l) => l.line === e.line);
    return Object.freeze({ line: countOf(e.line), title: sent?.title ?? '', platform: sent ? platformName(sent.platform) : '', why: reasonOf(e.error) });
  });
  const text = [recorded ? plural(recorded, L.done) : L.done.none, skipped ? plural(skipped, L.skipped) : ''].filter(Boolean).join(' ');
  return Object.freeze({ recorded, text, head: refused.length ? plural(refused.length, L.refused) : '', refused: Object.freeze(refused) });
}
