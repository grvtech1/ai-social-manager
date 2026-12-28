// A sentence is named by its place, "point:sentence" (src/edit/lines.js), and another opening, its Undo and its Redo give the places new names. A change is made at his press
// and sent in its turn: by then its name can be that of another sentence. Pure.

const same = (a, b) => a.takeId === b.takeId && a.start === b.start;
const namesIn = (command) => command.lineIds ?? (command.lineId ? [command.lineId] : []);

/** The lines of the take plan as the server holds them now. */
export const linesOf = (state) => state?.raw?.editor?.project?.package?.takePlan?.lines ?? [];

/** Whether one of the sentences these commands name (`before`: the lines at his press) stands under another name in `now`. A sentence that only took another telling keeps its name. */
export function renamed(before, now, commands) {
  if (before === now) return false;
  return commands.flatMap(namesIn).some((id) => {
    const line = before.find((l) => l.id === id);
    if (!line?.takeId) return false;
    const still = now.find((l) => l.id === id);
    if (still?.takeId && same(still, line)) return false; // two sentences can play the same words ("Use this one")
    const there = now.find((l) => l.takeId && same(l, line));
    return Boolean(there) && there.id !== id;
  });
}
