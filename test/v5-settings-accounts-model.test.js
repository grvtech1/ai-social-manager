// App v5 (UI3 Settings slice C1): Settings > Accounts, the pure side. What this proves: an account is "connected" only when the app said exactly
// that (a damaged or missing answer is "not known"); only whitelisted fields are copied (an error text, a token or an address that was not asked for
// never comes through); the requests each action may send are fixed (an odd platform or name sends nothing); a phone is offered no action at all;
// a pasted token is checked without ever being repeated; deep-link names are looked up in fixed Maps. No DOM, no network, no timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLATFORM_IDS, PART_IDS, platformOf, partOf, readAccounts, actionsOf, lineOf, expiryOf, dayText, requestFor, tokenBodyOf, tokenCheck, pageChoice, choosePagesOf, errorKind, signInAddress,
} from '../public/v5/features/settings/accounts.model.js';
import {
  readFbSwitch, fbRequest, FB_PATHS, readPreflight, preflightLines, readEligibility, eligibilityText,
} from '../public/v5/features/settings/accounts.fb.model.js';
import {
  readPhone, phoneSteps, readPairing, pairingEnds, readTelegram, phoneRequest, telegramRequest, deviceOf,
} from '../public/v5/features/settings/accounts.phone.model.js';
import { accounts as S } from '../public/v5/strings/en.accounts.js';

const NOW = new Date('2026-12-22T10:00:00Z');
const HOSTILE = '"><img src=x onerror=alert(1)>';
const FAKE_TOKEN = 'fake-token-not-real';

const answer = (patch = {}) => ({
  youtube: { status: 'connected', account_name: 'My Channel', clientConfigured: true, token_expires_at: '2026-12-22T11:00:00Z', last_error: 'raw words with fake-token-not-real', ...patch.youtube },
  instagram: { status: 'disconnected', appConfigured: true, signInPossible: false, ...patch.instagram },
  facebook: { status: 'connected', account_name: 'My Page', appConfigured: true, details: { link: 'https://www.facebook.com/mypage' }, token_expires_at: null, ...patch.facebook },
  mode: 'auto',
});

test('the three platforms and the deep-link parts are fixed lists', () => {
  assert.deepEqual(PLATFORM_IDS, ['youtube', 'instagram', 'facebook']);
  assert.deepEqual(PART_IDS, ['youtube', 'instagram', 'facebook', 'facebook-switch', 'phone', 'telegram']);
  for (const id of PLATFORM_IDS) assert.equal(platformOf(id), id);
  for (const odd of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '', 'nope', 'YouTube', null, undefined, 3, ['youtube'], {}]) {
    assert.equal(platformOf(odd), null, String(odd));
    assert.equal(partOf(odd), null, String(odd));
  }
  assert.equal(partOf('phone'), 'phone');
  assert.equal(partOf('facebook-switch'), 'facebook-switch');
});

test('readAccounts: connected only when the app said "connected"; off, needs and not-known are told apart', () => {
  const got = readAccounts(answer({ instagram: { status: 'expired' } }), { now: NOW, timeZone: 'UTC' });
  assert.equal(got.youtube.status, 'connected');
  assert.equal(got.instagram.status, 'needs');
  assert.equal(got.facebook.status, 'connected');
  assert.equal(readAccounts(answer({ instagram: { status: 'disconnected' } }), { now: NOW }).instagram.status, 'off');
  for (const status of [undefined, null, 3, true, {}, [], 'CONNECTED ']) {
    const odd = readAccounts({ ...answer(), youtube: { status } }, { now: NOW });
    assert.notEqual(odd.youtube.status, 'connected', String(status));
  }
  assert.equal(readAccounts({ ...answer(), youtube: { status: undefined } }, { now: NOW }).youtube.status, 'unknown');
  assert.equal(readAccounts({ ...answer(), youtube: 'connected' }, { now: NOW }).youtube.status, 'unknown');
  assert.equal(readAccounts({ youtube: answer().youtube }, { now: NOW }).instagram.status, 'unknown', 'a platform the app did not send is not claimed');
});

test('readAccounts: a damaged answer is null (never "connected")', () => {
  for (const bad of [null, undefined, 'x', 7, true, [], [answer()]]) assert.equal(readAccounts(bad, { now: NOW }), null, JSON.stringify(bad));
});

