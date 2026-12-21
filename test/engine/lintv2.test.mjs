// lintv2.test.mjs - P1.3: lint-v2 hook / retention / spec-pace rules (a pass and a fail fixture per rule), the modes (v2 = hook rules fail, --v2 = warnings),
// waivers, and the byte identity of the v1 lint output when no v2 profile is given (golden captured from the unchanged _kit3d/runner on 18 Nov 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { lintV2, lintHook, lintRetention, lintSpecPace, spokenWords, specPaceGaps, findPhrase, REHOOK_PHRASES } from '../../src/reels/engine/lib/lint-v2.mjs';
import { loadFixture, variant } from './helpers.mjs';
import { run, result, tool, DEMO, FIX, demoCopy } from './helpers/v13.mjs';

/** the demo fixture made hook-clean: beat 0 is the hero, an event at 0.3 s, promise word "beta" (said at 0.7 s) */
const good = (fn = () => {}) => variant((raw) => { raw.beats[0].hero = true; raw.beats[0].events = [0.3, 0.75]; raw.lint = { promise: 'beta' }; fn(raw); });
const row = (S, code) => lintV2(S, { mode: 'v2' }).rows.find((r) => r.code === code);
const withTimeline = (S, fn) => { const tl = structuredClone(S.timeline); fn(tl); return { ...S, timeline: tl }; };

test('the hook-clean demo passes every HOOK rule (and lint-v2 v2 mode has no error)', () => {
  const v = lintV2(good(), { mode: 'v2' });
  for (const r of v.rows.filter((x) => x.group === 'hook')) assert.ok(r.ok, `${r.code}: ${r.value}`);
  assert.equal(v.errors.length, 0);
});

const HOOK_FAILS = [
  ['HOOK-START', () => good((raw) => { raw.beats[0].a = 0.2; })],
  ['HOOK-FIRSTWORD', () => withTimeline(good(), (tl) => { tl.caps[0].words[0].t = 0.5; })],
  ['HOOK-EVENT', () => good((raw) => { raw.beats[0].events = [0.75]; })],
  ['HOOK-WORDS', () => good((raw) => { raw.beats[0].headline.words = ['a', 'b', 'c', 'd', 'e', 'f'].map((w, i) => ({ w, t: 0.1 * i })); })],
  ['HOOK-READ', () => good((raw) => { raw.beats[0].headline.words = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((w, i) => ({ w, t: 0.1 * i })); })],
  ['HOOK-PROMISE', () => good((raw) => { raw.lint = { promise: 'zeta' }; })],          // said at 2.6 s
  ['HOOK-PROMISE', () => good((raw) => { delete raw.lint; })],                         // not marked
  ['HOOK-CLEAN', () => good((raw) => { raw.beats[1].theme = 'dark'; })],               // a theme flip at 1.5 s
  ['HOOK-CLEAN', () => good((raw) => { raw.chapters[0].b = 2; raw.chapters[1].a = 2; })],
  ['HOOK-HERO', () => good((raw) => { delete raw.beats[0].hero; })],
];
for (const [code, make] of HOOK_FAILS) {
  test(`${code} fails on its fail fixture: an error in v2 mode, a warning with --v2`, () => {
    const S = make();
    assert.equal(row(S, code).ok, false, JSON.stringify(row(S, code)));
    assert.ok(lintV2(S, { mode: 'v2' }).errors.some((e) => e.code === code));
    const w = lintV2(S, { mode: 'warn' });
    assert.ok(w.warnings.some((e) => e.code === code) && !w.errors.length);
  });
}

test('a beat can waive a hook rule with lintOk', () => {
  const S = good((raw) => { raw.beats[0].headline.words = ['a', 'b', 'c', 'd', 'e', 'f'].map((w, i) => ({ w, t: 0.1 * i })); raw.beats[0].lintOk = ['HOOK-WORDS']; });
  const v = lintV2(S, { mode: 'v2' });
  assert.equal(v.rows.find((r) => r.code === 'HOOK-WORDS').sev, 'waived');
  assert.ok(!v.errors.some((e) => e.code === 'HOOK-WORDS'));
});

// retention: synthetic specs (30 s) so every rule has room; words given directly
const syn = (beats, { slots = [], chapters = [] } = {}) => ({ raw: { beats, chapters, tracker: slots.length ? { slots } : undefined }, timeline: null, rel: () => null });
const B = (id, a, b, x = {}) => ({ id, a, b, theme: 'paper', ...x });
const ret = (S, words, code) => lintRetention(S, words, 30).find((r) => r.code === code);

