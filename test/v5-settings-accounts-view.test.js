// App v5 (UI3 Settings slice C1): the Accounts group as markup. Pure: state in, markup out (no DOM, no network).
// What this proves: every name the app supplies is only text (a hostile account, Page or phone name is escaped); a phone sees words only (no button, no
// field); the pasted-token field is a password field that is empty when drawn and has no saved value; a confirm has Cancel first; a button that cannot
// work says why; a part that could not be read says so and claims nothing; an app's own error words never reach the markup; no style attribute.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skeletonView, regionViews, regionIds } from '../public/v5/features/settings/accounts.view.js';
import { readAccounts } from '../public/v5/features/settings/accounts.model.js';
import { readFbSwitch, preflightLines, readPreflight } from '../public/v5/features/settings/accounts.fb.model.js';
import { readPhone, readTelegram, readPairing } from '../public/v5/features/settings/accounts.phone.model.js';
import { accounts as S } from '../public/v5/strings/en.accounts.js';

const NOW = new Date('2026-12-22T10:00:00Z');
const CTX = { now: NOW, timeZone: 'UTC' };
const HOSTILE = '"><img src=x onerror=alert(1)>';
const RAW = 'RAW-WORDS-OF-THE-APP-SENTINEL';
const part = (status, data = null, kind = null) => Object.freeze({ status, data, kind });
const ready = (data) => part('ready', data);

const accountsAnswer = (patch = {}) => ({
  youtube: { status: 'connected', account_name: 'My Channel', clientConfigured: true, last_error: RAW, ...patch.youtube },
  instagram: { status: 'disconnected', appConfigured: true, signInPossible: false, ...patch.instagram },
  facebook: { status: 'connected', account_name: 'My Page', appConfigured: true, details: { link: 'https://www.facebook.com/mypage' }, ...patch.facebook },
  mode: 'auto',
});
const fbAnswer = (patch = {}) => ({ on: true, offSince: null, unreadable: false, skipped: { count: 0, posts: [] }, willNotGoOut: { count: 0, posts: [] }, ...patch });
const phoneAnswer = (patch = {}) => ({
  host: 'pc.example.test', url: 'https://pc.example.test', tailscale: { installed: true, running: true, httpsReady: true, name: 'x' }, serving: true, enabled: true,
  devices: [{ id: 'ph_0123456789ab', name: 'Pixel', tsUser: 'someone@example.test', tokenHash: 'hash-not-real', createdAt: '2026-12-01T10:00:00Z', lastSeenAt: '2026-12-20T10:00:00Z' }],
  pairing: null, ...patch,
});
const tgAnswer = (patch = {}) => ({ tokenConfigured: true, botUsername: 'my_bot', paired: false, chatHint: null, pairing: null, lastError: RAW, polling: true, ...patch });

const stateOf = (over = {}, answers = {}) => Object.freeze({
  accounts: ready(readAccounts(answers.accounts ?? accountsAnswer(), CTX)),
  fb: ready(readFbSwitch(answers.fb ?? fbAnswer())),
  phone: ready(readPhone(answers.phone ?? phoneAnswer(), CTX)),
  telegram: ready(readTelegram(answers.telegram ?? tgAnswer())),
  eligibility: null, pairing: null, token: null, confirm: null, busy: null, message: null, ...over,
});
const regions = (state, phone = false) => regionViews(state, { phone, ...CTX });
const draw = (state, phone = false) => Object.fromEntries(Object.entries(regions(state, phone)).map(([k, v]) => [k, String(v)]));
const all = (state, phone = false) => Object.values(draw(state, phone)).join('\n');
const btn = (out, act, extra = '') => out.match(new RegExp(`<button[^>]*data-acc="${act}"[^>]*${extra}[^>]*>[^<]*</button>`))?.[0] ?? null;
const notReady = (...names) => Object.fromEntries(names.map((n) => [n, part('failed', null, 'other')]));

test('the skeleton is one section per part, with the named regions, written once and carrying no style attribute', () => {
  const out = String(skeletonView());
  for (const id of ['youtube', 'instagram', 'facebook', 'facebook-switch', 'phone', 'devices', 'telegram']) {
    assert.match(out, new RegExp(`<section[^>]*id="acc-${id}"[^>]*aria-labelledby="acc-h-${id}"[^>]*tabindex="-1"`), id);
  }
  for (const region of regionIds()) assert.ok(out.includes(`data-region="${region}"`), region);
  assert.deepEqual(Object.keys(regions(stateOf())).sort(), [...regionIds()].sort(), 'every region has markup');
  assert.doesNotMatch(out, /\sstyle=/);
});

