// App v5 P1A: the Home board. Videos from the shared status model (the same ones v2's snapshot() counts) go into 4 columns.
// Pure and immutable: no DOM, no network.
import { stage as stageOf, newestFirst } from '../../../v2/shared/status-model.js';
import { STRINGS, fmt } from '../../strings/en.js';

const B = STRINGS.board;
const PLATFORM_NAME = Object.freeze({ instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook' });
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const TONE = Object.freeze({ review: 'warn' });

export const COLUMNS = Object.freeze([
  { key: 'scripts', label: B.scripts, stages: ['idea', 'writing', 'record'] },
  { key: 'making', label: B.making, stages: ['editing', 'review'] },
  { key: 'ready', label: B.ready, stages: ['ready', 'scheduled', 'publishing'] },
  { key: 'posted', label: B.posted, stages: ['live', 'learned'] },
].map((c) => Object.freeze({ ...c, stages: Object.freeze(c.stages) })));

/** The column key of a stage name, or null. */
export const columnOf = (stageName) => COLUMNS.find((c) => c.stages.includes(stageName))?.key ?? null;

function noteOf(video, s) {
  if (s === 'live' || s === 'learned') {
    const names = [...new Set(video.posts.filter((p) => p.state === 'published').map((p) => PLATFORM_NAME[p.platform]).filter(Boolean))];
    return names.length ? fmt(B.note.livePlatforms, { platforms: LIST.format(names) }) : B.note.live;
  }
  return B.note[s] ?? '';
}

const toRow = (video) => {
  const s = stageOf(video);
  return Object.freeze({ id: video.id, title: video.title, lang: video.lang, coverUrl: video.coverUrl ?? null, stage: s, note: noteOf(video, s), tone: TONE[s] ?? '', editable: video.editable === true, fromRecording: video.fromRecording === true, failed: video.state === 'failed' });
};

/**
 * Video[] -> { total, searching, columns: [{ key, label, count, rows, hidden }] }. `limit` rows per column (newest first);
 * `search` keeps the videos whose title holds it (any case). Cancelled videos (no stage) are not on the board.
 */
export function buildBoard(videos = [], { limit = 3, search = '' } = {}) {
  const q = String(search ?? '').trim().toLowerCase();
  const shown = videos.filter((v) => stageOf(v) !== null && (!q || v.title.toLowerCase().includes(q)));
  const columns = COLUMNS.map((c) => {
    const all = newestFirst(shown.filter((v) => c.stages.includes(stageOf(v))));
    const rows = Object.freeze(all.slice(0, limit).map(toRow));
    return Object.freeze({ key: c.key, label: c.label, count: all.length, rows, hidden: all.length - rows.length });
  });
  return Object.freeze({ total: shown.length, searching: q !== '', columns: Object.freeze(columns) });
}

// Ready and Posted videos open the Post screen; a video in review, or one that could not be made, opens Review (W3.2 S4: it can be made again there); videos being made open the Make screen (P1D), except one that starts from his recording:
// it has no script to make shots from, so it opens the Edit screen (P1C). A video in Scripts opens the Script screen (P1B),
// except one Edit can open. `editable` (src/web/content-list.js editableVersions) means "his recording OR a lines video": the list
// has no flag that tells the two apart in Scripts, so a lines video there opens Edit too. `fromRecording` is the recording only.
/** The screen a board row opens ('post', 'edit', 'script', 'review', 'make'), or '' for none. */
export const linkOf = (row, colKey) => {
  if (colKey === 'ready' || colKey === 'posted') return 'post';
  if (colKey === 'scripts') return row.editable ? 'edit' : 'script';
  if (colKey === 'making') return row.stage === 'review' || row.failed ? 'review' : row.fromRecording ? 'edit' : 'make';
  return '';
};
