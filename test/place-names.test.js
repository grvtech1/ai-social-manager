// UI3 E3: a refusal names a place that he can find. The server's sentences still name places of the oldest look; the new look says
// its own names (public/v5/core/place-names.js). The server's words are not changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsLiterals } from './support-js-literals.mjs';
import { PLACES, knownPlaces, placeNames } from '../public/v5/core/place-names.js';
import { INDEX } from '../public/v5/features/settings/find.index.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { settings as SETTINGS } from '../public/v5/strings/en.settings.js';
import { createTransport } from '../public/v2/core/request.js';
import { plainProblem } from '../public/v5/features/settings/ops.text.model.js';
import { afterWhy } from '../public/v5/features/post/after-post.model.js';
import { jobError } from '../public/v5/features/ideas/job-watch.js';
import * as CAPSOUND from '../public/v5/strings/en.capsound.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const SERVER = files(SRC).filter((f) => /\.m?js$/.test(f))
  .flatMap((f) => jsLiterals(readFileSync(f, 'utf8')).map((text) => ({ file: relative(SRC, f), text })));

// Arrows that name no place of this app: the pages of other companies, and arrows that are only words.
const OUTSIDE = Object.freeze([
  'YouTube Studio →', '.youtube.com →', 'udio.google.com →', 'Meta Business Suite →', 'App Dashboard →', 'Cloudflare dashboard →', 'Workers AI →', 'Use REST API →',
  'Kaggle →', 'Facebook → Settings', 'Instagram → Settings', 'Instagram → API setup', 'your app →', 'App settings →', 'Basic →', 'App secret →', 'Same page →',
  'Reel →', '⋯ →', 'Edit → Cover', 'Page →', 'app →', 'App →', 'Post → select', 'Visibility →', 'More options →', 'Advanced settings →', 'Website permissions →',
  'Settings → Time & Language', 'Time & Language →', 'Language → English', 'Upload videos →', 'Create → Upload', 'API Keys →', 'API Tokens →', 'Account permissions →',
  'Settings → API Tokens', 'Settings → Business', 'Settings → Website', 'Keys → Create', 'Your Work →', 'Engagement →', 'Analytics → Engagement',
  'Comment → DM', 'Problem → fix', 'Right way →', 'Countdown shuru →', 'Swipe →', 'HF mono →',
]);

/** The places still named after the exchange: each "Capital words →" that no line of OUTSIDE explains. */
function placesLeft(text) {
  const rest = knownPlaces(text);
  return [...rest.matchAll(/→/g)].filter(({ index }) => {
    const around = rest.slice(Math.max(0, index - 40), index + 30);
    const named = /(?:^|[^\p{L}])\p{Lu}[\p{L}\p{N}&'-]*(?: [\p{L}\p{N}&+'-]+){0,3} ?$/u.test(rest.slice(Math.max(0, index - 40), index));
    return named && !OUTSIDE.some((o) => {
      const at = around.indexOf(o);
      const arrow = Math.min(40, index);
      return at >= 0 && at <= arrow && at + o.length > arrow;
    });
  }).map(({ index }) => rest.slice(Math.max(0, index - 30), index + 30));
}

test('every "Place → Name" the server can say is known', () => {
  const unknown = SERVER.flatMap(({ file, text }) => placesLeft(text).map((left) => `${file}: ${left}`));
  assert.deepEqual(unknown, []);
});

test('the guard itself sees a new place', () => {
  assert.equal(placesLeft('Choose it in Library → Shelves.').length, 1);
  assert.equal(placesLeft('Choose it in Setup → Something new.').length, 1);
});

test('no known place stops in the middle of a longer name', () => {
  const cut = SERVER.flatMap(({ file, text }) => [...PLACES.keys()].filter((old) => {
    const at = text.indexOf(old);
    return at >= 0 && /^ \p{Lu}/u.test(text.slice(at + old.length))
      && ![...PLACES.keys()].some((longer) => longer !== old && longer.startsWith(old) && text.includes(longer));
  }).map((old) => `${file}: ${old}`));
  assert.deepEqual(cut, []);
});

test('each place has a name, and an address that exists or none', () => {
  const fields = new Set(INDEX.map((i) => (i.live ? i.part : i.path)));
  for (const [old, { name, href }] of PLACES) {
    assert.ok(!name.includes('→') || name.includes('Comment → DM'), `${old}: the new name still has an arrow`);
    assert.doesNotMatch(name, /[–—]/, old);
    if (href === null || href.startsWith('/?ui=2')) continue;
    const [, route, group, field] = /^#\/([a-z]+)(?:\/([a-z-]+))?(?:\?field=(.+))?$/.exec(href) ?? [];
    assert.ok(Object.hasOwn(ROUTES, route ?? ''), `${old}: ${href}`);
    if (group) assert.ok(route === 'settings' && Object.hasOwn(SETTINGS.groups, group), `${old}: ${href}`);
    if (field) assert.ok(fields.has(decodeURIComponent(field)), `${old}: ${href}`);
  }
});