test('every part is drawn with a heading the section points at, ids and focus names are unique, and nothing carries a style attribute', () => {
  const out = all(stateOf({ token: { platform: 'instagram', pages: null } }));
  for (const id of ['youtube', 'instagram', 'facebook', 'facebook-switch', 'phone', 'devices', 'telegram']) assert.ok(out.includes(`id="acc-h-${id}"`), `heading ${id}`);
  const ids = [...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  const fids = [...out.matchAll(/data-fid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(fids).size, fids.length, 'unique focus names');
  assert.doesNotMatch(out, /\sstyle=/);
});

test('item 8: with every part unreadable (five Try again buttons) and a message with its own, no id and no focus name is repeated; a stale page the same', () => {
  const msg = (over) => ({ tone: 'error', kind: 'offline', scope: 'group', text: S.errors.offline, retry: true, reload: false, ...over });
  for (const [kind, over] of [['other', msg({})], ['stale', msg({ kind: 'stale', text: S.errors.stale, retry: false, reload: true })]]) {
    const failed = Object.fromEntries(['accounts', 'fb', 'phone', 'telegram'].map((n) => [n, part('failed', null, kind)]));
    const out = all(stateOf({ ...failed, message: over }));
    assert.ok([...out.matchAll(/data-acc="(?:retry|reload)"/g)].length >= 5, `${kind}: every unreadable part has its own button`);
    const ids = [...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), [], `${kind}: unique ids`);
    const fids = [...out.matchAll(/data-fid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(fids.filter((x, i) => fids.indexOf(x) !== i), [], `${kind}: unique focus names`);
  }
});

test('item 8: a question has ids of its own part, so two questions of two parts (the accounts and the keys) never share an id', () => {
  const out = all(stateOf({ confirm: { kind: 'disconnect', platform: 'youtube' } }));
  assert.match(out, /aria-labelledby="acc-cf-t"/);
  assert.match(out, /id="acc-cf-t"/);
  assert.match(out, /id="acc-cf-d"/);
});

test('item 12: Unpair opens a question that starts on Cancel and sends nothing; the question names Telegram; a phone never sees it', () => {
  const state = (over = {}) => stateOf({ confirm: { kind: 'tg-unpair' }, ...over }, { telegram: tgAnswer({ paired: true, chatHint: '4321' }) });
  const out = draw(state());
  const sure = out.telegram.match(/<div class="confirm acc-confirm"[\s\S]*?<\/div><\/div>/)?.[0] ?? '';
  assert.match(sure, /data-acc-confirm="tg-unpair"/);
  assert.ok(sure.includes(S.telegram.unpairTitle) && sure.includes(S.telegram.unpairBody));
  assert.ok(sure.indexOf('data-acc="cancel"') > 0 && sure.indexOf('data-acc="cancel"') < sure.indexOf('data-acc="confirm"'), 'Cancel comes first');
  assert.ok(sure.includes(S.telegram.unpairConfirm));
  assert.equal(draw(stateOf({ confirm: null }, { telegram: tgAnswer({ paired: true, chatHint: '4321' }) })).telegram.includes('acc-confirm'), false, 'no question until Unpair is pressed');
  assert.doesNotMatch(all(state(), true), /acc-confirm|<button/);
});

test('the cards say connected only for a connected account; the chip is words, and each state has the right buttons', () => {
  const out = draw(stateOf());
  assert.match(out['card-youtube'], new RegExp(`class="chip" data-tone="ok">${S.platforms.status.connected}<`));
  assert.ok(out['card-youtube'].includes('My Channel'));
  assert.ok(btn(out['card-youtube'], 'disconnect'));
  assert.equal(btn(out['card-youtube'], 'connect'), null);
  assert.match(out['card-instagram'], new RegExp(`data-tone="off">${S.platforms.status.off}<`));
  assert.ok(btn(out['card-instagram'], 'token-open'), 'Instagram offers the pasted token');
  assert.ok(btn(out['card-facebook'], 'token-open'), 'Facebook offers a new token');
  assert.ok(out['card-facebook'].includes('href="https://www.facebook.com/mypage"'));
  assert.match(out['card-facebook'], /rel="noopener noreferrer"/);
});

test('a state that is not known is never drawn as connected, and offers no button', () => {
  const state = stateOf({ accounts: ready(readAccounts({ youtube: { status: 3 }, instagram: null, facebook: 'connected' }, CTX)) });
  const out = draw(state);
  for (const id of ['youtube', 'instagram', 'facebook']) {
    assert.doesNotMatch(out[`card-${id}`], new RegExp(S.platforms.status.connected), id);
    assert.doesNotMatch(out[`card-${id}`], /<button/, id);
    assert.ok(out[`card-${id}`].includes(S.platforms.status.unknown), id);
  }
});

test('an account that needs signing in again offers Reconnect; a missing key makes the button unavailable with the reason beside it', () => {
  const out = draw(stateOf({}, { accounts: accountsAnswer({ youtube: { status: 'expired', clientConfigured: false } }) }));
  const connect = btn(out['card-youtube'], 'connect');
  assert.ok(connect);
  assert.match(connect, /aria-disabled="true"/);
  assert.match(connect, /aria-describedby="acc-why-youtube-connect"/);
  assert.ok(out['card-youtube'].includes(S.platforms.needs.youtube));
  assert.match(out['card-youtube'], /id="acc-why-youtube-connect"/);
  assert.ok(out['card-youtube'].includes(S.platforms.status.needs));
});

test('a hostile account, Page, phone and bot name is only text in every region', () => {
  const state = stateOf({ token: { platform: 'facebook', pages: [{ id: 'p1', name: HOSTILE, canPost: true }] }, confirm: { kind: 'remove', id: 'ph_0123456789ab', name: HOSTILE } },
    { accounts: accountsAnswer({ youtube: { account_name: HOSTILE }, facebook: { account_name: HOSTILE } }), phone: phoneAnswer({ devices: [{ id: 'ph_0123456789ab', name: HOSTILE, createdAt: '2026-12-01T10:00:00Z' }] }), telegram: tgAnswer({ paired: true, chatHint: HOSTILE, botUsername: HOSTILE }) });
  const out = all(state);
  assert.doesNotMatch(out, /<img/i);
  assert.doesNotMatch(out.replace(/="[^"]*"/g, '=""'), /<[a-z][^>]*\sonerror=/i, 'no tag carries the handler (an escaped value inside an attribute is only text)');
  assert.ok(out.includes('&lt;img src=x onerror=alert(1)&gt;'), 'it shows as plain text');
});

test('the pasted-token form is not drawn until it is opened, then it is a password field with no saved value', () => {
  assert.equal(draw(stateOf())['token-instagram'], '');
  assert.equal(draw(stateOf())['token-facebook'], '');
  const out = draw(stateOf({ token: { platform: 'instagram', pages: null } }));
  assert.equal(out['token-facebook'], '');
  const field = out['token-instagram'].match(/<input[^>]*>/)[0];
  assert.match(field, /type="password"/);
  assert.match(field, /autocomplete="new-password"/, 'item 10: Chrome ignores "off" on a password field');
  assert.match(field, /data-1p-ignore/);
  assert.match(field, /data-lpignore="true"/);
  assert.match(field, /autocapitalize="off"/);
  assert.match(field, /spellcheck="false"/);
  assert.doesNotMatch(field, /\sname=/, 'no name: nothing for a password manager to file the token under');
  assert.doesNotMatch(out['token-instagram'], /<form/);
  assert.match(field, /data-acc-input="token"/);
  assert.doesNotMatch(field, /\svalue=/, 'nothing is ever written into the field by us');
  assert.match(out['token-instagram'], /<label[^>]*for="acc-tok-in-instagram"/);
  assert.ok(btn(out['token-instagram'], 'token-send'));
  assert.ok(btn(out['token-instagram'], 'token-close'));
  assert.doesNotMatch(out['token-instagram'], /<select/);
});

test('a Facebook with several Pages asks for the Page: a list of names and a field that is empty again', () => {
  const pages = [{ id: 'p1', name: 'One', canPost: true }, { id: 'p2', name: 'Two', canPost: false }];
  const out = draw(stateOf({ token: { platform: 'facebook', pages }, message: { tone: 'info', kind: 'choosePage', scope: 'token:facebook', text: S.platforms.token.choosePage, retry: false, reload: false } }));
  const form = out['token-facebook'];
  assert.match(form, /<select[^>]*data-acc-input="page"/);
  assert.ok(form.includes('value="p1"') && form.includes('value="p2"'));
  assert.ok(form.includes(S.platforms.token.cannotPost));
  assert.doesNotMatch(form.match(/<input[^>]*>/)[0], /\svalue=/);
  assert.ok(form.includes(S.platforms.token.choosePage), 'the sentence about choosing is beside the form');
});

test('sending a token locks its buttons and says so; other buttons are locked while any request runs', () => {
  const sending = draw(stateOf({ token: { platform: 'instagram', pages: null }, busy: 'token:instagram' }));
  assert.match(btn(sending['token-instagram'], 'token-send'), /aria-busy="true"/);
  assert.match(btn(sending['token-instagram'], 'token-send'), /aria-disabled="true"/);
  assert.match(btn(sending['token-instagram'], 'token-close'), /aria-disabled="true"/);
  assert.match(btn(sending['card-facebook'], 'disconnect'), /aria-disabled="true"/);
  assert.match(btn(sending.fb, 'fb-toggle'), /aria-disabled="true"/);
  assert.match(btn(sending.phone, 'pair'), /aria-disabled="true"/);
  const idle = draw(stateOf());
  assert.doesNotMatch(btn(idle['card-facebook'], 'disconnect'), /aria-disabled/);
});

test('a confirm has Cancel first and the one button that does it after; it names what goes', () => {
  const sure = draw(stateOf({ confirm: { kind: 'disconnect', platform: 'youtube' } }));
  const box = sure['card-youtube'];
  assert.match(box, /role="alertdialog"/);
  assert.ok(box.indexOf('data-acc="cancel"') > -1 && box.indexOf('data-acc="cancel"') < box.indexOf('data-acc="confirm"'), 'Cancel comes first');
  assert.ok(box.includes(S.platforms.disconnect.confirm));
  assert.doesNotMatch(draw(stateOf({ confirm: { kind: 'disconnect', platform: 'youtube' } }))['card-facebook'], /role="alertdialog"/, 'only the card it is about');
  const off = draw(stateOf({ confirm: { kind: 'fb-off', lines: preflightLines(readPreflight({ posts: 2, versions: 1, sending: 1, rows: [{ title: 'First', slotText: 'soon' }, { title: HOSTILE, slotText: 'later' }] })) } }));
  assert.match(off.fb, /role="alertdialog"/);
  assert.ok(off.fb.indexOf('data-acc="cancel"') < off.fb.indexOf('data-acc="confirm"'));
  assert.match(off.fb, /<li>[^<]*First/);
  assert.doesNotMatch(off.fb, /<img/);
  const remove = draw(stateOf({ confirm: { kind: 'remove', id: 'ph_0123456789ab', name: 'Pixel' } }));
  assert.match(remove.devices, /role="alertdialog"/);
  assert.ok(remove.devices.indexOf('data-acc="cancel"') < remove.devices.indexOf('data-acc="confirm"'));
  assert.ok(remove.devices.includes('Pixel'));
});

test('the Facebook switch says what it is, what to expect, and offers Turn off; the eligibility answer is words made from numbers', () => {
  const on = draw(stateOf({ eligibility: 'Median views of the last 10 Facebook posts: 4. Eligible.' }));
  assert.match(on.fb, new RegExp(`data-tone="ok">${S.fb.on}<`));
  assert.ok(btn(on.fb, 'fb-toggle') && btn(on.fb, 'fb-check'));
  assert.match(on.fb, new RegExp(`data-acc="fb-toggle"[^>]*>${S.fb.turnOff}<`));
  assert.ok(on.fb.includes('Median views'));
  const off = draw(stateOf({}, { fb: fbAnswer({ on: false, skipped: { count: 2, posts: [{ title: 'A', slotText: 'x' }] } }) }));
  assert.match(off.fb, new RegExp(`data-tone="off">${S.fb.off}<`));
  assert.match(off.fb, new RegExp(`data-acc="fb-toggle"[^>]*>${S.fb.turnOn}<`));
  assert.ok(off.fb.includes('2 Facebook posts were skipped'));
});

test('the switch that could not be read says so and claims nothing; Try again or Reload page follow the reason', () => {
  const failed = draw(stateOf(notReady('fb')));
  assert.ok(failed.fb.includes(S.fb.unknown));
  assert.doesNotMatch(failed.fb, new RegExp(`>${S.fb.on}<|>${S.fb.off}<`));
  assert.ok(btn(failed.fb, 'retry'));
  const stale = draw(stateOf({ fb: part('failed', null, 'stale') }));
  assert.ok(btn(stale.fb, 'reload'));
  assert.equal(btn(stale.fb, 'retry'), null);
});

test('phone access: the steps, then Turn on (blocked with the reason when the private network is not ready) or Pair and Turn off', () => {
  const serving = draw(stateOf());
  assert.ok(btn(serving.phone, 'pair') && btn(serving.phone, 'serve-off'));
  assert.equal(btn(serving.phone, 'serve-on'), null);
  const notYet = draw(stateOf({}, { phone: phoneAnswer({ serving: false, tailscale: { installed: true, running: false, httpsReady: false, name: '' } }) }));
  assert.match(btn(notYet.phone, 'serve-on'), /aria-disabled="true"/);
  assert.ok(notYet.phone.includes(S.phone.needTailscale));
  assert.equal(btn(notYet.phone, 'pair'), null);
});

test('a pairing code is shown only while the page holds it: with the time it ends, no countdown, and gone when its time passed', () => {
  const pairing = readPairing({ code: 'ABC-123', expiresAt: '2026-12-22T10:10:00Z', url: 'https://pc.example.test/p' });
  const shown = draw(stateOf({ pairing }));
  assert.ok(shown.phone.includes('ABC-123'));
  assert.ok(shown.phone.includes('10:10'));
  assert.ok(btn(shown.phone, 'pair-hide'));
  assert.doesNotMatch(shown.phone, /seconds left|countdown/i);
  assert.doesNotMatch(draw(stateOf()).phone, /acc-code/, 'no code when none was made');
  const old = readPairing({ code: 'ABC-123', expiresAt: '2026-12-22T09:00:00Z', url: 'https://pc.example.test/p' });
  const gone = draw(stateOf({ pairing: old }));
  assert.doesNotMatch(gone.phone, /ABC-123/);
  assert.ok(gone.phone.includes(S.phone.codeGone));
});

test('paired phones: a name and two days, Remove with a name for screen readers; the login and any hash never show', () => {
  const out = draw(stateOf());
  assert.ok(out.devices.includes('Pixel'));
  assert.match(btn(out.devices, 'device-remove'), /data-device="ph_0123456789ab"/);
  assert.match(btn(out.devices, 'device-remove'), /aria-label="[^"]*Pixel[^"]*"/);
  assert.doesNotMatch(all(stateOf()), /someone@example\.test|hash-not-real/);
  const none = draw(stateOf({}, { phone: phoneAnswer({ devices: [] }) }));
  assert.ok(none.devices.includes(S.phone.noDevices));
  assert.equal(btn(none.devices, 'device-remove'), null);
});

test('Telegram: the three steps, paired or not, and the buttons that fit; the app\'s own error text never shows', () => {
  const not = draw(stateOf({}, { telegram: tgAnswer({ lastError: RAW }) }));
  assert.ok(btn(not.telegram, 'tg-pair'));
  assert.equal(btn(not.telegram, 'tg-test'), null);
  assert.ok(not.telegram.includes(S.telegram.statePaired) === false);
  assert.ok(not.telegram.includes(S.telegram.stateNot));
  assert.ok(not.telegram.includes(S.telegram.problem), 'a plain "a problem"');
  const paired = draw(stateOf({}, { telegram: tgAnswer({ paired: true, chatHint: '4321' }) }));
  assert.ok(btn(paired.telegram, 'tg-test') && btn(paired.telegram, 'tg-unpair'));
  assert.ok(paired.telegram.includes('4321'));
  assert.doesNotMatch(all(stateOf()), new RegExp(RAW), 'the app\'s words (including the sign-in error of a platform) are never drawn');
  const noToken = draw(stateOf({}, { telegram: tgAnswer({ tokenConfigured: false }) }));
  assert.match(btn(noToken.telegram, 'tg-pair'), /aria-disabled="true"/);
  assert.ok(noToken.telegram.includes(S.telegram.tokenMissing));
});

test('a message sits only in the region of its own scope; an error is an alert; Try again only where trying again can help', () => {
  const msg = (over) => ({ tone: 'error', kind: 'offline', scope: 'platform:youtube', text: S.errors.offline, retry: true, reload: false, ...over });
  const out = draw(stateOf({ message: msg({}) }));
  assert.match(out['card-youtube'], /role="alert"[^>]*data-kind="offline"/);
  assert.ok(btn(out['card-youtube'], 'retry'));
  for (const region of ['card-facebook', 'card-instagram', 'fb', 'phone', 'devices', 'telegram', 'top']) assert.doesNotMatch(out[region], /acc-msg/, region);
  const stale = draw(stateOf({ message: msg({ kind: 'stale', text: S.errors.stale, retry: false, reload: true }) }));
  assert.ok(btn(stale['card-youtube'], 'reload'));
  assert.equal(btn(stale['card-youtube'], 'retry'), null);
  const ok = draw(stateOf({ message: msg({ tone: 'ok', kind: 'connected', text: 'Done.', retry: false }) }));
  assert.match(ok['card-youtube'], /role="status"[^>]*data-tone="ok"/);
  assert.equal(btn(ok['card-youtube'], 'retry'), null);
});

test('a message about a text the page does not trust is escaped (names made into sentences stay text)', () => {
  const out = all(stateOf({ message: { tone: 'ok', kind: 'x', scope: 'platform:youtube', text: HOSTILE, retry: false, reload: false } }));
  assert.doesNotMatch(out, /<img/);
});

test('on a phone: words only. No button, no field, no select anywhere, and phone access and Telegram say "this is done on the laptop"', () => {
  const state = stateOf({ token: { platform: 'instagram', pages: null }, confirm: { kind: 'disconnect', platform: 'youtube' }, pairing: readPairing({ code: 'ABC-123', expiresAt: '2026-12-22T10:10:00Z', url: 'https://pc.example.test/p' }) });
  const out = all(state, true);
  assert.doesNotMatch(out, /<button|<input|<select|<textarea|data-acc=|data-acc-input=/);
  const each = draw(state, true);
  for (const region of ['phone', 'devices', 'telegram']) assert.ok(each[region].includes(S.onlyLaptop) || each[region].includes(S.phone.onlyOnLaptop), region);
  assert.doesNotMatch(each.phone, /ABC-123/, 'no code on a phone');
  assert.ok(each.top.includes(S.phoneLine));
  assert.ok(each['card-youtube'].includes('My Channel'), 'the state of the accounts can still be read');
  assert.ok(each.fb.includes(S.fb.on), 'and so can the Facebook switch');
  for (const id of ['token-instagram', 'token-facebook']) assert.equal(each[id], '', id);
});

test('on a phone a part that failed to read still offers nothing to press except to read again (Try again is a read)', () => {
  const state = stateOf({ accounts: part('failed', null, 'offline') });
  const out = draw(state, true);
  assert.doesNotMatch(out['card-youtube'], /<button/);
  assert.match(out.top, /data-acc="retry"/);
});

test('every control is one of the page\'s known actions (a fixed list)', () => {
  const known = new Set(['connect', 'disconnect', 'token-open', 'token-send', 'token-close', 'reset-trial', 'fb-toggle', 'fb-check', 'confirm', 'cancel', 'serve-on', 'serve-off', 'pair', 'pair-hide', 'device-remove', 'tg-pair', 'tg-test', 'tg-unpair', 'refresh', 'retry', 'reload']);
  const states = [stateOf(), stateOf({ token: { platform: 'facebook', pages: [{ id: 'p', name: 'P', canPost: true }] } }), stateOf({ confirm: { kind: 'disconnect', platform: 'youtube' } }),
    stateOf({ pairing: readPairing({ code: 'ABC-123', expiresAt: '2026-12-22T10:10:00Z', url: 'https://pc.example.test/p' }) }), stateOf({}, { accounts: accountsAnswer({ instagram: { status: 'connected', details: { trialReelIneligible: true } } }) }),
    stateOf({}, { telegram: tgAnswer({ paired: true }) }), stateOf({ message: { tone: 'error', kind: 'offline', scope: 'group', text: 'x', retry: true, reload: false } })];
  const seen = new Set();
  for (const state of states) for (const m of all(state).matchAll(/data-acc="([^"]+)"/g)) { assert.ok(known.has(m[1]), m[1]); seen.add(m[1]); }
  for (const a of ['connect', 'disconnect', 'token-open', 'token-send', 'token-close', 'confirm', 'cancel', 'fb-toggle', 'fb-check', 'pair', 'pair-hide', 'device-remove', 'tg-pair', 'tg-test', 'tg-unpair', 'retry']) assert.ok(seen.has(a), `drawn somewhere: ${a}`);
});

test('the top region has a Refresh button on a laptop (it only reads) and none on a phone', () => {
  assert.ok(btn(draw(stateOf()).top, 'refresh'));
  assert.equal(btn(draw(stateOf(), true).top, 'refresh'), null);
});
