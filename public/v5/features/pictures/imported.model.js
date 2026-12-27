// What the checks of an imported design found, in plain words. The server writes exactly three sentences (src/imageposts/import-save.js savedProblems;
// test/v5-pictures-imported.test.js pins them). Pure: a sentence in, a sentence out.
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';

const P = MORE.imported.problem;
const FORMS = Object.freeze([
  [/^The saved slides are missing \((\d+) of (\d+)\)\.$/, (m) => fmt(P.count, { have: m[1], all: m[2] })],
  [/^Slide (\d+): the picture is missing or changed after it was saved\.$/, (m) => fmt(P.slide, { n: m[1] })],
  [/^Picture @(.+): the photo is missing or changed after it was saved\.$/, (m) => fmt(P.photo, { name: m[1] })],
]);

/** The plain sentence for one of the server's, or null when `text` is not one of them (his own note, another message). */
export function problemWords(text) {
  for (const [form, say] of FORMS) {
    const m = form.exec(String(text ?? ''));
    if (m) return say(m);
  }
  return null;
}
