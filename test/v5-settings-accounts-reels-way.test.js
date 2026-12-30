// Settings > Accounts, the Facebook card: one line that says how Instagram Reels leave this PC (straight to Meta, or through a
// temporary link) and, in the second case, the one thing to do. Only while Instagram is connected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { readAccounts } from '../public/v5/features/settings/accounts.model.js';
import { regionViews } from '../public/v5/features/settings/accounts.view.js';

const idle = Object.freeze({ status: 'idle', data: null });
const cardFor = (answer, id = 'facebook') => String(regionViews({ accounts: { status: 'ready', data: readAccounts(answer) }, fb: idle, phone: idle, telegram: idle, confirm: null, busy: null, token: null, message: null })[`card-${id}`]);
const WITH = ['pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish'];

/** GET /api/accounts with these two stored accounts. */
function accounts({ facebook, instagram = 'connected', publishing = {} }) {
  const db = freshDb('reels-way');
  const settings = settingsFor(db, { publishing });
  saveAccount(db, 'instagram', { status: instagram, account_id: '42', account_name: 'my_page' });
  saveAccount(db, 'facebook', { status: 'connected', account_name: 'My Page', scopes: WITH, details: { instagram: { id: '17840001', username: 'my_page' } }, ...facebook });
  const router = createRouter();
  registerGrowth(router, { db, secrets: new Map(), getSettings: () => settings, port: 3000 });
  let data;
  router.match('GET', '/api/accounts').handler({}, { writeHead() {}, end: (raw) => { data = JSON.parse(raw).data; } }, {});
  db.close();
  return data;
}

test('possible: straight to Meta, no temporary link needed', () => {
  const out = cardFor(accounts({}));
  assert.match(out, /Instagram Reels go straight to Meta, no temporary link needed/);
  assert.doesNotMatch(out, /through a temporary link/);
});

test('not possible: through a temporary link, with the one thing to do', () => {
  const cases = [
    [{ facebook: { scopes: WITH.slice(0, 2) } }, /through a temporary link\. To send them straight to Meta, paste a new token with instagram_basic and instagram_content_publish ticked\./],
    [{ facebook: { status: 'disconnected' } }, /through a temporary link\. To send them straight to Meta, connect your Facebook Page here/],
    [{ facebook: { details: { instagram: null } } }, /through a temporary link\. To send them straight to Meta, link this Instagram account to your Facebook Page, then paste the token again\./],
    [{ publishing: { instagram: { shareToFeed: false } } }, /through a temporary link\. To send them straight to Meta, turn on &quot;Also share Reels to the feed&quot; in Settings\./],
  ];
  for (const [given, line] of cases) {
    const out = cardFor(accounts(given));
    assert.match(out, line, JSON.stringify(given));
    assert.equal((out.match(/temporary link/g) ?? []).length, 1, 'one line');
  }
});

test('no line: Instagram is not connected, he uses his own public link, or the app did not say', () => {
  for (const answer of [accounts({ instagram: 'disconnected' }), accounts({ publishing: { instagram: { uploadMethod: 'public_url' } } }), { facebook: { status: 'connected' } }, { facebook: { status: 'connected', reelsWay: '<img onerror=x>' } }, { facebook: { status: 'connected', reelsWay: '__proto__' } }]) {
    assert.doesNotMatch(cardFor(answer), /Instagram Reels/);
  }
  assert.doesNotMatch(cardFor(accounts({}), 'instagram'), /Instagram Reels go/, 'only on the Facebook card, beside the button that changes it');
});
