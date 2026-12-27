// What the app learned, "A table you made yourself": the five columns, the empty table to save, and the server's look in words. Pure.
import { LEARN as L } from '../../strings/en.learned.js';
import { fill } from './age.js';

const T = L.bring;
const SHOWN_BAD = 10;

const COLUMNS = Object.freeze(['platform', 'post', 'metric', 'value', 'as_of']);
export const EMPTY_TABLE = `${COLUMNS.join(',')}\n`;
export const EXAMPLE_LINE = 'instagram,your post link,views,1200,2026-12-20';

const firstLine = (csv) => String(csv).split(/\r?\n/).find((l) => l.trim()) ?? '';
/** Whether the first line names all five columns, in any order. */
export function isTable(csv) {
  const header = firstLine(csv).split(',').map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
  return COLUMNS.every((c) => header.includes(c));
}

/** Why a chosen table cannot be looked at, or ''. */
export function tableProblem(csv) {
  if (!isTable(csv)) return T.notTable;
  return String(csv).split(/\r?\n/).filter((l) => l.replace(/[,;"\s]/g, '')).length < 2 ? T.emptyTable : '';
}

export function tableLook(result) {
  const adding = result.found.filter((f) => f.add > 0);
  const bad = result.errors.slice(0, SHOWN_BAD).map((e) => fill(T.line, { n: e.line, why: e.error }));
  return {
    count: result.imported,
    lines: [
      fill(T.willAdd, { n: result.imported, m: adding.length }),
      ...(result.alreadyThere ? [fill(T.already, { n: result.alreadyThere })] : []),
      ...(result.rejected ? [fill(T.badLines, { n: result.rejected })] : []),
    ],
    bad: result.rejected > bad.length ? [...bad, fill(T.moreLines, { n: result.rejected - bad.length })] : bad,
    rows: result.found.map((f) => fill(f.already ? T.rowAlready : T.row, { title: f.title || L.video.noTitle, platform: L.platform[f.platform] ?? f.platform, add: f.add, already: f.already })),
    add: result.imported === 1 ? T.addOne : fill(T.add, { n: result.imported }),
  };
}