test('readAccounts: only the fields the page needs are copied; the app\'s error text and every other field stay out', () => {
  const got = readAccounts(answer({ youtube: { access_token: FAKE_TOKEN, refresh_token: FAKE_TOKEN, details: { token: FAKE_TOKEN }, redirectUri: 'x' } }), { now: NOW });
  const text = JSON.stringify(got);
  assert.doesNotMatch(text, /fake-token-not-real/);
  assert.doesNotMatch(text, /raw words/);
  assert.deepEqual(Object.keys(got.youtube).sort(), ['configured', 'expiry', 'id', 'link', 'name', 'noLinkHelper', 'reelsWay', 'signInPossible', 'status', 'trialIneligible', 'type']);
  assert.equal(Object.isFrozen(got), true);
  assert.equal(Object.isFrozen(got.youtube), true);
});

test('readAccounts: names are text only, cut to a sane length', () => {
  const long = 'x'.repeat(400);
  assert.equal(readAccounts(answer({ youtube: { account_name: long } }), { now: NOW }).youtube.name.length, 120);
  assert.equal(readAccounts(answer({ youtube: { account_name: HOSTILE } }), { now: NOW }).youtube.name, HOSTILE, 'kept as text: the view escapes it');
  for (const bad of [42, {}, ['a'], '', '   ', null]) assert.equal(readAccounts(answer({ youtube: { account_name: bad } }), { now: NOW }).youtube.name, null, String(bad));
});

test('item 11: the Page link is kept only when it is a secure facebook.com address (or a subdomain of it) with no user name, password or port; only a Facebook Page has one', () => {
  const link = (v) => readAccounts(answer({ facebook: { details: { link: v } } }), { now: NOW }).facebook.link;
  assert.equal(link('https://www.facebook.com/mypage'), 'https://www.facebook.com/mypage');
  for (const good of ['https://facebook.com/mypage', 'https://m.facebook.com/profile.php?id=1', 'https://web.facebook.com/x', 'HTTPS://WWW.FACEBOOK.COM/x']) assert.equal(link(good), good, good);
  for (const bad of [
    'https://facebook.com.evil.example', 'https://facebook.com.evil.example/page', 'https://evil.example/?u=facebook.com', 'https://evil.example/facebook.com',
    'https://user@facebook.com', 'https://user:pw@facebook.com/x', 'https://facebook.com@evil.example/', 'https://evil.example@facebook.com.evil.example',
    'https://facebook.com:8443/x', 'https://facebook.com:443/x', 'https://notfacebook.com/x', 'https://facebook.com.', 'https://fb.com/x', 'https://evil.example/',
    'https://facebook.com\\.evil.example/', 'https://evil.example\\@facebook.com/', 'https://xn--facebook-xyz.com/',
    'http://www.facebook.com/x', 'javascript:alert(1)', 'data:text/html,x', 'https://a b', 'https://x"onmouseover=1', '//www.facebook.com/', 'ftp://facebook.com/', null, undefined, 3, {},
  ]) assert.equal(link(bad), null, String(bad));
  assert.equal(readAccounts(answer({ youtube: { details: { link: 'https://www.facebook.com/y' } } }), { now: NOW }).youtube.link, null, 'only a Facebook Page has a link');
});

test('item 11: a sign-in address is kept only for the host the app itself builds for that platform, and for no other platform', () => {
  const YT = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=fake&state=fake';
  const IG = 'https://www.instagram.com/oauth/authorize?client_id=fake&state=fake';
  assert.equal(signInAddress('youtube', YT), YT);
  assert.equal(signInAddress('instagram', IG), IG);
  assert.equal(signInAddress('youtube', IG), null, 'the Instagram address is not a YouTube sign-in');
  assert.equal(signInAddress('instagram', YT), null);
  for (const bad of [
    'https://accounts.google.com.evil.example/o/oauth2/v2/auth', 'https://evil.example/?u=accounts.google.com', 'https://user@accounts.google.com/o/oauth2/v2/auth',
    'https://accounts.google.com@evil.example/', 'https://accounts.google.com:8443/o', 'https://accounts.google.com\\.evil.example/', 'https://google.com/x',
    'https://www.google.com/x', 'https://evil.example/', 'http://accounts.google.com/o/oauth2/v2/auth', 'javascript:alert(1)', 'data:text/html,x', '', 'https://a b', null, undefined, 5,
  ]) assert.equal(signInAddress('youtube', bad), null, String(bad));
  for (const bad of ['https://www.instagram.com.evil.example/oauth', 'https://instagram.com/oauth/authorize', 'https://user@www.instagram.com/oauth', 'https://www.instagram.com:444/oauth', 'http://www.instagram.com/oauth']) {
    assert.equal(signInAddress('instagram', bad), null, bad);
  }
  for (const odd of ['facebook', '__proto__', 'constructor', '', null, undefined, 3]) assert.equal(signInAddress(odd, YT), null, String(odd));
});

