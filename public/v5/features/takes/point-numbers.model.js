// One number for one thing on every screen: a "line" is a point of the script, numbered as Record, the printed sheet, Script
// and Make number it. The take plan has a row for each sentence, and one point can hold several. Pure.
const pointOf = (row) => row.sceneId ?? row.id;

/**
 * scenes: the takes answer's `lines` ([{ n, sceneId }]). rows: the plan's lines or points, in script order.
 * -> (row) => the number of its point. A point the script no longer has is counted by its place in the plan.
 */
export function pointNumbers(scenes = [], rows = []) {
  const seen = [...new Set(rows.map(pointOf))];
  return (row) => scenes.find((s) => s.sceneId === pointOf(row))?.n ?? seen.indexOf(pointOf(row)) + 1;
}
