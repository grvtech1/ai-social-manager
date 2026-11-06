// R4-V2 wave 4 integration: the nine wave-4 branches were built apart and share strings, one bridges.css and a few modules. Two JavaScript object literals with the
// same key silently keep the LAST one, so a merge can drop a sentence without any error: this test reads the strings source and fails on a repeated key in any
// one block. It also pins the seams between two of the features (Posts slide commands, Publish sheet extras) so a later change cannot join them by accident.
// Dependency-free: node built-ins only. Run: node --test test/v2-wave4-integration.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const V2 = new URL('../public/v2/', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, V2), 'utf8');

/** Every key that appears twice inside ONE object literal of `src`, as "block.path.key". Comments and strings are skipped; the walk must end balanced. */
function repeatedKeys(src) {
  const found = [];
  const stack = [];
  let lastKey = '';
  let propStart = false;
  let i = 0;
  const top = () => stack[stack.length - 1];
  const skipSpace = () => {
    for (;;) {
      if (/\s/.test(src[i] ?? '')) i += 1;
      else if (src[i] === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i += 1; }
      else if (src[i] === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; }
      else return;
    }
  };
  const readQuoted = () => {
    const q = src[i];
    let s = '';
    i += 1;
    while (i < src.length && src[i] !== q) { if (src[i] === '\\') { s += src[i + 1]; i += 2; } else { s += src[i]; i += 1; } }
    i += 1;
    return s;
  };
  while (i < src.length) {
    skipSpace();
    const ch = src[i];
    if (ch === undefined) break;
    if (ch === '{') { stack.push({ obj: true, keys: new Set(), path: [...(top()?.path ?? []), lastKey].filter(Boolean) }); propStart = true; lastKey = ''; i += 1; continue; }
    if (ch === '(' || ch === '[') { stack.push({ obj: false }); propStart = false; i += 1; continue; }
    if (ch === '}' || ch === ')' || ch === ']') { stack.pop(); propStart = false; i += 1; continue; }
    if (ch === ',') { propStart = Boolean(top()?.obj); i += 1; continue; }
    if (propStart && (ch === "'" || ch === '"' || /[A-Za-z_$]/.test(ch))) {
      let key;
      if (ch === "'" || ch === '"') key = readQuoted();
      else { const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i)); key = m[0]; i += key.length; }
      skipSpace();
      if (src[i] === ':') {
        const here = top();
        if (here.keys.has(key)) found.push([...here.path, key].join('.'));
        here.keys.add(key);
        lastKey = key;
        i += 1;
      }
      propStart = false;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { readQuoted(); propStart = false; continue; }
    propStart = false;
    i += 1;
  }
  assert.equal(stack.length, 0, 'the walk ended balanced (a regex literal or a template with ${} would confuse it)');
  return found;
}

test('the key scanner itself: finds a repeated key in one block, ignores the same key in two blocks, strings and comments', () => {
  assert.deepEqual(repeatedKeys("const A = { a: 1, b: { c: 'x: 2', c: 3 }, d: { c: 1 } }; // a: 9"), ['b.c']);
  assert.deepEqual(repeatedKeys('const A = { a: [1, { z: 1 }, { z: 2 }], /* a: 1 */ b: fmt(1, { y: 1 }), "q": 1 };'), []);
  assert.deepEqual(repeatedKeys("const A = { x: 1, 'x': 2, ...rest, y };"), ['x']);
});

test('strings/en.js and strings/en.settings.js: no key is written twice in one block (a merge must not silently drop a sentence)', () => {
  assert.deepEqual(repeatedKeys(read('strings/en.js')), []);
  assert.deepEqual(repeatedKeys(read('strings/en.settings.js')), []);
});

test('both strings files stay under the 800-line guide', () => {
  for (const f of ['strings/en.js', 'strings/en.settings.js']) assert.ok(read(f).split('\n').length < 800, f);
});

test('the wave-4 sentences from every branch are all in the merged STRINGS (one spot check per feature)', async () => {
  const { STRINGS } = await import('../public/v2/strings/en.js');
  assert.ok(JSON.stringify(STRINGS.posts).includes('Move slide {n} up'), 'posts: slide move');
  assert.ok(JSON.stringify(STRINGS.posts).includes('Duplicate slide {n}'), 'posts: slide duplicate');
  assert.ok(JSON.stringify(STRINGS.ideas).includes('Press R to say why'), 'ideas: drop reason');
  assert.ok(JSON.stringify(STRINGS.videos).includes('moreTools'), 'videos: More tools link');
  assert.equal(STRINGS.inbox.said.later, 'Moved to the back of the queue.', 'inbox: its own later sentence (Ideas has its own)');
  assert.ok(JSON.stringify(STRINGS.ideas).includes('It stays there next time too.'), 'ideas: later is remembered');
  assert.ok(JSON.stringify(STRINGS.automations).includes('Only on the laptop'), 'automations: phone lock');
});

// ---------- the seams ----------
const importsOf = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
const filesIn = (rel) => fs.readdirSync(new URL(rel, V2), { recursive: true }).filter((f) => String(f).endsWith('.js')).map((f) => path.join(new URL(rel, V2).pathname.replace(/^\/([A-Za-z]:)/, '$1'), String(f)));

