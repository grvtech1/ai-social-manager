// App v5: a double press on the Script screen (public/v5/features/script/script.route.js). The real click wiring is given
// a stand-in page and a controller that only records what reaches it.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {} };
const { wireEvents } = await import('../public/v5/features/script/script.route.js');

function screen() {
  const calls = [];
  const ctl = new Proxy({ ui: {} }, { get: (target, key) => (key === 'ui' ? target.ui : (...args) => calls.push([key, ...args])) });
  let onClick = null;
  wireEvents({ addEventListener(type, fn) { if (type === 'click') onClick = fn; } }, ctl);
  const press = (dataset) => onClick({ target: { closest: () => ({ dataset }) } });
  return { calls, press };
}

for (const [name, dataset, call] of [
  ['Pick looks', { act: 'plan' }, ['plan']],
  ['a hook', { hook: '1' }, ['chooseHook', 1]],
  ['Undo', { undo: 'pck_1' }, ['undo', 'pck_1']],
  ['Write the script', { act: 'write' }, ['fix', 'write']],
  ['Try again', { act: 'retry' }, ['fix', 'retry']],
]) {
  test(`a double press on "${name}" reaches the controller once`, () => {
    const s = screen();
    s.press(dataset);
    s.press(dataset);
    assert.deepEqual(s.calls, [call]);
  });
}

test('Reload only reads, so every press of it goes through', () => {
  const s = screen();
  s.press({ act: 'reload' });
  s.press({ act: 'reload' });
  assert.deepEqual(s.calls, [['fix', 'reload'], ['fix', 'reload']]);
});
