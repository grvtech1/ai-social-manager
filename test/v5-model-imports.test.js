import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../public');
// W3.2 S7: Approve reuses the old app's pure approve body and tick rules (approve.model.js, qc-accept.model.js).
// UI3 Settings C3 (Operations): the cards turn the app's own error and description texts into plain sentences with the older screens' rule (pure, no DOM; links and paths become [link] and [path]).
// UI3 Settings: the Settings screen draws the older screens' field lists (voice, brand, rules and AI) and uses their edit store and save patch (pure, no DOM).
// UI3 step 9 Picture posts: the state words, file and link rules, and the publish words of the older Posts screen (pure at import, no DOM).
// UI3 Record: the reading lines and text sizes are the older Record screen's own rules (pure, no imports, no DOM).
const allowed = ['videos/review-counts.js', 'stats/best-of.js', 'videos/approve.model.js', 'videos/qc-accept.model.js', 'settings/settings-b.fields.js', 'settings/settings-b.logic.js', 'settings/reel.model.js', 'settings/ai.model.js', 'settings/settings-a.plain.js', 'settings/system.model.js', 'record/record.model.js', 'posts/posts.api.js', 'posts/publish-words.js',
  // UI3 Ideas: the older screen's queue order, drop reasons, Undo window and Later list (pure, no DOM; the Later list is shared with that screen).
  'ideas/ideas.model.js', 'ideas/ideas.later.js',
  // UI3 Comments: the older inbox's row shape, its queue rule, the reply language and the age words (pure, no DOM).
  'inbox/inbox.model.js',
  // UI3 Results as a drawing: the older Stats screen's own median rule (pure drawing rules, no DOM).
  'stats/charts.js'].map(f => 'v2/features/' + f);
// A quoted word ('import' is also a job type) is not a statement, so a quote right before it does not count.
const imports = /(?<!['"])\b(?:import\s*(?:\(\s*)?|from\s*)['"]([^'"]+)['"]/g;

// These imports are the shared status rules. Pin the exact binding and owner, never a general exception.
const existing = new Map([
  ['v5/features/videos/videos.model.js', "import { failures, makingJobs, stage as stageOf } from '../../../v2/shared/status-model.js';"],
  ['v5/features/home/next.model.js', "import { failures, nextAction, stage as stageOf } from '../../../v2/shared/status-model.js';"], // what needs him: the shared kinds, and the order of the scripts
  ['v5/features/record/chooser.model.js', "import { stage, newestFirst } from '../../../v2/shared/status-model.js';"], // which scripts wait for his recording: the shared stage rule
  ['v5/features/comments/comments.model.js', "import { formatHash } from '../../../v2/core/route-parse.js';"], // the address of a comment's own page: the shared address rule (pure)
  ['v5/features/post/post.data.js', "import { currentApproval } from '../../../v2/features/videos/publishing.model.js';"],
]);

// Browser state and network calls belong in routes, views and *.api.js files, never in a model or data file.
const browserState = /\b(?:document|window|localStorage|location)\b|\bfetch\s*\(/;

/** Checks one file's source and returns what it imports. */
function check(file, source) {
  const src = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  // What stands in quotes is a word ('editor.window-preview' is a type of job, 'window' a sort of recording, 'one window or tab' a sentence).
  assert.doesNotMatch(src.replace(imports, '').replace(/'(?:[^'\\\n`$]|\\.)*'/g, "''"), browserState, file);
  return [...src.matchAll(imports)].map(([, spec]) => {
    const target = path.posix.resolve('/' + path.posix.dirname(file), spec).slice(1);
    // Windows resolves any letter case, so the rules compare in lower case.
    const lower = target.toLowerCase();
    assert.doesNotMatch(lower, /(?:^|\/)(?:ui\/|core\/(?:dom|store)(?:\.js|$))/, file);
    if (file.startsWith('v5/') && lower.startsWith('v2/') && !allowed.includes(lower)) {
      const prior = existing.get(file);
      assert.ok(prior?.includes("'" + spec + "'") && src.split(/\r?\n/).includes(prior) &&
        src.split(spec).length === 2, file + ' -> ' + target);
    }
    return target;
  });
}

function inspect(file, follow) {
  const targets = check(file, fs.readFileSync(path.join(root, file), 'utf8'));
  if (follow) for (const target of targets) inspect(target, false);
}

test('the guard catches browser state, network calls and a mixed-case import', () => {
  const file = 'v5/features/a/a.model.js';
  for (const source of ['localStorage.getItem(1);', 'const hash = location.hash;', "await fetch('/x');",
    "import b from '../../UI/button.js';", "import d from '../../../v2/core/DOM.js';",
    "import m from '../../../V2/features/stats/stats.model.js';"]) {
    assert.throws(() => check(file, source), /a\.model|->/, source);
  }
  assert.deepEqual(check(file, "export const BY = ['import', 'reels.render'];"), []);
  assert.deepEqual(check(file, "export const N = { 'editor.window-preview': 'A part' };"), []);
  assert.throws(() => check(file, "const w = { at: window.name };"), /a\.model/);
  assert.deepEqual(check(file, "export const A = { one: 'Recording one window or tab', surface: 'window' };"), []);
  assert.throws(() => check(file, "const A = `it's ${window.name}, isn't it`;"), /a\.model/);
  assert.doesNotThrow(() => check(file, "import { a } from '../../../v2/features/stats/best-of.js'; const fetched = 1;"));
});

test('v5 models and data modules and their direct imports stay independent of browser state', () => {
  const files = fs.readdirSync(path.join(root, 'v5'), { recursive: true });
  for (const file of files.filter(f => /\.(?:model|data)\.js$/.test(f))) inspect('v5/' + file.replaceAll('\\', '/'), true);
});
