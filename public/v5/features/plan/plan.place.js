// UI3 step 11: the open sheet of a scene takes its own row right under the row of its print. The sheet follows its print in the
// page (so Tab goes from a print into its sheet); the prints that start lower are marked `after`, and plan.css orders them below it.

export function placeSheet(root) {
  const strip = root.querySelector('.pl-strip');
  if (!strip?.querySelector(':scope > .pl-sheet')) return; // no sheet in the row (beside the prints, or closed)
  const shots = [...strip.querySelectorAll(':scope > .pl-shot')];
  shots.forEach((shot) => shot.classList.remove('after'));
  const open = shots.find((shot) => shot.classList.contains('on'));
  if (!open) return;
  const row = open.offsetTop;
  const lower = shots.filter((shot) => shot.offsetTop > row + 1); // measured before any mark changes the layout
  lower.forEach((shot) => shot.classList.add('after'));
}
