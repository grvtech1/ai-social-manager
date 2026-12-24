// UI3 step 5b (F14): puts the folded decisions on the page: each row's line is written only when it changed (the focus stays on Change), and
// its fields are hidden, never thrown away, so his typing and every open question stay as they are.
import { planRowView } from './plan.view.js';

export function createPlanDraw($) {
  let shown = {};
  return (rows) => {
    for (const row of rows) {
      const line = String(planRowView(row));
      if (shown[row.key] !== line) {
        $(`#ph-${row.key}`).innerHTML = line;
        shown = { ...shown, [row.key]: line };
      }
      $(`#pb-${row.key}`).hidden = !row.open;
    }
  };
}
