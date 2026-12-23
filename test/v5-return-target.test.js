// App v5 (UI3 U1a): the return target. A link from the Make screen to a Settings field carries where he came from
// (#/settings/reel-engine?field=engineReels.enabled&back=<encoded in-app address>). The page accepts ONLY a small, exact shape of in-app
// address that names a real route; every other value is ignored and Settings behaves as before. Pure: no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES } from '../public/v5/core/routes.js';
import { RETURN_PARAM, parseReturn, makeReturn, withReturn, returnOf, backLabel } from '../public/v5/core/return-target.js';
import { returnWords as R } from '../public/v5/strings/en.return.js';
import { resolveRoute } from '../public/v5/core/router.js';
import { parseHash } from '../public/v2/core/route-parse.js';

const FIELD = '#/settings/reel-engine?field=engineReels.shotPromotion';

test('the parameter is called back', () => {
  assert.equal(RETURN_PARAM, 'back');
});

test('a Make address with a shot is accepted and comes back as parts and a clean address', () => {
  const t = parseReturn('#/make/cnt_abc-1?shot=l3&n=3');
  assert.deepEqual({ ...t }, { hash: '#/make/cnt_abc-1?shot=l3', route: 'make', id: 'cnt_abc-1', shot: 'l3', n: 3 });
  assert.ok(Object.isFrozen(t));
  assert.equal(parseReturn('#/make/cnt_abc-1?shot=l3').n, null, 'the number is only a hint for the words');
  assert.deepEqual({ ...parseReturn('#/make/cnt_abc-1') }, { hash: '#/make/cnt_abc-1', route: 'make', id: 'cnt_abc-1', shot: null, n: null });
});

test('every real screen except Settings is a known place; Home and Results need no id', () => {
  for (const name of Object.keys(ROUTES).filter((n) => n !== 'settings')) {
    assert.ok(parseReturn(`#/${name}/cnt_abc`) || parseReturn(`#/${name}`), name);
  }
  assert.equal(parseReturn('#/home').route, 'home');
  assert.equal(parseReturn('#/results').route, 'results');
  assert.equal(parseReturn('#/make'), null, 'Make without a video has nowhere to go back to');
});

test('hostile and odd values are all ignored (null): the page behaves as it did before', () => {
  const hostile = [
    // another site, a protocol, a script
    'https://evil.example/', 'http://evil.example/#/make/a', '//evil.example', '/\\evil.example', '\\\\evil.example',
    'javascript:alert(1)', '#javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', 'file:///c:/x',
    '#/make/a:b', '#/make/javascript:alert(1)',
    // not an in-app address at all, or the wrong start
    '', '#', '#/', 'make/abc', '/make/abc', '#make/abc', ' #/make/abc', '#/make/abc ', '\t#/make/abc', '#/make/abc\n', '#/make/abc\r\n', '\n#/make/abc',
    // double slashes and path tricks
    '#//evil.example', '#/make//abc', '#/make/abc//', '#/make/../settings', '#/make/./abc', '#/make/abc/../..', '#/make/abc/def',
    '#/make/abc#/home', '#/make/abc?shot=l1#x',
    // double-encoded or encoded: the value is decoded once by the address parser, so a % left over means it was encoded twice
    '%23%2Fmake%2Fabc', '#%2Fmake%2Fabc', '#/make/%61bc', '#/make/%2e%2e', '#/make/abc?shot=%6C3', '#/make/abc?shot=l3%26n%3D3', '#/make/%252e%252e',
    // unknown or looping routes
    '#/nope/abc', '#/settings', '#/settings/reel-engine?field=engineReels.enabled', '#/settings/reel-engine?back=%23%2Fmake%2Fabc', '#/Make/abc', '#/MAKE/abc', '#/constructor/abc', '#/__proto__/abc',
    // extra or repeated query parts
    '#/make/abc?', '#/make/abc?shot=', '#/make/abc?shot=l1&shot=l2', '#/make/abc?shot=l1&n=0', '#/make/abc?shot=l1&n=03', '#/make/abc?shot=l1&n=1000', '#/make/abc?shot=l1&n=3&x=1',
    '#/make/abc?n=3', '#/make/abc?shot=l1&back=%23%2Fhome', '#/make/abc?foo=bar', '#/make/abc?shot=l 1', '#/make/abc?shot=l1;x', '#/home?shot=l1', '#/home/abc?shot=l1',
    // characters that are not plain
    '#/make/a b', '#/make/a\u0000b', '#/make/a\u202eb', '#/make/\uFF41bc', '\uFF03/make/abc', '#\uFF0Fmake/abc', '#/make/<script>', '#/make/a"b', "#/make/a'b", '#/make/a`b', '#/make/a\\b',
    '#/make/abc?shot=\u00e9',
    // too long
    `#/make/${'a'.repeat(81)}`, `#/make/abc?shot=${'l'.repeat(81)}`, `#/make/${'a'.repeat(80)}?shot=${'l'.repeat(80)}&n=999xx`, `#/make/abc${'?shot=l1'.repeat(40)}`,
    // not a string
    null, undefined, 0, 3, NaN, true, false, {}, [], ['#/make/abc'], { toString: () => '#/make/abc' }, () => '#/make/abc', Symbol('x'),
  ];
  for (const value of hostile) {
    let got;
    try { got = parseReturn(value); } catch (err) { assert.fail(`parseReturn threw on ${String(value)}: ${err.message}`); }
    assert.equal(got, null, `must be ignored: ${typeof value === 'string' ? JSON.stringify(value) : typeof value}`);
  }
  assert.ok(hostile.length >= 90, `the hostile list is long enough (${hostile.length})`);
});