// A4 (20 Dec 2026): RET-PROOF no longer takes a hero beat for proof (the old test passed a hero-only reel; now it fails on purpose).
// A hero shot is a look, not a fact check: hero timing is its own row, RET-HERO-TIME. Both stay warnings in v2 mode.
test('RET-PROOF: only a beat flagged proof: true by 5 s passes; a hero alone, none or a late proof fails', () => {
  assert.ok(ret(syn([B('a', 0, 4), B('b', 4, 30, { proof: true })]), [], 'RET-PROOF').ok);
  assert.ok(!ret(syn([B('a', 0, 6), B('b', 6, 30, { proof: true })]), [], 'RET-PROOF').ok);
  assert.ok(!ret(syn([B('a', 0, 30)]), [], 'RET-PROOF').ok);
  assert.ok(!ret(syn([B('a', 0, 4, { hero: true }), B('b', 4, 30)]), [], 'RET-PROOF').ok, 'a hero beat is not proof');
  assert.ok(!ret(syn([B('a', 0, 4, { hero: 'bulb' }), B('b', 4, 30)]), [], 'RET-PROOF').ok, 'a named hero is not proof either');
});
test('RET-HERO-TIME: a hero beat by 5 s passes, a late one fails; a reel with no hero beat has nothing to time (passes)', () => {
  assert.ok(ret(syn([B('a', 0, 4, { hero: true }), B('b', 4, 30)]), [], 'RET-HERO-TIME').ok);
  assert.ok(ret(syn([B('a', 0, 4, { hero: 'bulb' }), B('b', 4, 30)]), [], 'RET-HERO-TIME').ok);
  assert.ok(!ret(syn([B('a', 0, 6), B('b', 6, 30, { hero: true })]), [], 'RET-HERO-TIME').ok);
  const none = ret(syn([B('a', 0, 4, { proof: true }), B('b', 4, 30)]), [], 'RET-HERO-TIME');
  assert.ok(none.ok, 'a proof beat is not a hero, and a reel without a hero is not failed for it');
  assert.equal(none.value, 'no hero beat');
});
test('RET-PROOF and RET-HERO-TIME stay warnings in v2 mode (only the hook rules fail)', () => {
  const v = lintV2(good((raw) => { raw.beats[0].hero = true; }), { mode: 'v2' });
  assert.ok(v.warnings.some((w) => w.code === 'RET-PROOF'), 'the hook-clean demo has a hero and no proof beat');
  assert.ok(!v.errors.some((e) => e.code.startsWith('RET-')));
  assert.ok(v.rows.find((r) => r.code === 'RET-HERO-TIME').ok);
});

// the shared A4 cases that apply to the kit: a beat is proof only when it is flagged proof: true
const A4_SHA256 = '6c97c245a1afd9c1d528d2b17fda1ac116b54f857de1b23d84aee8ffbaa5fd79';
// line ends normalised: git may check the file out with CRLF
const a4Text = fs.readFileSync(path.join(FIX, 'a4-claims.v1.json'), 'utf8').replace(/\r\n/g, '\n');
test('the shared A4 fixture is the frozen one', () => {
  assert.equal(crypto.createHash('sha256').update(a4Text).digest('hex'), A4_SHA256);
});
for (const c of JSON.parse(a4Text).cases.filter((x) => x.appliesTo.includes('kit'))) {
  test(`A4 case ${c.id}: RET-PROOF credit ${c.expected.credit}`, () => {
    assert.equal(ret(syn([B('a', 0, 4, c.beat), B('b', 4, 30)]), [], 'RET-PROOF').ok, c.expected.credit);
  });
}
test('RET-REHOOK: a re-hook line, a tracker landing or a rehook beat in 6-10 s passes; nothing there fails', () => {
  const S = syn([B('a', 0, 30)]);
  assert.ok(ret(S, [{ t: 7.1, w: 'lekin', c: 'lekin' }, { t: 7.3, w: 'asli', c: 'asli' }, { t: 7.5, w: 'baat', c: 'baat' }], 'RET-REHOOK').ok);
  assert.ok(ret(syn([B('a', 0, 30)], { slots: [{ t: 8, n: '1' }] }), [], 'RET-REHOOK').ok);
  assert.ok(ret(syn([B('a', 0, 7), B('b', 7, 30, { rehook: true })]), [], 'RET-REHOOK').ok);
  assert.ok(!ret(S, [{ t: 12, w: 'ruko', c: 'ruko' }], 'RET-REHOOK').ok);
});
test('RET-PAYOFF: a payoff / reveal beat before half time passes, after it fails', () => {
  assert.ok(ret(syn([B('a', 0, 10), B('b', 10, 30, { reveal: true })]), [], 'RET-PAYOFF').ok);
  assert.ok(!ret(syn([B('a', 0, 20), B('b', 20, 30, { payoff: true })]), [], 'RET-PAYOFF').ok);
});
test('RET-FLIP: a paper/dark flip every <= 12 s passes, a 13 s stretch fails', () => {
  assert.ok(ret(syn([B('a', 0, 10), B('b', 10, 20, { theme: 'dark' }), B('c', 20, 30)]), [], 'RET-FLIP').ok);
  assert.ok(!ret(syn([B('a', 0, 13), B('b', 13, 30, { theme: 'dark' })]), [], 'RET-FLIP').ok);
});
test('RET-CTA: a CTA in the last 15 % passes; an early CTA beat, chapter or "comment" fails', () => {
  assert.ok(ret(syn([B('a', 0, 26), B('b', 26, 30, { cta: true })]), [], 'RET-CTA').ok);
  assert.ok(!ret(syn([B('a', 0, 20), B('b', 20, 30, { cta: true })]), [], 'RET-CTA').ok);
  assert.ok(!ret(syn([B('a', 0, 30)], { chapters: [{ id: 'cta', a: 22, b: 30 }] }), [], 'RET-CTA').ok);
  assert.ok(!ret(syn([B('a', 0, 30)]), [{ t: 5, w: 'comment', c: 'comment' }], 'RET-CTA').ok);
});
test('retention rows stay warnings even in v2 mode (plan P1.3, decision D4)', () => {
  const v = lintV2(variant((raw) => { delete raw.tracker; }), { mode: 'v2' });
  assert.ok(v.warnings.some((w) => w.code.startsWith('RET-')) && !v.errors.some((e) => e.code.startsWith('RET-')));
});

