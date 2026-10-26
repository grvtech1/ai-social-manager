// A5 (reset path): resetTrialReelIneligible clears the trialReelIneligible flag from the IG account.
// The flag is set by recordTrialReelIneligible (after a trialRefused error); this function clears it
// so Trial Reels can be tried again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { getAccount, saveAccount } from '../src/publishing/oauth.js';
import { recordTrialReelIneligible, resetTrialReelIneligible } from '../src/publishing/publisher.js';

test('resetTrialReelIneligible: clears trialReelIneligible after it was set', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected', account_id: 'u1', details: { accountType: 'CREATOR' } });
  recordTrialReelIneligible(db);
  assert.equal(getAccount(db, 'instagram').details.trialReelIneligible, true, 'precondition: flag must be set');

  resetTrialReelIneligible(db);

  const account = getAccount(db, 'instagram');
  assert.equal(account.details.trialReelIneligible, undefined, 'trialReelIneligible must be cleared');
  assert.equal(account.details.trialReelIneligibleAt, undefined, 'trialReelIneligibleAt must be cleared');
});

test('resetTrialReelIneligible: preserves other details fields when clearing', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected', details: { accountType: 'BUSINESS', source: 'web' } });
  recordTrialReelIneligible(db);
  resetTrialReelIneligible(db);

  const account = getAccount(db, 'instagram');
  assert.equal(account.details.accountType, 'BUSINESS', 'accountType must be preserved');
  assert.equal(account.details.source, 'web', 'source must be preserved');
  assert.equal(account.details.trialReelIneligible, undefined, 'flag must be gone');
});

test('resetTrialReelIneligible: is a no-op when flag was never set', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected', details: { accountType: 'CREATOR' } });
  // Should not throw
  resetTrialReelIneligible(db);
  const account = getAccount(db, 'instagram');
  assert.equal(account.details.accountType, 'CREATOR', 'existing details must be unchanged');
});

test('resetTrialReelIneligible: is a no-op when account has no details', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected' });
  assert.doesNotThrow(() => resetTrialReelIneligible(db));
});
