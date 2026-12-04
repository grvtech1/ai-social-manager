// R4-V2 plan X9: a v2 page has exactly two live regions of its own (#announce-polite and #alert-region in index.html; test/v2-route-parse.test.js
// checks the markup). This test checks the SOURCE: nothing else in public/v2 may create a live region, except the places listed below, each
// with its reason. Dependency-free.
//
// THE DOCUMENTED EXCEPTION, "one status inside a modal": a modal dialog makes the rest of the page inert, and a screen reader does not read
// a live region that is outside an open modal, so the page's two regions are silent while a dialog is open (the pp-dialog header says the same).
// A dialog that has something to say after it opened (a job finishing, a refusal) may therefore carry ONE live element of its own, INSIDE
// the dialog, removed with it, and it says each change once. Adding one more place needs a line in ALLOWED, with a reason, and a review.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const V2 = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'public', 'v2');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
});
const withoutComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

// what CREATES a live region (removing one, or a comment about one, is not creating)
const CREATES = [
  /(?<![[\w-])role\s*=\s*\\?["'](?:status|alert|log)\\?["']/g, // markup: role="status" (not a selector such as [role="status"])
  /role\s*:\s*['"](?:status|alert|log)['"]/g, // h(doc, 'p', { role: 'status' })
  /setAttribute\(\s*['"]role['"]\s*,\s*['"](?:status|alert|log)['"]/g,
  /setAttribute\(\s*['"]aria-live['"]/g,
  /aria-live\s*=\s*["']/g,
];
export const found = (src) => CREATES.reduce((n, re) => n + [...withoutComments(src).matchAll(re)].length, 0);

const ALLOWED = Object.freeze({
  'app.js': { count: 2, kind: 'page', why: 'the legacy toast host: the router switches role=status and aria-live on for a v1 page and off again on a v2 page' },
  'features/settings/accounts.token.js': { count: 1, kind: 'modal', why: 'one role=alert INSIDE the token dialog: its message must be spoken while the modal is open (Opus accepted this)' },
  'ui/keys-sheet.js': { count: 1, kind: 'modal', why: 'one status inside the keyboard sheet, for the count and the result of its own list' },
  'ui/pp-command.js': { count: 1, kind: 'modal', why: 'one status inside the command bar, for how many results match' },
  'ui/shell/bottom-nav.js': { count: 1, kind: 'modal', why: 'one status inside the More sheet' },
  'ui/new-video-chooser.js': { count: 1, kind: 'modal', why: 'one polite region INSIDE the New video chooser dialog for its list loading and loaded states; the dialog removes it with itself' },
  'shared/publish-sheet.js': { count: 1, kind: 'modal', why: 'one status inside the Publish sheet for the 90 s Facebook cut and the upload start: each state (making, needs review, ready, failed, publishing started) is said once; the sheet removes it with itself' },
});

test('only the listed places create a live region; each has its documented reason', () => {
  const seen = {};
  for (const file of files(V2)) {
    const n = found(fs.readFileSync(file, 'utf8'));
    if (n > 0) seen[path.relative(V2, file).split(path.sep).join('/')] = n;
  }
  const expected = Object.fromEntries(Object.entries(ALLOWED).map(([f, a]) => [f, a.count]));
  assert.deepEqual(seen, expected, 'a new live region in public/v2 needs a line in ALLOWED with its reason (the page has exactly two; a modal may add ONE inside itself)');
  for (const [file, a] of Object.entries(ALLOWED)) assert.ok(a.why.length >= 30 && ['page', 'modal'].includes(a.kind), `${file}: say why`);
});

test('the detector counts what creates a live region and ignores what removes one or only talks about one', () => {
  assert.equal(found('<p role="status" data-status></p>'), 1);
  assert.equal(found("h(doc, 'p', { class: 'u-sr-only', role: 'status' })"), 1);
  assert.equal(found("el.setAttribute('role', 'alert')"), 1);
  assert.equal(found("el.setAttribute('aria-live', 'polite')"), 1);
  assert.equal(found('<div aria-live="polite"></div>'), 1);
  assert.equal(found("el.removeAttribute('role'); el.removeAttribute('aria-live');"), 0);
  assert.equal(found('// the message sits INSIDE the dialog with role="alert"'), 0);
  assert.equal(found('const live = document.querySelectorAll(\'[role="status"]\')'), 0, 'a query is not a creation');
});

test('the Publish sheet creates its one status inside the form body, not on the page', () => {
  const src = fs.readFileSync(path.join(V2, 'shared', 'publish-sheet.js'), 'utf8');
  assert.match(src, /role:\s*'status',\s*id:\s*'pub-live'/);
  assert.doesNotMatch(src, /document\.body\.(append|appendChild)\([^)]*pub-live/);
});
