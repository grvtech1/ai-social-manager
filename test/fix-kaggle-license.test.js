// Kaggle CreateDataset licence (review 135 A5). Its one "Please select a valid license" error came from the 4 Oct
// window when the app sent 'copyright-authors' (54b6254, 16:57); 'other' replaced it at 17:31 (770af07) and every
// cloud batch since has been created with it. These tests pin that value and keep Kaggle's own words in the error.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKaggleClient } from '../src/cloud/kaggle.js';

/** A client whose fetch is intercepted; returns { client, requests }. */
function intercepted(statusCode = 200, body = {}) {
  const requests = [];
  const fetchImpl = async (url, opts) => {
    requests.push({ url, body: opts?.body ? JSON.parse(opts.body) : {} });
    return {
      ok: statusCode < 400,
      status: statusCode,
      headers: { get: () => null },
      body: {
        getReader() {
          let done = false;
          return {
            read() {
              if (done) return Promise.resolve({ done: true, value: undefined });
              done = true;
              return Promise.resolve({ done: false, value: new TextEncoder().encode(JSON.stringify(body)) });
            },
            cancel() { return Promise.resolve(); },
          };
        },
      },
    };
  };
  return { client: createKaggleClient({ token: 'test-token-abc', fetchImpl, base: 'https://api.kaggle.com/v1' }), requests };
}

test('createDataset sends the licence Kaggle accepts ("other"), never the refused "copyright-authors"', async () => {
  const { client, requests } = intercepted(200, { id: 'ds-1' });
  await client.createDataset({ owner: 'myuser', slug: 'my-render-job', title: 'My job', fileTokens: ['a', 'b', 'c'] });
  assert.equal(requests.length, 1);
  const { body } = requests[0];
  assert.equal(body.licenseName, 'other');
  assert.equal(body.isPrivate, true, 'a render dataset is always private');
  assert.equal(body.files.length, 3, 'one entry per uploaded file');
});

test('a dataset Kaggle refuses fails with what Kaggle said', async () => {
  const { client } = intercepted(400, { code: 400, message: 'Please select a valid license' });
  await assert.rejects(
    client.createDataset({ owner: 'u', slug: 'my-job', title: 'T', fileTokens: [] }),
    (err) => /valid license/i.test(err.message),
  );
});