test('PACE-SPAN: changes every <= 0.6 s pass, the demo (1.5 s beats, one event each) fails as a warning only', () => {
  const dense = syn(Array.from({ length: 10 }, (_, i) => B(`b${i}`, i * 0.5, (i + 1) * 0.5)));
  assert.ok(lintSpecPace(dense, 5)[0].ok);
  const S = loadFixture(), r = lintSpecPace(S, 12)[0];
  assert.equal(r.ok, false); assert.ok(r.over.length > 0);
  const v = lintV2(S, { mode: 'v2' });
  assert.ok(v.warnings.some((w) => w.code === 'PACE-SPAN') && !v.errors.some((e) => e.code === 'PACE-SPAN'));
  assert.deepEqual(specPaceGaps([0, 0.5, 2.0], 2.5).over, [{ a: 0.5, b: 2, gap: 1.5 }]);
});

test('helpers: spoken words come out sorted and clean; a re-hook phrase is found only inside its window', () => {
  const w = spokenWords({ caps: [{ words: [{ t: 2, w: 'Ruko!' }, { t: 1, w: 'Dekho' }] }] });
  assert.deepEqual(w.map((x) => x.c), ['dekho', 'ruko']);
  assert.equal(findPhrase(w, REHOOK_PHRASES, 0, 3).phrase, 'ruko');
  assert.equal(findPhrase(w, REHOOK_PHRASES, 2.5, 3), null);
  assert.deepEqual(lintHook({ raw: { beats: [] } }, []), []);
});

const norm = (text) => text.split(/\r?\n/).map((l) => { if (!l.startsWith('RESULT ')) return l; const j = JSON.parse(l.slice(7)); delete j.secs; delete j.spec; return 'RESULT ' + JSON.stringify(j); }).join('\n').trim();

test('lint-spec without a v2 profile prints exactly the v1.2 text (golden from the unchanged runner)', async () => {
  const r = await run(tool('lint-spec.mjs'), [DEMO]);
  assert.equal(r.code, 0);
  assert.equal(norm(r.out), fs.readFileSync(path.join(FIX, 'lint-v1-demo.golden.txt'), 'utf8').trim());
});

test('lint-spec --v2 keeps the v1 text first, then the v2 block; exit stays 0 (warnings only)', async () => {
  const r = await run(tool('lint-spec.mjs'), [DEMO, '--v2']);
  assert.equal(r.code, 0);
  const golden = fs.readFileSync(path.join(FIX, 'lint-v1-demo.golden.txt'), 'utf8').trim().split('\n').filter((l) => !l.startsWith('RESULT '));
  const lines = r.out.split(/\r?\n/);
  assert.deepEqual(lines.slice(0, golden.length), golden);
  assert.match(lines[golden.length], /^lint-v2 \(preview: warnings only\)/);
  assert.ok(lines.some((l) => /^LINT-V2 OK/.test(l)));
  assert.equal(result(r).ok, true);
});

test('lint.profile "v2" in the spec makes hook failures a lint failure (exit 1, lint_failed)', async (t) => {
  const spec = demoCopy(t, (raw) => { raw.lint = { profile: 'v2' }; });
  const r = await run(tool('lint-spec.mjs'), [spec]);
  assert.equal(r.code, 1);
  const R = result(r);
  assert.equal(R.code, 'lint_failed');
  assert.match(r.out, /FAIL  HOOK-HERO/);
  assert.match(r.out, /LINT-V2 FAIL/);
});
