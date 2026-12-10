// App v5 P1C (PR C4): the Edit screen's change queue. Every change runs one at a time, in order, so each one sends the
// newest rev. A step that throws (even while drawing after its save) goes to onCrash and never stops the steps after it:
// the promise add() returns always settles.

/** onCrash(err): shows what went wrong. If it throws too, the error goes to the page's error report (never lost). */
export function createQueue(onCrash) {
  let tail = Promise.resolve();
  const report = (err) => {
    try {
      onCrash(err);
    } catch (again) {
      globalThis.reportError?.(again);
    }
  };
  const add = (task) => {
    tail = tail.then(task).catch(report);
    return tail;
  };
  return Object.freeze({ add });
}