test('the longest plain addresses still pass (80-character ids)', () => {
  const id = 'a'.repeat(80);
  const shot = 'l'.repeat(80);
  assert.equal(parseReturn(`#/make/${id}?shot=${shot}&n=999`).hash, `#/make/${id}?shot=${shot}`);
});

test('makeReturn builds the value the link carries, and refuses what parseReturn would refuse', () => {
  assert.equal(makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l4', n: 4 }), '#/make/cnt_x1?shot=l4&n=4');
  assert.equal(makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l4' }), '#/make/cnt_x1?shot=l4');
  assert.equal(makeReturn({ route: 'make', id: 'cnt_x1' }), '#/make/cnt_x1');
  assert.equal(makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l4', n: 0 }), '#/make/cnt_x1?shot=l4', 'no number, no hint');
  assert.equal(makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l4', n: 'x' }), '#/make/cnt_x1?shot=l4');
  assert.equal(makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l4', n: 1.5 }), '#/make/cnt_x1?shot=l4');
  assert.equal(makeReturn({ route: 'home' }), '#/home');
  for (const bad of [undefined, null, {}, { route: 'make' }, { route: 'make', id: '../x' }, { route: 'make', id: 'a', shot: 'x y' }, { route: 'settings', id: 'a' }, { route: 'nope', id: 'a' }, { route: 'make', id: { a: 1 } }, 'text', 7]) {
    assert.equal(makeReturn(bad), null, JSON.stringify(bad));
  }
});

test('withReturn adds the return value to an address inside the new Settings, once, encoded', () => {
  const value = '#/make/cnt_x1?shot=l4&n=4';
  const out = withReturn(FIELD, value);
  assert.equal(out, `${FIELD}&back=${encodeURIComponent(value)}`);
  assert.equal(withReturn('#/settings', value), `#/settings?back=${encodeURIComponent(value)}`);
  assert.equal(withReturn('#/settings/rules', value), `#/settings/rules?back=${encodeURIComponent(value)}`);
  assert.equal(withReturn(out, value), out, 'an address that already has one is not given a second');
  // anything that is not a Settings address of the new look is returned as it was
  for (const href of ['/?ui=2#/settings/accounts', '/?ui=2', '#/results', '#/settingsX', 'https://evil.example/#/settings', '', undefined, null, 5]) {
    assert.equal(withReturn(href, value), href, String(href));
  }
  // a bad value never reaches the address
  for (const bad of ['https://evil.example', '#/settings', '', null, undefined, '#/make/a?shot=%41']) {
    assert.equal(withReturn(FIELD, bad), FIELD, String(bad));
  }
});

test('the encoded address survives the router parse: the route key keeps the route and the field, the value comes back whole', () => {
  const value = makeReturn({ route: 'make', id: 'cnt_x1', shot: 'l4', n: 4 });
  const href = withReturn(FIELD, value);
  const r = resolveRoute(href, Object.keys(ROUTES));
  assert.equal(r.name, 'settings');
  assert.deepEqual(r.rest, ['reel-engine']);
  assert.equal(r.params.field, 'engineReels.shotPromotion');
  assert.equal(r.params.back, value, 'one decode gives the address back');
  assert.equal(returnOf(r.params).hash, '#/make/cnt_x1?shot=l4');
  assert.equal(parseHash('#/settings').params.back, undefined);
  assert.equal(returnOf({}), null);
  assert.equal(returnOf(undefined), null);
  assert.equal(returnOf({ back: ['#/make/abc'] }), null);
});

test('a value that was encoded twice by mistake is ignored, not decoded again', () => {
  const once = encodeURIComponent('#/make/cnt_x1?shot=l4');
  const twice = encodeURIComponent(once);
  const r = resolveRoute(`${FIELD}&back=${twice}`, Object.keys(ROUTES));
  assert.equal(r.params.back, once);
  assert.equal(returnOf(r.params), null);
});

test('backLabel: the words come from the target; without a shot number they fall back to the video', () => {
  assert.equal(backLabel(parseReturn('#/make/cnt_x1?shot=l3&n=3')), 'Back to shot 3 of your video');
  assert.equal(R.toShot, 'Back to shot {n} of your video');
  assert.equal(backLabel(parseReturn('#/make/cnt_x1?shot=l3')), 'Back to your video');
  assert.equal(backLabel(parseReturn('#/make/cnt_x1')), 'Back to your video');
  assert.equal(backLabel(parseReturn('#/edit/cnt_x1')), 'Back to your video');
  assert.equal(backLabel(parseReturn('#/home')), 'Back to Home');
  assert.equal(backLabel(parseReturn('#/videos')), 'Back to My videos');
  assert.equal(backLabel(parseReturn('#/results')), 'Back to Results');
  assert.equal(backLabel(null), 'Back to your video');
});
