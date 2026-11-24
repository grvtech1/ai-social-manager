// Re-checking a source before approval: a page whose markup or banner moved, with everything it is cited for still on
// it, is not "changed" (18 Oct 2026: Meta's pages read as changed on every check, so the Ray-Ban video could never
// pass); a cited figure gone or a different page is; an empty answer says nothing either way; his flags stay his.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { insertEvidence, recheckEvidence, citedStillThere } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { fetchPage, transport } from '../src/research/fetch.js';

const URL_ = 'https://93.184.216.34/store'; // a public literal address: fetch itself is mocked
const STORE = 'Meta AI glasses Ray-Ban Meta Gen 3 starting at ₹44,300 Shop all styles. Built-in camera, open-ear audio and seamless social sharing in the iconic Ray-Ban frames.';

function storeEvidence(db, { title = 'Ray-Ban Meta (Gen 3), starting at ₹44,300', excerpt = STORE, status = 'active' } = {}) {
  const item = { url: URL_, title, publisher: 'Meta India store', trust_tier: 'primary', summary: excerpt, content_hash: 'as-captured' };
  const ev = insertEvidence(db, item, heuristicExtract(item));
  db.run('UPDATE evidence SET excerpt = ?, claims_json = ?, status = ? WHERE id = ?', excerpt, JSON.stringify([{ text: title, type: 'vendor_claim' }]), status, ev.id);
  return ev.id;
}
const page = (body, tail = '') => `<html><head><title>Meta Store</title></head><body><main>${body}</main>${tail}</body></html>`;
const serve = (t, html) => t.mock.method(transport, 'get', async () => new Response(html, { status: 200 }));
const row = (db, id) => db.get('SELECT status, check_note, excerpt FROM evidence WHERE id = ?', id);

test('a page cut inside a tag does not leak its markup into the text', async (t) => {
  serve(t, page(STORE, '<div class="xeuugli x2lwn1j x78zum5'));
  const p = await fetchPage(URL_);
  assert.doesNotMatch(p.excerpt, /<div|xeuugli/);
  assert.match(p.excerpt, /₹44,300/);
});

test('markup or a banner that moved, with the price still there, is not a change', async (t) => {
  const db = freshDb();
  const id = storeEvidence(db);
  serve(t, page(`Shop our exclusive Diwali offers: up to 20% off. ${STORE}`, '<span aria-busy="true" aria-label="Loading'));
  const report = await recheckEvidence(db, [id]);
  assert.equal(report.ok.length, 1, JSON.stringify(report));
  assert.equal(report.ok[0].moved, true);
  assert.equal(row(db, id).status, 'active');
  assert.equal(row(db, id).check_note, null);
});

test('a cited figure gone from the page is a change, and the note says which', async (t) => {
  const db = freshDb();
  const id = storeEvidence(db);
  serve(t, page(STORE.replace('₹44,300', '₹39,999')));
  const report = await recheckEvidence(db, [id]);
  assert.equal(report.changed.length, 1);
  const r = row(db, id);
  assert.equal(r.status, 'changed');
  assert.match(r.check_note, /₹44,300 no longer on the page/);
});

test('a page that is now about something else is a change, even with no figures cited', async (t) => {
  const db = freshDb();
  const id = storeEvidence(db, { title: 'AI glasses privacy: capture LED', excerpt: 'Privacy settings for Meta AI glasses. A capture LED lights up whenever the camera takes a photo or a video, so people nearby know.' });
  serve(t, page('Meta Quest headsets: mixed reality games, fitness apps and entertainment. Shop Quest accessories and controllers today.'));
  const report = await recheckEvidence(db, [id]);
  assert.equal(report.changed.length, 1);
  assert.match(row(db, id).check_note, /largely different/);
});