test('readAccounts: Instagram type is a short lower-case word; a missing app key is "not configured"; the sign-in flag follows the app', () => {
  const ig = (patch) => readAccounts(answer({ instagram: { status: 'connected', account_name: 'me', ...patch } }), { now: NOW }).instagram;
  assert.equal(ig({ details: { accountType: 'BUSINESS' } }).type, 'business');
  assert.equal(ig({ details: { accountType: HOSTILE } }).type, '');
  assert.equal(ig({}).configured, true);
  assert.equal(ig({ appConfigured: false }).configured, false);
  assert.equal(ig({ appConfigured: 'yes' }).configured, false, 'only exactly true counts');
  assert.equal(ig({ signInPossible: false }).signInPossible, false);
  assert.equal(ig({ signInPossible: undefined }).signInPossible, true);
  assert.equal(ig({ details: { trialReelIneligible: true } }).trialIneligible, true);
  assert.equal(ig({ details: { trialReelIneligible: 'true' } }).trialIneligible, false);
});

test('dayText and expiryOf: a day like "8 Nov"; ended, soon and until; a missing or odd date says nothing', () => {
  assert.equal(dayText('2026-11-08T09:00:00Z', 'UTC'), '8 Nov');
  assert.equal(dayText('2026-09-02T09:00:00Z', 'UTC'), '2 Sep');
  for (const bad of [null, undefined, '', 'not a date', 0, {}]) assert.equal(dayText(bad, 'UTC'), '', String(bad));
  assert.deepEqual(expiryOf('2026-12-30T00:00:00Z', NOW, 'UTC'), { kind: 'until', day: '30 Dec' });
  assert.deepEqual(expiryOf('2026-12-24T00:00:00Z', NOW, 'UTC'), { kind: 'soon', day: '24 Dec' });
  assert.deepEqual(expiryOf('2026-12-20T00:00:00Z', NOW, 'UTC'), { kind: 'ended', day: '20 Dec' });
  for (const bad of [null, undefined, '', 'nope', 12]) assert.equal(expiryOf(bad, NOW, 'UTC'), null, String(bad));
});

test('the expiry line is for a connected Instagram or Facebook sign-in only (YouTube renews by itself)', () => {
  const got = readAccounts(answer({ instagram: { status: 'connected', token_expires_at: '2026-12-30T00:00:00Z' }, facebook: { token_expires_at: '2026-12-30T00:00:00Z' } }), { now: NOW, timeZone: 'UTC' });
  assert.equal(got.youtube.expiry, null);
  assert.deepEqual(got.instagram.expiry, { kind: 'until', day: '30 Dec' });
  assert.deepEqual(got.facebook.expiry, { kind: 'until', day: '30 Dec' });
  const off = readAccounts(answer({ instagram: { status: 'disconnected', token_expires_at: '2026-12-30T00:00:00Z' } }), { now: NOW, timeZone: 'UTC' });
  assert.equal(off.instagram.expiry, null);
});

test('lineOf says what the card knows in plain words, from the state and the name only', () => {
  const card = (patch) => ({ id: 'youtube', status: 'connected', name: 'My Channel', type: '', ...patch });
  assert.equal(lineOf(card({})), 'Channel: My Channel');
  assert.equal(lineOf(card({ id: 'instagram', name: 'me', type: 'business' })), 'Account: @me (business)');
  assert.equal(lineOf(card({ id: 'facebook', name: 'My Page' })), 'Page: My Page');
  assert.equal(lineOf(card({ name: null })), S.platforms.line.connectedNoName);
  assert.equal(lineOf(card({ status: 'off' })), S.platforms.line.off.youtube);
  assert.equal(lineOf(card({ status: 'needs', id: 'facebook' })), S.platforms.line.needs.facebook);
  assert.equal(lineOf(card({ status: 'unknown' })), S.platforms.line.unknown);
  assert.equal(lineOf(card({ name: HOSTILE })), `Channel: ${HOSTILE}`, 'text only: the view escapes it');
});

