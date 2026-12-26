// What the app learned: bringing in an export file. Pure: the request for the look and the add, and the look in words.
import { LEARN as L } from '../../strings/en.learned.js';
import { dayText, fill } from './age.js';

const T = L.bring;
export const MAX_BYTES = 4_000_000; // the server takes 5 MB of request, the text grows a little on the way

const pad = (n) => String(n).padStart(2, '0');
/** yyyy-mm-dd of a time, local. */
export const dayValue = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/**
 * When the numbers are from: the file's own time when the day is the file's day, else the end of the day he chose (never later than now).
 * The same file gives the same time, so reading it again finds its readings already there.
 */
export function asOfFor(day, fileTime, now = Date.now()) {
  if (!day || day === dayValue(fileTime)) return new Date(Math.min(fileTime, now)).toISOString();
  return new Date(Math.min(new Date(`${day}T23:59:00`).getTime(), now)).toISOString();
}

export const importBody = ({ csv, platform, day, fileTime }, { dryRun = false, now = Date.now() } = {}) => ({
  csv, platform: platform || null, asOf: asOfFor(day, fileTime, now), ...(dryRun ? { dryRun: true } : {}),
});

/** The server's look, in words. */
export function lookModel(result, { day }) {
  const platform = L.platform[result.platform] ?? result.platform;
  const adding = result.found.filter((f) => f.add > 0);
  return {
    count: result.observations,
    lines: [
      fill(T.willAdd, { n: result.observations, m: adding.length }),
      fill(T.from, { platform, day: dayText(`${day}T12:00:00`) }),
      ...(result.alreadyThere ? [fill(T.already, { n: result.alreadyThere })] : []),
      ...(result.skippedRows - result.beforePost > 0 ? [fill(T.skipped, { n: result.skippedRows - result.beforePost })] : []),
      ...(result.beforePost ? [fill(T.early, { n: result.beforePost })] : []),
      ...(result.ignoredColumns.length ? [fill(T.ignored, { list: result.ignoredColumns.join(', ') })] : []),
    ],
    rows: result.found.map((f) => fill(f.already ? T.rowAlready : T.row, { title: f.title || L.video.noTitle, platform, add: f.add, already: f.already })),
    add: result.observations === 1 ? T.addOne : fill(T.add, { n: result.observations }),
  };
}
