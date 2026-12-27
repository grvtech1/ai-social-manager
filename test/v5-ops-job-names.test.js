// Settings > Operations showed program names ("content.render"). Every type of job the app can run (the real keys of createHandlers and
// the four of Veo) has a plain name, and the list shows it with the program name small beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandlers } from '../src/jobs/handlers.js';
import { jobName } from '../public/v5/features/settings/ops.stop.model.js';
import { jobTitle } from '../public/v5/features/settings/ops.view.parts.js';
import { JOB_NAMES } from '../public/v5/strings/en.ops-stop.js';

const veo = readFileSync(new URL('../src/cloud/veo/runtime.js', import.meta.url), 'utf8');
const veoTypes = [...veo.matchAll(/^ {4}'(veo\.[a-z_]+)': async/gm)].map((m) => m[1]);
const veoRuntime = { handlers: Object.fromEntries(veoTypes.map((type) => [type, () => null])) };
const appTypes = Object.keys(createHandlers({ db: null, secrets: null, getSettings: () => ({}), veoRuntime }));

test('every type of job has a plain name of its own, and no name is left over', () => {
  assert.equal(veoTypes.length, 4);
  assert.deepEqual(Object.keys(JOB_NAMES).sort(), [...appTypes].sort());
  for (const type of appTypes) {
    const name = jobName(type);
    assert.notEqual(name, type, `${type} has no plain name`);
    assert.doesNotMatch(name, /[._]|[\u2013\u2014]/, `${type}: ${name}`);
  }
  assert.equal(new Set(Object.values(JOB_NAMES)).size, appTypes.length, 'two jobs never share a name');
});

test('the list shows the plain name with the program name small beside it; an unknown type keeps its program name', () => {
  assert.equal(String(jobTitle('content.render')), 'Make the video <code class="ops-code">content.render</code>');
  for (const odd of ['old.thing', 'constructor', '__proto__']) assert.equal(String(jobTitle(odd)), odd);
  assert.equal(jobName(undefined), '');
});
