// UI3 row 1.8: every line of the setup list on Home has a button that goes to its place in this look, or "Check again"; and one line
// under the new video box says where the way of making is chosen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeOf, fixWords } from '../public/v5/features/home/fix-places.js';
import { bandView, promptView } from '../public/v5/features/home/home.view.js';
import { preflightRows } from '../public/v5/features/home/home.model.js';
import { parseHash } from '../public/v2/core/route-parse.js';
import { resolveTarget } from '../public/v5/features/settings/settings.model.js';

// Every id src/ops/preflight.js makes, and where the line is put right.
const PLACES = [
  ['disk', 'operations', 'cleanup', 'Open Backups and repairs'],
  ['kaggle', 'operations', 'cloud', 'Open Backups and repairs'],
  ['token-youtube', 'accounts', 'youtube', 'Open Accounts'],
  ['token-instagram', 'accounts', 'instagram', 'Open Accounts'],
  ['token-facebook', 'accounts', 'facebook', 'Open Accounts'],
  ['ai', 'ai', null, 'Open AI settings'],
  ['zonos', 'personal', null, 'Open Your voice and photo'],
  ['whisper', 'personal', 'ready', 'Open Your voice and photo'],
];
const NO_PLACE = ['ffmpeg', 'drive-d', 'drive-e', 'something-new', '', 'constructor', '__proto__', 'token-nope'];

test('each check that has a place in the app gets the address of that place in this look', () => {
  for (const [id, group, part, label] of PLACES) {
    const place = placeOf(id);
    assert.ok(place, id);
    assert.equal(place.label, label, id);
    const r = parseHash(place.href);
    assert.equal(r.name, 'settings', id);
    const target = resolveTarget(r.rest, r.params);
    assert.equal(target.group, group, id);
    assert.equal(target.field ?? null, part, `${id}: the card it scrolls to`);
  }
});

test('a check with no place in the app (and any unknown id) has none', () => {
  for (const id of NO_PLACE) assert.equal(placeOf(id), null, id);
});

const rows = (...ids) => preflightRows({ checks: ids.map((id) => ({ id, level: 'warn', message: `About ${id}`, fix: 'The fix' })) });

test('every line of the list has exactly one button: the place, or Check again, and each says which line it is for', () => {
  const out = String(bandView(rows('token-youtube', 'ffmpeg', 'ai', 'drive-d')));
  const lines = out.split('class="band-row ').slice(1);
  assert.equal(lines.length, 4);
  assert.match(lines[0], /<a class="btn sm band-go" href="#\/settings\/accounts\?field=youtube" aria-describedby="band-why-0">Open Accounts<\/a>/);
  assert.match(lines[1], /<button type="button" class="btn sm band-go" data-again="ffmpeg" aria-describedby="band-why-1">Check again<\/button>/);
  assert.match(lines[2], /href="#\/settings\/ai"/);
  assert.match(lines[3], /data-again="drive-d"/);
  lines.forEach((line, i) => {
    assert.equal((line.match(/band-go/g) ?? []).length, 1, `line ${i}`);
    assert.match(line, new RegExp(`<b id="band-why-${i}">About `));
  });
  assert.match(out, /<p class="band-said" role="status" aria-live="polite"><\/p>/, 'one live line for the answer of Check again');
  assert.doesNotMatch(out, /ui=2|ui=1|target=/, 'never the old look');
});

test('the AI line says where to look in our own words, without an arrow; every other line keeps the words the app sent', () => {
  const sent = 'The app tries the other free AIs by itself. If scripts keep failing, check the keys in Settings → AI.';
  assert.equal(fixWords({ id: 'ai', fix: sent }), 'The app tries the other free AIs by itself. If scripts keep failing, look at the free AIs in AI settings.');
  assert.equal(fixWords({ id: 'disk', fix: 'Free some space.' }), 'Free some space.');
  assert.doesNotMatch(String(bandView(preflightRows({ checks: [{ id: 'ai', level: 'warn', message: 'AI calls failed', fix: sent }] }))), /→/);
});

test('an id the app sends is escaped where it is written', () => {
  const out = String(bandView(preflightRows({ checks: [{ id: '"><x', level: 'warn', message: 'Odd', fix: '' }] })));
  assert.doesNotMatch(out, /"><x/);
});

test('one line under the topic box says where the way of making is chosen', () => {
  const out = String(promptView({}));
  // Polish round (27 Dec): the same line in plainer words, with the step that comes first said first.
  assert.match(out, /First the script\. Then you choose: your own recording, an AI voice or 3D\./);
  assert.ok(out.indexOf('</form>') < out.indexOf('Then you choose'), 'under the box');
});
