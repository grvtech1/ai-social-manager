// A series name that promises a length ("AI in 30 Seconds", "Under a Minute"): how many seconds it promises, 0 for none.
// Read by the quality checks (src/qc/run.js), by a new recording (no such series is picked for it) and by Edit. Pure.
export function promisedSeconds(name) {
  const said = /(\d+)\s*(sec|min)(?:s|onds?|utes?)?\b/i.exec(String(name ?? ''));
  if (said) return Number(said[1]) * (said[2].toLowerCase() === 'min' ? 60 : 1);
  return /minute/i.test(String(name ?? '')) ? 60 : 0;
}

/** The first series that promises no length, or null: a talk he recorded is as long as he talked. */
export const seriesWithoutLength = (series) => (series ?? []).find((s) => !promisedSeconds(s.name)) ?? null;