const PAIRS = [
  ['Choose one in Studio → Cover, then press Apply cover.', 'Choose one on Post, under Cover, then press Apply cover in Publishing tools.'],
  ['Pick another frame in Studio → Cover, one with the eyes open.', 'Pick another frame on Post, under Cover, one with the eyes open.'],
  ['Choose the cover again in Studio → Cover.', 'Choose the cover again on Post, under Cover.'],
  ['Paste it in Setup → Secrets.', 'Paste it in Settings, under Accounts.'],
  ['Create a new token in Kaggle → Settings → API Tokens and save it in Setup → Secrets → Kaggle API token.',
    'Create a new token in Kaggle → Settings → API Tokens and save it in Settings, under Accounts, Kaggle token.'],
  ['Setup → Secrets: add free keys for at least two of them.', 'Settings, under Accounts: add free keys for at least two of them.'],
  ['Setup → Secrets → paste your free Gemini API key.', 'Settings, under Accounts, paste your free Gemini API key.'],
  ['Raise the monthly limit in Setup → Budget or wait for next month.', 'Raise the monthly limit in Settings, under AI, Spending limits or wait for next month.'],
  ['Free AI is off (Setup → AI)', 'Free AI is off (Settings, under AI)'],
  ['Setup → AI → Groq model: pick one of the listed models.', 'Settings, under AI, Groq model: pick one of the listed models.'],
  ['Setup → AI → refresh the local model list. Models over 3 GiB are excluded.', 'Refresh the local model list in Settings, under AI. Models over 3 GiB are excluded.'],
  ['Set it in Setup → Voice.', 'Set it in Settings, under Voice and sound.'],
  ['The reference clip does not have voice consent — upload a new one in Setup → Voice', 'The reference clip does not have voice consent — upload a new one in Settings, under Your voice and photo'],
  ['Change the mode in Setup → Publishing.', 'Change the mode in Settings, under Posting rules.'],
  ['Switch to "Publish approved posts" in Setup → Publishing, or use Export for a manual upload.',
    'Switch to "Post after I approve" in Settings, under Posting rules, or use Export for a manual upload.'],
  ['Connect YouTube in Publishing → Accounts.', 'Connect YouTube in Settings, under Accounts.'],
  ['Connect your Page in Publishing → Facebook.', 'Connect your Page in Settings, under Accounts, Facebook Page.'],
  ['Copy it into Publishing → Facebook → Paste a token.', 'Copy it into Settings, under Accounts, Facebook Page, Paste a token.'],
  ['Reconnect YouTube in Settings → Accounts to allow uploads.', 'Reconnect YouTube in Settings, under Accounts to allow uploads.'],
  ['Open Studio → AI Edit and press Transcribe, then Choose the best takes and Join.',
    'Open Your takes and press Write down its words, then Choose the takes, then Put them into the video.'],
  ['Kaggle could not transcribe (Studio → AI Edit → Transcribe to retry)', 'Kaggle could not transcribe (press Write down its words on Your takes to retry)'],
  ['Record it as takes (AI Edit → Takes) so the app can cut it line by line.', 'Record it as takes (Your takes) so the app can cut it line by line.'],
  ['Put one back (AI Edit → Takes), or take the point out of the script (AI Edit → Storyboard).', 'Put one back (Your takes), or take the point out of the script (Script).'],
  ['Studio → Layout & media → upload the clip of you speaking this script.', 'Upload your recording of this script on Edit.'],
  ['Capture it again in Studio → Layout & media → Real web page.', 'Capture it again in the older app, under Layout and media, Real web page.'],
  ['The teleprompter right under the phone (Studio → AI Edit → Teleprompter, shot by shot).', 'The teleprompter right under the phone (Record, shot by shot).'],
  ['A 10-second test take first (Studio → Record → Check a test take); fix what it says.',
    'A 10-second test take first (the older app, under Layout and media, Check a test take); fix what it says.'],
  ['Turn it on in Settings, under Publishing rules, in the card called When and where', 'Turn it on in Settings, under Posting rules, in the card called When and where'],
  ['Free some space: Operations → clean up old renders, or empty Downloads.', 'Free some space: Settings, under Backups and repairs, Old files and disk room, or empty Downloads.'],
  ['Pick another account for transcriptions in Operations → Costs → Kaggle accounts.', 'Pick another account for transcriptions in Settings, under Backups and repairs, Kaggle accounts.'],
  ['Analytics → Numbers due', 'Results, under Posts that wait'],
  ['waiting for your go-ahead: Results → Experiments.', 'waiting for your go-ahead: What the app learned, under What is being tried.'],
  ['Add the news pages with Add URL (Research page, or Ideas → More tools), then make the post from that topic.',
    'Add the news pages with Paste a link on Ideas, then make the post from that topic.'],
  ['Wait for it to finish (Posts → this post).', 'Wait for it to finish (Post, under Your posts).'],
  ['Press Cancel on this post in Publishing → Posts (new pages: "Open publishing tools").', 'Press Cancel on this post on the Post screen.'],
  ['press "Not on my account" (old page: in Publishing → Posts), then publish it.', 'press "Not on my account", then publish it.'],
  ['"Shot 2": its scan is out of date (Setup → Screen tutorial changed) — Studio → Scan again.',
    '"Shot 2": its scan is out of date (the screen blur settings changed) — Scan again in the older app.'],
  ['Turn on Kaggle in Setup, then press Transcribe.', 'Turn on Kaggle in Settings, then press Find my words.'],
  ['AI Edit by itself is off in Setup. Press Transcribe to start.', 'Join recordings by themselves is off in Settings. Press Find my words to start.'],
  ['Your recording needs the lines engine. Choose it in Setup, then press Transcribe.', 'Your recording needs Lines under How takes are joined. Choose it in Settings, then press Find my words.'],
  ['Publish manually from the Studio.', 'Publish manually from Post.'],
  ['Instagram needs the comments permission. Turn on "Comment → DM" in Setup → Advanced, then reconnect Instagram on the Publishing page.',
    'Instagram needs the comments permission. Turn on "Comment to DM on Instagram" in Settings, under Posting rules, then reconnect Instagram in Settings, under Accounts.'],
];

