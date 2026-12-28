// The opening title of a video made from his recording: its words and how long it stands. One rule for the Edit screen (fx.plan.model.js) and the
// finished video (src/media/render.js). Pure.
const READ = Object.freeze({ wordsPerSecond: 2.6, settle: 1 }); // the pace of src/content/hook-timing.js, and a second to see it
const [LEAST, MOST] = [2.5, 5]; // seconds

/** The line of the title: the headline of the first point, else the words of the cover. (It stays when he cuts all of that point: src/content/empty-points.js.) */
export const titleLine = (pkg) => (pkg.scenes[0]?.visual?.type === 'title' ? pkg.scenes[0].visual.headline : pkg.cover?.text);

/** How many seconds it stands: long enough to read, and a little more. */
export function titleSeconds(line) {
  const words = String(line ?? '').split(/\s+/).filter(Boolean).length;
  return Math.min(MOST, Math.max(LEAST, Math.round((words / READ.wordsPerSecond + READ.settle) * 10) / 10));
}
