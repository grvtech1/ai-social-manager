// R4-V2 F1: the pure helpers behind the v1/v2 interface switch (src/web/ui-switch.js). No server, no package.
import test from 'node:test';
import assert from 'node:assert/strict';
import { UI_COOKIE, parseUi, readUiCookie, uiCookie, pickShell } from '../src/web/ui-switch.js';

test('parseUi: only the exact values 1 and 2 are accepted', () => {
  assert.equal(parseUi('1'), 1);
  assert.equal(parseUi('2'), 2);
  assert.equal(parseUi(1), 1, 'the setting is a number');
  assert.equal(parseUi(2), 2);
  for (const bad of ['3', '0', '2x', 'x2', '', ' 2', '2 ', '02', '2.0', '../x', '2;3', '1,2', '%32', undefined, null, NaN, 3, [2], ['1'], {}, true]) {
    assert.equal(parseUi(bad), null, `${JSON.stringify(bad)} is ignored`);
  }
});

test('uiCookie: the flags are exactly the agreed string, plus Secure for the phone name', () => {
  assert.equal(UI_COOKIE, 'ui');
  assert.equal(uiCookie(2), 'ui=2; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict');
  assert.equal(uiCookie('1'), 'ui=1; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict');
  assert.equal(uiCookie(2, { secure: false }), 'ui=2; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict');
  assert.equal(uiCookie(2, { secure: true }), 'ui=2; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict; Secure');
});

test('uiCookie: a value that is not 1 or 2 is refused, so no user text can reach a header', () => {
  for (const bad of ['3', '2; Path=/x', '2\r\nSet-Cookie: a=b', '', undefined, null]) {
    assert.throws(() => uiCookie(bad), TypeError, JSON.stringify(bad));
  }
});

test('pickShell: the cookie wins, else the setting, else 1', () => {
  assert.equal(pickShell({ cookie: '2', setting: 1 }), 2);
  assert.equal(pickShell({ cookie: '1', setting: 2 }), 1, 'a browser that chose the old look keeps it after the global flip');
  assert.equal(pickShell({ cookie: null, setting: 2 }), 2);
  assert.equal(pickShell({ cookie: undefined, setting: 1 }), 1);
  assert.equal(pickShell({ cookie: '../x', setting: 2 }), 2, 'a bad cookie is ignored, the setting decides');
  assert.equal(pickShell({ cookie: '3', setting: 1 }), 1);
  assert.equal(pickShell({ cookie: 'x', setting: 'y' }), 1);
  assert.equal(pickShell({}), 1);
  assert.equal(pickShell(), 1);
});

test('readUiCookie: reads only the ui cookie from the Cookie header', () => {
  assert.equal(readUiCookie({ headers: { cookie: 'asm_session=abc; ui=2; other=1' } }), '2');
  assert.equal(readUiCookie({ headers: { cookie: 'ui=1' } }), '1');
  assert.equal(readUiCookie({ headers: { cookie: 'xui=2; asm_session=abc' } }), null, 'a cookie that merely ends in ui is not it');
  assert.equal(readUiCookie({ headers: {} }), null);
  assert.equal(pickShell({ cookie: readUiCookie({ headers: { cookie: 'ui=../x' } }), setting: 1 }), 1);
});
