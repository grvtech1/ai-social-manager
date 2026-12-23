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
