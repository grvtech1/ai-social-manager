// App v5: the four groups of the shared stages (Scripts, Making, Ready, Posted) and the screen a video of each group opens. Home's next items
// and My videos both link with it. Pure and immutable: no DOM, no network.

export const COLUMNS = Object.freeze([
  { key: 'scripts', stages: ['idea', 'writing', 'record'] },
  { key: 'making', stages: ['editing', 'review'] },
  { key: 'ready', stages: ['ready', 'scheduled', 'publishing'] },
  { key: 'posted', stages: ['live', 'learned'] },
].map((c) => Object.freeze({ ...c, stages: Object.freeze(c.stages) })));

/** The column key of a stage name, or null. */
export const columnOf = (stageName) => COLUMNS.find((c) => c.stages.includes(stageName))?.key ?? null;

// Ready and Posted videos open the Post screen; a video in review, one that could not be made and one the app is making open Check, which says how far it is
// (GET /api/content/:id `making`) and has the button that goes on from there. A video in Scripts opens the Script screen (P1B),
// except one Edit can open. `editable` (src/web/content-list.js editableVersions) means "his recording OR a lines video": the list
// has no flag that tells the two apart in Scripts, so a lines video there opens Edit too.
/** The screen a board row opens ('post', 'edit', 'script', 'review'), or '' for none. */
export const linkOf = (row, colKey) => {
  if (colKey === 'ready' || colKey === 'posted') return 'post';
  if (colKey === 'scripts') return row.editable ? 'edit' : 'script';
  if (colKey === 'making') return 'review';
  return '';
};