test('whole sentences read well after the exchange', () => {
  assert.ok(PAIRS.length >= 30);
  for (const [before, after] of PAIRS) assert.equal(placeNames(before), after);
});

test('a second pass changes nothing (a screen may pass a reason through twice)', () => {
  for (const { text } of SERVER) assert.equal(placeNames(placeNames(text)), placeNames(text));
});

test('a place the Map does not know keeps its name, after the new first word', () => {
  assert.equal(placeNames('See Setup → Something new.'), 'See Settings, Something new.');
  assert.equal(placeNames('See Studio → Something new.'), 'See your video, Something new.');
  assert.equal(placeNames('See Publishing → Something new.'), 'See Post, Something new.');
});

test('only places change: his titles, other companies and the bare words stay', () => {
  for (const kept of [
    '"My Studio tour" is already posted.', 'How I record in Studio 54 is scheduled.', 'My desk Setup is in Studio Ghibli colours.',
    'Open YouTube Studio → Analytics → Engagement.', 'Set it in the Instagram app: Reel → ⋯ → Edit → Cover.',
    'Instagram → Settings → Website permissions → Apps and websites.', 'AI Edit is cutting it.', 'its numbers are typed from Studio',
  ]) assert.equal(placeNames(kept), kept);
  assert.equal(placeNames(''), '');
  assert.equal(placeNames(undefined), undefined);
});

class ApiError extends Error {
  constructor(error, status) { super(error.message); this.code = error.code; this.hint = error.hint; this.status = status; }
}
const refusing = (error) => async () => ({ status: 409, json: async () => ({ ok: false, error }) });
const refused = (error, words) => createTransport({ ApiError, send: refusing(error), words })('GET', '/x').then(() => assert.fail('no refusal'), (err) => err);

test('the transport passes the sentence and the hint through the words it was given, never the code', async () => {
  const error = { code: 'Setup → AI', message: 'Free AI is off (Setup → AI).', hint: 'Settings → Riso reels.' };
  const said = await refused(error, placeNames);
  assert.deepEqual([said.message, said.hint, said.code, said.status], ['Free AI is off (Settings, under AI).', 'Settings, under 3D and paper reels, Series (Riso).', 'Setup → AI', 409]);
  const bare = await refused({ message: 'Setup → AI' });
  assert.deepEqual([bare.message, bare.hint], ['Setup → AI', undefined]);
  assert.equal((await refused({ message: 'No.' }, placeNames)).hint, undefined);
});

test('a stored reason (a failed post, job or video) names the place too', () => {
  const stored = 'Connect YouTube in Publishing → Accounts.';
  const said = 'Connect YouTube in Settings, under Accounts.';
  assert.equal(plainProblem(stored), said);
  assert.equal(afterWhy({ message: stored }), said);
  assert.equal(afterWhy({ message: 'No.', hint: stored }), `No. ${said}`);
  assert.equal(jobError({ last_error: stored }), said);
});

test('the one word of this look that still said Setup', () => {
  assert.doesNotMatch(JSON.stringify(CAPSOUND), /\bSetup\b/);
});

// dom.js reads the page at import, so a stand-in page is set first.
test('the one api of the page says a refusal in the words the look handed over, and as it came until then', async (t) => {
  const { document, fetch } = globalThis;
  t.after(() => Object.assign(globalThis, { document, fetch }));
  globalThis.document = { querySelector: () => null, getElementById: () => null, addEventListener: () => {} };
  globalThis.fetch = refusing({ message: 'Free AI is off (Setup → AI).' });
  const { api, setErrorWords } = await import('../public/v2/core/dom.js');
  const said = () => api('POST', '/x').then(() => assert.fail('no refusal'), (err) => err.message);
  assert.equal(await said(), 'Free AI is off (Setup → AI).'); // the older looks
  setErrorWords(placeNames);
  assert.equal(await said(), 'Free AI is off (Settings, under AI).');
  assert.match(readFileSync(new URL('../public/v5/app.js', import.meta.url), 'utf8'), /^setErrorWords\(placeNames\);/m);
});