test('actionsOf: what each platform offers in each state, and why a button is unavailable', () => {
  const card = (id, status, patch = {}) => ({ id, status, configured: true, signInPossible: true, trialIneligible: false, ...patch });
  const ids = (c) => actionsOf(c, { phone: false }).map((a) => a.id);
  assert.deepEqual(ids(card('youtube', 'connected')), ['disconnect']);
  assert.deepEqual(ids(card('youtube', 'off')), ['connect']);
  assert.deepEqual(ids(card('instagram', 'connected')), ['disconnect']);
  assert.deepEqual(ids(card('instagram', 'connected', { trialIneligible: true })), ['disconnect', 'resetTrial']);
  assert.deepEqual(ids(card('instagram', 'off')), ['connect', 'token'], 'sign-in first when it can work');
  assert.deepEqual(ids(card('instagram', 'off', { signInPossible: false })), ['token', 'connect'], 'paste a token first when sign-in cannot work');
  assert.deepEqual(ids(card('facebook', 'connected')), ['disconnect', 'token']);
  assert.deepEqual(ids(card('facebook', 'off')), ['token']);
  assert.deepEqual(ids(card('facebook', 'needs')), ['token']);
  assert.deepEqual(ids(card('youtube', 'unknown')), [], 'nothing is offered while the state is not known');
  assert.equal(actionsOf(card('youtube', 'needs'), {})[0].label, S.platforms.actions.reconnect);
  assert.equal(actionsOf(card('youtube', 'off'), {})[0].label, S.platforms.actions.connect);
  const noKeys = actionsOf(card('youtube', 'off', { configured: false }), {})[0];
  assert.equal(noKeys.allowed, false);
  assert.equal(noKeys.reason, S.platforms.needs.youtube);
  assert.equal(actionsOf(card('instagram', 'off', { configured: false }), {})[0].allowed, false, 'sign-in needs the app keys');
  assert.equal(actionsOf(card('instagram', 'off', { configured: false }), {})[1].allowed, true, 'a pasted Instagram token does not');
  assert.equal(actionsOf(card('facebook', 'off', { configured: false }), {})[0].allowed, false);
  assert.equal(actionsOf(card('facebook', 'off'), {})[0].allowed, true);
  assert.equal(actionsOf(card('youtube', 'connected'), {})[0].allowed, true);
});

test('on a phone no platform is offered any action', () => {
  for (const status of ['connected', 'off', 'needs', 'unknown']) {
    for (const id of PLATFORM_IDS) assert.deepEqual(actionsOf({ id, status, configured: true, signInPossible: true, trialIneligible: true }, { phone: true }), [], `${id} ${status}`);
  }
});

test('requestFor: the exact request of each action; an odd platform, an unknown action or Facebook sign-in sends nothing', () => {
  assert.deepEqual(requestFor('connect', 'youtube'), { method: 'POST', path: '/api/accounts/youtube/connect' });
  assert.deepEqual(requestFor('connect', 'instagram'), { method: 'POST', path: '/api/accounts/instagram/connect' });
  assert.equal(requestFor('connect', 'facebook'), null, 'Facebook has no sign-in route: a token is pasted');
  for (const id of PLATFORM_IDS) {
    assert.deepEqual(requestFor('disconnect', id), { method: 'POST', path: `/api/accounts/${id}/disconnect` });
  }
  assert.deepEqual(requestFor('resetTrial'), { method: 'POST', path: '/api/accounts/instagram/reset-trial-ineligible' });
  assert.deepEqual(requestFor('token', 'instagram'), { method: 'POST', path: '/api/accounts/instagram/token' });
  assert.deepEqual(requestFor('token', 'facebook'), { method: 'POST', path: '/api/accounts/facebook/token' });
  assert.equal(requestFor('token', 'youtube'), null, 'YouTube has no pasted token');
  for (const odd of ['__proto__', 'constructor', 'a/b', '../x', '', undefined, null, 5]) {
    for (const action of ['connect', 'disconnect', 'token']) assert.equal(requestFor(action, odd), null, `${action} ${String(odd)}`);
  }
  for (const action of ['nope', '__proto__', 'constructor', 'toString', '', undefined]) assert.equal(requestFor(action, 'youtube'), null, String(action));
  assert.equal(Object.isFrozen(requestFor('connect', 'youtube')), true);
});

