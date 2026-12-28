// UI3: the videos he adds from files, as a list. Used by "Edit your recording", Record, Takes and Edit. Pure: no DOM, no network; a file
// is { name, size, lastModified }. Every function gives a new list back.
// A row: { id, file, name, size, at, seconds, picture, state, share, problem, unsure, late }.
//   picture  undefined = the browser still reads the file | 'blob:…' its still | '' this browser cannot show it (the app can still read it)
//   state    'ready' | 'sending' (share 0..1 of its bytes) | 'saved' | 'failed' (problem = { key, why }, see problems.model.js)
//   unsure   the answer was lost: the app may have it, so that is asked before it is sent again
//   late     saved after a file filmed later: the app keeps takes in the order they came
import { ADD } from '../../strings/en.add.js';
import { fmt } from '../../strings/en.js';
import { sizeText as smallSize } from '../files/add.model.js';
import { lengthText } from '../files/files.model.js';

// What the server takes (src/web/api-content.js take_video; src/content/takes-job.js MAX_TAKES).
export const ACCEPT = 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm';
const TYPES = /\.(mp4|mov|webm)$/i;
const MAX_BYTES = 2e9;
const MAX_FILES = 30;

export const EMPTY = Object.freeze({ rows: Object.freeze([]), seq: 0 });

const listOf = (list, rows) => Object.freeze({ ...list, rows: Object.freeze(rows) });
const patch = (list, id, change) => (list.rows.some((r) => r.id === id) ? listOf(list, list.rows.map((r) => (r.id === id ? Object.freeze({ ...r, ...change }) : r))) : list);
/** The time a video was filmed is its file's own date; two of the same moment go by name (IMG_9 before IMG_10). */
const byTime = (a, b) => a.at - b.at || a.name.localeCompare(b.name, 'en', { numeric: true });
const sameFile = (row, file) => row.name === file.name && row.size === file.size && row.at === file.lastModified;
const problemOf = (file) => (!TYPES.test(file.name) ? 'type' : !(file.size > 0) ? 'empty' : file.size > MAX_BYTES ? 'big' : null);

/**
 * Adds files. `taken` = the takes the video has already. -> { list, left: [{ name, key }] }: what was left out and why
 * ('type' | 'empty' | 'big' | 'twice' | 'many'). One wrong file never stops the others.
 */
export function addFiles(list, files, { taken = 0 } = {}) {
  const left = [];
  const fresh = [];
  for (const file of files) {
    const key = problemOf(file) ?? ([...list.rows, ...fresh].some((r) => sameFile(r, file)) ? 'twice' : null);
    if (key) left.push({ name: file.name, key });
    else fresh.push({ file, name: file.name, size: file.size, at: file.lastModified });
  }
  fresh.sort(byTime);
  const room = Math.max(0, MAX_FILES - taken - list.rows.length);
  const rows = fresh.slice(0, room).map((r, i) => Object.freeze({ ...r, id: list.seq + i + 1, seconds: null, picture: undefined, state: 'ready', share: 0, problem: null, unsure: false, late: false }));
  const saved = list.rows.filter((r) => r.state === 'saved');
  const open = [...list.rows.filter((r) => r.state !== 'saved'), ...rows].sort(byTime);
  return { list: Object.freeze({ rows: Object.freeze([...saved, ...open]), seq: list.seq + rows.length }), left: [...left, ...fresh.slice(room).map((r) => ({ name: r.name, key: 'many' }))] };
}

/** What was left out, one sentence each; the ones too many are one sentence together. */
export function leftWords(left) {
  const many = left.filter((l) => l.key === 'many');
  const said = left.filter((l) => l.key !== 'many').map((l) => fmt(ADD.left[l.key], l));
  return many.length > 1 ? [...said, fmt(ADD.left.manyMore, { n: many.length })] : [...said, ...many.map((l) => fmt(ADD.left.many, l))];
}

/** What the browser found in the file: its length (null: not known) and its still ('' : none). */
export const look = (list, id, { seconds, picture }) => patch(list, id, { seconds, picture });
export const leaveOut = (list, id) => (list.rows.find((r) => r.id === id)?.state === 'sending' ? list : listOf(list, list.rows.filter((r) => r.id !== id)));

export const sending = (list, id) => patch(list, id, { state: 'sending', share: 0, problem: null });
export const share = (list, id, part) => patch(list, id, { share: part });
export const failed = (list, id, { unsure = false, ...problem }) => patch(list, id, { state: 'failed', problem, unsure });
export const again = (list, id) => patch(list, id, { state: 'ready', share: 0, problem: null });
export function saved(list, id) {
  const at = list.rows.findIndex((r) => r.id === id);
  return patch(list, id, { state: 'saved', share: 1, problem: null, unsure: false, late: list.rows.slice(at + 1).some((r) => r.state === 'saved') });
}

/** The name a file goes with: its end, because the app keeps at most 100 signs of a name and reads the type from it. */
export const sentName = (file) => file.name.slice(-100);
/** The app writes other signs than letters and digits its own way (safeFilename in src/core/util.js), so only those are compared. */
const bare = (name) => name.replace(/[^A-Za-z0-9]/g, '');
/** Whether the file of this row is among the takes after all: `before` and `now` = the names of the video's takes before this list, and now. */
export function arrived(list, row, before, now) {
  const times = (names) => names.filter((name) => bare(name) === bare(sentName(row))).length;
  return times(now) > times(before) + times(list.rows.filter((r) => r.state === 'saved').map(sentName));
}
export const waiting = (list) => list.rows.filter((r) => r.state === 'ready');
export const counts = (list) => {
  const of = (state) => list.rows.filter((r) => r.state === state).length;
  return { files: list.rows.length, saved: of('saved'), failed: of('failed'), waiting: of('ready') };
};

export const sizeText = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : smallSize(bytes));
/** "2:05, 1.2 GB"; only the size while the length is not known. */
export const rowWords = (row) => [lengthText(row.seconds), sizeText(row.size)].filter(Boolean).join(', ');

/** "3 videos, 4:20 long". The sum is said once every file was read, and as "at least" when the length of one is not known. */
export function totalWords(list) {
  const { rows } = list;
  if (!rows.length) return '';
  const files = rows.length === 1 ? ADD.one : fmt(ADD.many, { n: rows.length });
  const seconds = rows.reduce((sum, r) => sum + (r.seconds ?? 0), 0);
  if (!seconds || rows.some((r) => r.picture === undefined)) return files;
  return fmt(rows.every((r) => r.seconds) ? ADD.total : ADD.totalLeast, { files, length: lengthText(seconds) });
}

/** The words of the row on its way: "42%", then that the app checks the file (all bytes are there; its answer is not). */
export const shareWords = (row) => (row.share >= 1 ? ADD.checking : `${Math.floor(row.share * 100)}%`);
/** "Saving 2 of 3" while one is on its way, else ''. */
export function savingWords(list) {
  const at = list.rows.findIndex((r) => r.state === 'sending');
  return at < 0 ? '' : fmt(ADD.saving, { n: at + 1, of: list.rows.length });
}