test('an empty or cut-short answer is unverifiable: nothing about the source changes', async (t) => {
  const db = freshDb();
  const id = storeEvidence(db);
  serve(t, page(''));
  const report = await recheckEvidence(db, [id]);
  assert.equal(report.unverifiable.length, 1);
  const r = row(db, id);
  assert.equal(r.status, 'active');
  assert.equal(r.excerpt, STORE, 'the captured text is kept');
  assert.match(r.check_note, /empty or cut short/);
});

test('a failed fetch leaves the source as captured, so asking again for just that source compares with what was approved', async (t) => {
  // Publishing asks again for a source that could not be checked (24 Nov 2026): the retry must not read as a change.
  const db = freshDb();
  const id = storeEvidence(db);
  const before = db.get('SELECT status, excerpt, content_hash FROM evidence WHERE id = ?', id);
  let calls = 0;
  t.mock.method(transport, 'get', async () => {
    calls += 1;
    if (calls === 1) throw new Error('fetch failed');
    return new Response(page(STORE), { status: 200 });
  });
  const first = await recheckEvidence(db, [id]);
  assert.equal(first.unverifiable.length, 1);
  assert.deepEqual(db.get('SELECT status, excerpt, content_hash FROM evidence WHERE id = ?', id), before, 'nothing saved from a failed fetch');
  const again = await recheckEvidence(db, first.unverifiable.map((u) => u.id));
  assert.equal(again.ok.length, 1, JSON.stringify(again));
  assert.equal(again.changed.length, 0);
  assert.equal(row(db, id).status, 'active');
});

test('his unresolved flag is never cleared by a fetch, even when the page still holds', async (t) => {
  const db = freshDb();
  const id = storeEvidence(db, { status: 'changed' });
  serve(t, page(`${STORE} New colours.`));
  const report = await recheckEvidence(db, [id]);
  assert.equal(report.changed.length, 1);
  assert.match(report.changed[0].reason, /Unresolved changed/);
  assert.equal(row(db, id).status, 'changed');
});

test('a capture that took mostly the menu is no baseline: the source\'s own words on the page decide', async (t) => {
  const db = freshDb();
  const menu = 'Privacy settings for Meta AI glasses | Meta Store (en-IN) Shop our exclusive Diwali offers. Shop now AI glasses Meta Quest Meta VR Glasses Explore Meta Support IN';
  const id = storeEvidence(db, { title: 'AI glasses privacy: capture LED', excerpt: menu });
  serve(t, page('Meta AI glasses. Privacy, built in every pair. Each pair has a bright white light called a capture LED that blinks when content is captured. If the capture LED light is covered, physically tampered with or destroyed, the glasses automatically disable the camera.'));
  const report = await recheckEvidence(db, [id]);
  assert.equal(report.ok.length, 1, JSON.stringify(report));
  assert.equal(row(db, id).status, 'active');
});

test('a figure the page spells out is still there: "9 h" is "nine hours" (18 Oct 2026: Meta\'s announcement)', () => {
  const ev = { title: 'Ray-Ban Meta (Gen 3): 12 MP, 3K, 9 h, 6 mics, $449', claims: [], excerpt: 'Gen 3 gets up to nine hours of battery life' };
  const page = { title: 'Introducing Ray-Ban Meta', excerpt: 'A 12 MP camera and 3K video. Gen 3 gets up to nine hours of battery life (an hour more than Gen 2), from $449 USD.' };
  assert.deepEqual(citedStillThere(ev, page).missing, []);
  assert.deepEqual(citedStillThere(ev, { ...page, excerpt: page.excerpt.replace('nine hours', 'eight hours') }).missing, ['9 h']);
});

test('citedStillThere reads prices, sizes and percentages', () => {
  const ev = { title: 'Gen 3: 12 MP camera, 9 hours, $449 and 90% less noise', claims: [], excerpt: 'a b c' };
  assert.deepEqual(citedStillThere(ev, { excerpt: 'a b c 12 MP camera for 9 hours at $449, with 90% less noise' }).missing, []);
  assert.deepEqual(citedStillThere(ev, { excerpt: 'a b c 12 MP camera for 9 hours at $499, with 90% less noise' }).missing, ['$449']);
});