test('tokenBodyOf: Instagram sends the token; Facebook the token and the chosen Page (or null)', () => {
  assert.deepEqual(tokenBodyOf('instagram', FAKE_TOKEN), { token: FAKE_TOKEN });
  assert.deepEqual(tokenBodyOf('facebook', FAKE_TOKEN, null), { token: FAKE_TOKEN, pageId: null });
  assert.deepEqual(tokenBodyOf('facebook', FAKE_TOKEN, '12345'), { token: FAKE_TOKEN, pageId: '12345' });
  assert.equal(tokenBodyOf('youtube', FAKE_TOKEN), null);
});

test('tokenCheck: a token is not empty, one line and not huge; the reason never repeats what was pasted', () => {
  assert.deepEqual(tokenCheck(`  ${FAKE_TOKEN}  `), { ok: true, value: FAKE_TOKEN });
  assert.deepEqual(tokenCheck(`${FAKE_TOKEN}\r\n`), { ok: true, value: FAKE_TOKEN }, 'a trailing line break is trimmed');
  for (const [bad, kind] of [['', 'tokenEmpty'], ['   ', 'tokenEmpty'], [null, 'tokenEmpty'], [undefined, 'tokenEmpty'], [`a${FAKE_TOKEN}\nb`, 'tokenOneLine'], ['x'.repeat(5000), 'tokenTooLong']]) {
    const got = tokenCheck(bad);
    assert.equal(got.ok, false, String(bad).slice(0, 20));
    assert.equal(got.kind, kind);
    assert.doesNotMatch(JSON.stringify(got), /fake-token|xxxx/);
  }
});

test('pageChoice and choosePagesOf: only a Page the app listed can be chosen; the list is names only', () => {
  const err = { code: 'choose_page', details: { pages: [{ id: 12, name: 'One', canPost: true }, { id: '34', name: HOSTILE, canPost: false }, { id: 'abc', name: 'Odd' }, { id: '56', name: 3 }, null, 'x'], token: FAKE_TOKEN } };
  assert.deepEqual(choosePagesOf(err), [{ id: '12', name: 'One', canPost: true }, { id: '34', name: HOSTILE, canPost: false }, { id: '56', name: '', canPost: false }]);
  assert.doesNotMatch(JSON.stringify(choosePagesOf(err)), /fake-token/);
  for (const bad of [{ code: 'invalid', details: { pages: [{ id: '1', name: 'x' }] } }, { code: 'choose_page' }, { code: 'choose_page', details: { pages: [] } }, { code: 'choose_page', details: { pages: 'x' } }, null, undefined]) assert.equal(choosePagesOf(bad), null);
  assert.equal(choosePagesOf({ code: 'choose_page', details: { pages: Array.from({ length: 150 }, (_, i) => ({ id: String(i + 1), name: 'p', canPost: true })) } }).length, 100); // as many as the app reads (src/publishing/facebook.js)
  const pages = [{ id: '12', name: 'One', canPost: true }];
  assert.deepEqual(pageChoice('12', pages), { ok: true, pageId: '12' });
  assert.deepEqual(pageChoice('', null), { ok: true, pageId: null }, 'no list yet: no Page named');
  assert.deepEqual(pageChoice('', pages), { ok: false, kind: 'pageNotChosen' });
  for (const odd of ['99', '__proto__', '12 ', null, undefined, 12]) assert.equal(pageChoice(odd, pages).ok, false, String(odd));
});

test('errorKind: from the code only', () => {
  assert.equal(errorKind({ code: 'laptop_only', message: 'whatever' }), 'laptop');
  assert.equal(errorKind({ code: 'csrf' }), 'stale');
  assert.equal(errorKind({ code: 'bad_origin' }), 'stale');
  assert.equal(errorKind({ code: 'offline' }), 'offline');
  assert.equal(errorKind({ code: 'timeout' }), 'offline');
  for (const other of [{ code: 'conflict' }, { code: 'validation_failed' }, { message: 'laptop_only' }, null, undefined, 'x']) assert.equal(errorKind(other), 'other');
});

