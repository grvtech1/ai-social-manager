// Counts from qcView, independent of the wording used on each screen.
export function reviewCounts({ passed, warns, manual }) {
  return { passed: passed.length, warns: warns.length, manual: manual.length };
}
