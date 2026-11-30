// Instagram temporary-link auto-retry: when a container goes to ERROR on the temp-link route
// the app makes ONE more attempt with a fresh container and a fresh tunnel lease.
// Rules: never more than one automatic retry, never if cancelled, never if FINISHED/PUBLISHED.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { instagramWithVideoLink } from '../src/publishing/publisher.js';
import { AppError, IntegrationError } from '../src/core/errors.js';

function videoFile(name) {
  const file = path.join(paths.media, 'ig-temp-retry', `${name}.mp4`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(2_000, 1));
  return file;
}

const needsLink = () => Object.assign(new IntegrationError('Instagram container creation failed: The parameter video_url is required', { status: 400 }), { details: { needsVideoUrl: true } });
const containerError = () => new IntegrationError('Instagram could not process the video: ERROR', { details: { containerFailed: true } });

function fakeTunnel(calls = []) {
  return {
    available: () => true,
    acquire: async () => {
      calls.push('open');
      return { origin: 'https://able-baker.trycloudflare.com', release: () => calls.push('close') };
    },
  };
}

test('temp-link auto-retry: first container ERROR → second container FINISHED → published once', async () => {
  const db = freshDb('ig-retry-success');
  const file = videoFile('success');
  const tunnelCalls = [];
  const tunnel = fakeTunnel(tunnelCalls);
  const publishCalls = [];
  let attempt = 0;
  const logs = [];

  const linkAttempts = [];
  const publish = async (url, linkAttempt) => {
    attempt += 1;
    publishCalls.push(url);
    if (!url) throw needsLink();
    linkAttempts.push(linkAttempt);
    if (attempt === 2) throw containerError();   // first temp-link attempt → ERROR
    return { mediaId: 'M_ok' };                  // second temp-link attempt → success
  };

  const result = await instagramWithVideoLink({ db, postId: 'pst_retry_ok', filePath: file, tunnel, publish, log: (msg) => logs.push(msg) });

  assert.equal(result.mediaId, 'M_ok', 'second attempt must return the published mediaId');
  // the caller starts attempt 2 from a clean session, so the dead ERROR container is never resumed
  assert.deepEqual(linkAttempts, [1, 2], 'publish must be told which link attempt it is');
  assert.equal(publishCalls.filter((u) => u !== null).length, 2, 'publish must be called twice with a URL');
  assert.deepEqual(tunnelCalls, ['open', 'close', 'open', 'close'], 'tunnel must be acquired and released twice');
  assert.ok(logs.some((m) => /starting one more attempt automatically/i.test(m)), 'must log the auto-retry');
  db.close();
});

test('temp-link auto-retry: two container ERRORs → fails with clear message, no third attempt', async () => {
  const db = freshDb('ig-retry-fail');
  const file = videoFile('fail');
  const tunnelCalls = [];
  const tunnel = fakeTunnel(tunnelCalls);
  const publishCalls = [];

  const publish = async (url) => {
    publishCalls.push(url);
    if (!url) throw needsLink();
    throw containerError();   // both temp-link attempts → ERROR
  };

  await assert.rejects(
    instagramWithVideoLink({ db, postId: 'pst_retry_fail', filePath: file, tunnel, publish }),
    (err) => {
      assert.ok(err instanceof IntegrationError, 'must throw IntegrationError');
      assert.ok(/two temporary-link attempt/i.test(err.message), `message must mention two attempts; got: ${err.message}`);
      assert.strictEqual(err.details?.containerFailed, true, 'must keep containerFailed for dead-container clearing');
      return true;
    },
  );

  assert.equal(publishCalls.filter((u) => u !== null).length, 2, 'must try with a URL exactly twice, never three times');
  assert.deepEqual(tunnelCalls, ['open', 'close', 'open', 'close'], 'tunnel acquired and released twice');
  db.close();
});

test('temp-link auto-retry: cancel before second attempt → second container never created', async () => {
  const db = freshDb('ig-retry-cancel');
  const file = videoFile('cancel');
  const tunnelCalls = [];
  const tunnel = fakeTunnel(tunnelCalls);
  const publishCalls = [];
  let stopped = false;

  const publish = async (url) => {
    publishCalls.push(url);
    if (!url) throw needsLink();
    stopped = true;         // simulates user pressing Stop right after the first container fails
    throw containerError();
  };

  const shouldAbort = () => stopped;

  await assert.rejects(
    instagramWithVideoLink({ db, postId: 'pst_retry_cancel', filePath: file, tunnel, publish, shouldAbort }),
    (err) => err.code === 'publishing_stopped',
  );

  assert.equal(publishCalls.filter((u) => u !== null).length, 1, 'second container must not be created after cancel');
  assert.deepEqual(tunnelCalls, ['open', 'close'], 'tunnel must only be used for the first attempt');
  db.close();
});

test('temp-link auto-retry: PUBLISHED container (uncertain) is never retried — uncertain flag preserved', async () => {
  const db = freshDb('ig-retry-uncertain');
  const file = videoFile('uncertain');
  const tunnel = fakeTunnel();
  const uncertainErr = new IntegrationError('already published but not found', { details: { containerFailed: true, uncertain: true, alreadyPublished: true } });

  const publish = async (url) => {
    if (!url) throw needsLink();
    throw uncertainErr;
  };

  await assert.rejects(
    instagramWithVideoLink({ db, postId: 'pst_retry_unc', filePath: file, tunnel, publish }),
    (err) => err.details?.uncertain === true,
  );
  db.close();
});