// ---------- Facebook switch ----------
const fbAnswer = (patch = {}) => ({ on: false, offSince: '2026-12-01T00:00:00Z', unreadable: false, skipped: { count: 2, posts: [{ id: 'p1', title: 'One', slotText: '3 Dec 2026, 15:30 India time', scheduledAt: '2026-12-03T10:00:00Z' }] }, willNotGoOut: { count: 1, posts: [{ title: HOSTILE, scheduledAt: '2026-12-30T10:00:00Z' }] }, ...patch });

test('readFbSwitch: "on" must be exactly true or false; anything else is not known', () => {
  assert.equal(readFbSwitch(fbAnswer({ on: true })).on, true);
  assert.equal(readFbSwitch(fbAnswer({ on: false })).on, false);
  for (const bad of ['true', 1, 0, null, undefined, {}]) assert.equal(readFbSwitch({ ...fbAnswer(), on: bad }), null, String(bad));
  for (const bad of [null, undefined, 'x', 3, [], true]) assert.equal(readFbSwitch(bad), null, String(bad));
});

test('readFbSwitch: counts and rows are read as numbers and text only; the rows are capped; the rest of the answer stays out', () => {
  const got = readFbSwitch(fbAnswer({ skipped: { count: 9, posts: Array.from({ length: 20 }, (_, i) => ({ title: `T${i}`, slotText: 'when' })) }, secret: FAKE_TOKEN }));
  assert.equal(got.skipped.count, 9);
  assert.equal(got.skipped.rows.length, 5);
  assert.deepEqual(got.skipped.rows[0], { title: 'T0', when: 'when' });
  assert.equal(got.ahead.count, 1);
  assert.equal(got.ahead.rows[0].title, HOSTILE);
  assert.equal(got.ahead.rows[0].when, '2026-12-30T10:00:00Z', 'the planned time when no readable time came');
  assert.doesNotMatch(JSON.stringify(got), /fake-token/);
  const odd = readFbSwitch(fbAnswer({ skipped: 'lots', willNotGoOut: { count: -3, posts: 7 } }));
  assert.deepEqual([odd.skipped.count, odd.skipped.rows, odd.ahead.count, odd.ahead.rows], [0, [], 0, []]);
  assert.equal(readFbSwitch(fbAnswer({ unreadable: true })).unreadable, true);
  assert.equal(readFbSwitch(fbAnswer({ unreadable: 'yes' })).unreadable, false);
});

test('fbRequest: turning on needs nothing more; turning off carries the confirmation; the paths are fixed', () => {
  assert.deepEqual(fbRequest(true), { method: 'POST', path: '/api/settings/facebook-switch', body: { on: true } });
  assert.deepEqual(fbRequest(false), { method: 'POST', path: '/api/settings/facebook-switch', body: { on: false, confirmed: true } });
  assert.equal(fbRequest('yes'), null);
  assert.equal(fbRequest(undefined), null);
  assert.deepEqual(FB_PATHS, { status: '/api/settings/facebook-switch', preflight: '/api/settings/facebook-switch/preflight', eligibility: '/api/settings/facebook-switch/eligibility' });
});

test('readPreflight and preflightLines: what will not go out, from numbers and rows; the app\'s own sentence is not used', () => {
  const pre = readPreflight({ posts: 2, versions: 1, sending: 1, message: 'raw words of the app', rows: [{ kind: 'post', title: 'A', slotText: 'when' }, { kind: 'version', title: 'B', slotText: null }, ...Array.from({ length: 8 }, () => ({ kind: 'post', title: 'C', slotText: 'w' }))] });
  assert.deepEqual([pre.posts, pre.versions, pre.sending], [2, 1, 1]);
  const lines = preflightLines(pre);
  assert.equal(lines.summary[0], '2 approved Facebook posts and 1 Facebook version');
  assert.equal(lines.summary[1], S.fb.sending.one.replace('{n}', '1'));
  assert.equal(lines.rows.length, 5);
  assert.equal(lines.rows[0], 'A: planned for when');
  assert.equal(lines.rows[1], 'B (Facebook version)');
  assert.equal(lines.more, 'and 5 more');
  assert.doesNotMatch(JSON.stringify(lines), /raw words/);
  const none = preflightLines(readPreflight({ posts: 0, versions: 0, sending: 0, rows: [] }));
  assert.deepEqual(none.summary, [S.fb.nothingWaiting]);
  assert.equal(none.more, null);
  for (const bad of [null, undefined, 'x', { posts: 'two', versions: 0, sending: 0 }, { posts: -1, versions: 0, sending: 0 }, { posts: 1.5, versions: 0, sending: 0 }, { posts: 1 }]) assert.equal(readPreflight(bad), null, JSON.stringify(bad));
});