test('Posts slide commands and the Publish sheet extras do not touch each other: no import either way', () => {
  const posts = filesIn('features/posts/');
  assert.ok(posts.length >= 4);
  for (const f of posts) for (const spec of importsOf(f)) assert.doesNotMatch(spec, /publish-sheet|publish-extras/, `${path.basename(f)} imports ${spec}`);
  const sheet = filesIn('shared/').filter((f) => /publish-(sheet|extras)\.js$/.test(f));
  assert.equal(sheet.length, 2);
  for (const f of sheet) for (const spec of importsOf(f)) assert.doesNotMatch(spec, /features\/posts\//, `${path.basename(f)} imports ${spec}`);
});

test('the Publish sheet extras words are not part of STRINGS, so the Posts words cannot collide with them', async () => {
  const { TRIAL_TEXT } = await import('../public/v2/shared/publish-extras.js');
  const { STRINGS } = await import('../public/v2/strings/en.js');
  assert.ok(Object.isFrozen(TRIAL_TEXT));
  const all = JSON.stringify(STRINGS);
  assert.equal(all.includes(TRIAL_TEXT.legend), false);
  assert.equal(all.includes('Trial Reel: you share it'), false);
});

// ---------- phone: a toast must not cover a thumb-zone bar (review M5) ----------
// Toasts sit at the bottom bar + space-4 (components/widgets.css). A feature that pins its own bar or primary button in the same place lifts the toasts above it with
// `:root:has(<bar>) .pp-toasts` inside its phone block (Videos did; Ideas and Posts now do). Record hides every bar and raises no toast; the Inbox pins nothing.
const phoneBlocks = (css, width = '47.99rem') => {
  const out = [];
  const head = `@media (max-width: ${width}) {`;
  for (let at = css.indexOf(head); at !== -1; at = css.indexOf(head, at + 1)) {
    let depth = 0;
    let i = css.indexOf('{', at);
    const start = i + 1;
    for (; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') { depth -= 1; if (depth === 0) break; }
    }
    out.push(css.slice(start, i));
  }
  return out;
};
const cssOf = (rel) => read(rel);
const BARS = [
  ['Videos', 'features/videos.css', '.vd-bar:not([hidden])'],
  ['Ideas', 'features/ideas.css', '.id-act'],
  ['Posts', 'features/posts.css', '.pp-pdetail .statusbox .btn-neo'],
];

test('the phone block of the feature CSS finder works on a known block', () => {
  assert.deepEqual(phoneBlocks('a {} @media (max-width: 47.99rem) { b { c: d; } e:has(f) g { h: i; } } @media (min-width: 1px) { z {} }'), [' b { c: d; } e:has(f) g { h: i; } ']);
});

for (const [name, file, bar] of BARS) {
  test(`${name}: on a phone the toasts are lifted above the pinned bar (${bar})`, () => {
    const rule = phoneBlocks(cssOf(`css/${file}`)).flatMap((block) => [...block.matchAll(/:root:has\(([^{]*?)\) \.pp-toasts \{([^}]*)\}/g)]).find((m) => m[1].includes(bar));
    assert.ok(rule, `${file} has a :root:has(${bar}) .pp-toasts rule in its phone block`);
    assert.match(rule[2], /inset-block-end: calc\(var\(--pp-bottomnav-h\) \+/, 'it starts from the bottom bar');
    assert.doesNotMatch(rule[2], /\d+px|#[0-9a-f]{3,6}\b/i, 'tokens only, no raw lengths or colours');
  });
}

test('Record and the Inbox need no toast lift: Record hides every bar, and neither pins a bar of its own', () => {
  assert.match(cssOf('css/layout.css'), /:root\[data-route="record"\] :is\(\.tabbar, \.topbar, \.bottomnav\) \{ display: none !important; \}/);
  assert.equal(/toast/.test(read('features/record/record.route.js')), false, 'Record raises no toast');
  assert.equal(/position: *(sticky|fixed)/.test(cssOf('css/features/inbox.css')), false, 'the Inbox pins nothing');
});

// ---------- Calendar: the 3-day collapse belongs to a phone, not to every window under 1280 px (review L8) ----------
// "Show the rest of the week" is worded for a phone and hidden on a PC. A laptop window narrower than 80 rem used to get it too. The one-column list of the week
// may stay for that width, but all seven days are shown there and the button is not.
test('Calendar: the 3-day collapse and "Show the rest of the week" are phone-only (47.99rem); a narrower laptop window shows all seven days and no button', () => {
  const css = cssOf('css/features/calendar.css');
  const laptop = phoneBlocks(css, '79.99rem').join('\n');
  const phone = phoneBlocks(css, '47.99rem').join('\n');
  assert.doesNotMatch(laptop, /\.cal-more/, 'the button is not shown below 80 rem');
  assert.doesNotMatch(laptop, /data-collapsed/, 'no day is hidden below 80 rem');
  // !important on both: the Reel Pop look's .btn rule (looks/reelpop.css, specificity 0,3,0) sets display: inline-flex and would show the button on a PC.
  assert.match(phone, /\.cal-more \{ display: inline-flex !important; \}/);
  assert.match(phone, /\.cal-week\[data-collapsed="true"\] \.cal-day\.is-later \{ display: none; \}/);
  assert.match(css, /\.cal-more \{ display: none !important;/, 'hidden by default, whatever the look says');
  assert.match(laptop, /\.cal-week \{ grid-template-columns: minmax\(0, 1fr\)/, 'the one-column week still starts below 80 rem');
});
