// UI3 rows 16.8 and 16.12: one line on the Instagram card when the free link helper is missing (only while Instagram is connected), and up
// to 100 Facebook Pages to choose from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAccounts, choosePagesOf } from '../public/v5/features/settings/accounts.model.js';
import { regionViews } from '../public/v5/features/settings/accounts.view.js';

const answer = (instagram) => ({ youtube: { status: 'disconnected' }, instagram, facebook: { status: 'disconnected', appConfigured: true } });
const pages = (n) => choosePagesOf({ code: 'choose_page', details: { pages: Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: `Page ${i + 1}`, canPost: true })) } });
const idle = Object.freeze({ status: 'idle', data: null });
const state = (over) => ({ accounts: idle, fb: idle, phone: idle, telegram: idle, confirm: null, busy: null, token: null, message: null, ...over });
const card = (instagram) => String(regionViews(state({ accounts: { status: 'ready', data: readAccounts(answer(instagram)) } }))['card-instagram']);
const LINE = /Picture posts and your own cover cannot go to Instagram: a small free helper is missing\./;

test('Instagram connected and the helper missing: one line, with how to get it, and no button that downloads it', () => {
  const out = card({ status: 'connected', account_name: 'me', appConfigured: true, tunnelHelper: false });
  assert.match(out, LINE);
  assert.match(out, /run the get-cloudflared script from the scripts folder of the app/);
  assert.equal((out.match(/<button/g) ?? []).length, 1, 'only Disconnect');
});

test('no line when the helper is there, when the app did not say, or when Instagram is not connected', () => {
  for (const instagram of [
    { status: 'connected', tunnelHelper: true }, { status: 'connected' }, { status: 'disconnected', tunnelHelper: false },
    { status: 'expired', tunnelHelper: false }, { status: 'error', tunnelHelper: false },
  ]) assert.doesNotMatch(card(instagram), LINE, JSON.stringify(instagram));
});

const tokenForm = (n) => String(regionViews(state({ accounts: { status: 'ready', data: readAccounts(answer({ status: 'disconnected' })) }, token: { platform: 'facebook', pages: pages(n) } }))['token-facebook']);

test('100 Pages can be chosen; at 100 the form says what to do when his is not there', () => {
  const full = tokenForm(100);
  assert.equal((full.match(/<option value="\d+"/g) ?? []).length, 100);
  assert.match(full, /The app shows 100 Pages\. If yours is not in the list, untick some Pages when Facebook asks, then paste a new token\./);
  assert.doesNotMatch(tokenForm(99), /The app shows 100 Pages/);
});