test('readEligibility and eligibilityText: sentences are built from the numbers', () => {
  assert.equal(eligibilityText(readEligibility({ enough: false, eligible: null, median: null, zeroCount: 0, message: 'raw words' })), S.fb.notEnough);
  const yes = eligibilityText(readEligibility({ enough: true, eligible: true, median: 7, zeroCount: 0, message: 'raw words' }));
  assert.equal(yes, 'Median views of the last 10 Facebook posts: 7. Eligible.');
  const no = eligibilityText(readEligibility({ enough: true, eligible: false, median: 0, zeroCount: 3, message: 'raw words' }));
  assert.equal(no, 'Median views of the last 10 Facebook posts: 0. Not eligible yet. 3 of them had no saved number and counted as 0 views.');
  for (const bad of [null, undefined, 'x', { enough: 'yes' }, { enough: true, eligible: true, median: 'big', zeroCount: 0 }, { enough: true, eligible: 'maybe', median: 1, zeroCount: 0 }]) assert.equal(readEligibility(bad), null, JSON.stringify(bad));
});

// ---------- phone access and Telegram ----------
const phoneAnswer = (patch = {}) => ({
  host: 'laptop.example.test', url: 'https://laptop.example.test', tailscale: { installed: true, running: true, httpsReady: true, name: 'x' }, serving: true, enabled: true,
  devices: [{ id: 'ph_0123456789ab', name: 'Android Pixel · Chrome 120', tsUser: 'someone@example.test', tokenHash: 'abc', createdAt: '2026-12-01T10:00:00Z', lastSeenAt: '2026-12-20T10:00:00Z' }],
  pairing: { expiresAt: '2026-12-22T10:05:00Z' }, ...patch,
});

test('readPhone: steps from real booleans; a damaged answer is null, never "set up"', () => {
  const got = readPhone(phoneAnswer(), { timeZone: 'UTC' });
  assert.equal(got.serving, true);
  assert.equal(got.url, 'https://laptop.example.test');
  assert.deepEqual(phoneSteps(got).map((s) => [s.id, s.done]), [['install', true], ['running', true], ['https', true], ['serving', true]]);
  assert.equal(phoneSteps(readPhone(phoneAnswer({ tailscale: { installed: true, running: false, httpsReady: false }, serving: false }))).filter((s) => s.done).length, 1);
  for (const bad of [null, undefined, 'x', 4, [], { ...phoneAnswer(), serving: 'yes' }, { ...phoneAnswer(), tailscale: null }, { ...phoneAnswer(), tailscale: { installed: 1, running: true, httpsReady: true } }, { ...phoneAnswer(), devices: 'x' }]) assert.equal(readPhone(bad), null, JSON.stringify(bad));
  assert.equal(readPhone(phoneAnswer({ url: 'http://laptop.example.test' })).url, null, 'only a secure address is shown');
  assert.equal(readPhone(phoneAnswer({ url: HOSTILE })).url, null);
});

test('readPhone: a paired phone is its id, name and two days; the person\'s login, the key hash and every other field stay out', () => {
  const got = readPhone(phoneAnswer({ devices: [...phoneAnswer().devices, { id: '../x', name: 'bad id' }, { id: 'ph_aaaaaaaaaaaa', name: HOSTILE, createdAt: 'nope', lastSeenAt: null }, null, 'x'] }), { timeZone: 'UTC' });
  assert.deepEqual(got.devices[0], { id: 'ph_0123456789ab', name: 'Android Pixel · Chrome 120', created: '1 Dec', seen: '20 Dec' });
  assert.equal(got.devices.length, 2, 'a device with an odd id is dropped');
  assert.deepEqual(got.devices[1], { id: 'ph_aaaaaaaaaaaa', name: HOSTILE, created: '', seen: '' });
  assert.doesNotMatch(JSON.stringify(got), /someone@example|tokenHash|abc/);
  assert.equal(deviceOf(got, 'ph_0123456789ab').name, 'Android Pixel · Chrome 120');
  for (const odd of ['__proto__', 'constructor', '', 'ph_zzzz', null, undefined, 5]) assert.equal(deviceOf(got, odd), null, String(odd));
  assert.equal(readPhone(phoneAnswer({ devices: Array.from({ length: 40 }, (_, i) => ({ id: `ph_${String(i).padStart(12, '0')}`, name: 'p' })) })).devices.length, 20, 'the list is capped');
});

test('readPairing: a pairing code is short text with a secure address and an end time; anything else is a damaged answer', () => {
  assert.deepEqual(readPairing({ code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00.000Z', url: 'https://laptop.example.test/pair' }), { code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00.000Z', url: 'https://laptop.example.test/pair' });
  for (const bad of [null, 'x', {}, { code: 'ABCD-EFGH', expiresAt: 'soon', url: 'https://a.test/pair' }, { code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00Z', url: 'http://a.test/pair' }, { code: '<b>', expiresAt: '2026-12-22T10:05:00Z', url: 'https://a.test/pair' }, { code: '', expiresAt: '2026-12-22T10:05:00Z', url: 'https://a.test/pair' }, { code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00Z', url: HOSTILE }, { code: 'A'.repeat(40), expiresAt: '2026-12-22T10:05:00Z', url: 'https://a.test/pair' }]) {
    assert.equal(readPairing(bad), null, JSON.stringify(bad));
  }
  assert.equal(readPairing({ code: 'ABCD-EFGH', expiresAt: '2026-12-22T10:05:00Z', url: 'https://a.test/pair', extra: FAKE_TOKEN }).extra, undefined);
  assert.equal(pairingEnds('2026-12-22T10:05:00Z', 'UTC'), '10:05');
  assert.equal(pairingEnds('nope', 'UTC'), '');
});

test('readTelegram: booleans are real, the app\'s error text becomes a plain yes or no, the chat and bot names are short plain text', () => {
  const tg = (patch = {}) => ({ tokenConfigured: true, botUsername: 'my_bot', paired: true, chatHint: '…1234', pairing: null, lastError: 'raw words with fake-token-not-real', polling: true, ...patch });
  const got = readTelegram(tg());
  assert.deepEqual(got, { tokenConfigured: true, paired: true, chatHint: '…1234', botUsername: 'my_bot', polling: true, pairingCode: null, problem: true });
  assert.doesNotMatch(JSON.stringify(got), /raw words|fake-token/);
  assert.equal(readTelegram(tg({ lastError: null })).problem, false);
  assert.equal(readTelegram(tg({ pairing: { code: '123456', expiresAt: '2026-12-22T10:10:00Z' } })).pairingCode, '123456');
  assert.equal(readTelegram(tg({ pairing: { code: '<b>1</b>' } })).pairingCode, null);
  assert.equal(readTelegram(tg({ chatHint: HOSTILE })).chatHint, '');
  assert.equal(readTelegram(tg({ botUsername: HOSTILE })).botUsername, '');
  for (const bad of [null, undefined, 'x', { ...tg(), paired: 'yes' }, { ...tg(), tokenConfigured: 1 }, { ...tg(), polling: null }]) assert.equal(readTelegram(bad), null, JSON.stringify(bad));
});

test('phoneRequest and telegramRequest: fixed routes; an unknown id or name sends nothing', () => {
  assert.deepEqual(phoneRequest('serve', true), { method: 'POST', path: '/api/phone/serve', body: { on: true } });
  assert.deepEqual(phoneRequest('serve', false), { method: 'POST', path: '/api/phone/serve', body: { on: false } });
  assert.equal(phoneRequest('serve', 'yes'), null);
  assert.deepEqual(phoneRequest('pairing'), { method: 'POST', path: '/api/phone/pairing' });
  assert.deepEqual(phoneRequest('remove', 'ph_0123456789ab'), { method: 'DELETE', path: '/api/phone/devices/ph_0123456789ab' });
  for (const odd of ['../x', 'a/b', '', '__proto__', null, undefined, 3]) assert.equal(phoneRequest('remove', odd), null, String(odd));
  assert.equal(phoneRequest('nope'), null);
  assert.equal(phoneRequest('constructor'), null);
  for (const name of ['pair', 'test', 'unpair']) assert.deepEqual(telegramRequest(name), { method: 'POST', path: `/api/telegram/${name}` });
  for (const odd of ['__proto__', 'constructor', 'status', '', undefined, null, 'pair/x']) assert.equal(telegramRequest(odd), null, String(odd));
});
