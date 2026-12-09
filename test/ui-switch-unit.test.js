// R4-V2 F1: the pure helpers behind the v1/v2 interface switch (src/web/ui-switch.js). No server, no package.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UI_COOKIE, parseUi, readUiCookie, uiCookie, pickShell, sameFileAs, switchAllowed, uiSettingFrom } from '../src/web/ui-switch.js';

test('parseUi: only the exact values 1, 2 and 3 are accepted (3: test/v5-ui-switch.test.js)', () => {
  assert.equal(parseUi('1'), 1);
  assert.equal(parseUi('2'), 2);
  assert.equal(parseUi(1), 1, 'the setting is a number');
  assert.equal(parseUi(2), 2);
  for (const bad of ['4', '0', '2x', 'x2', '', ' 2', '2 ', '02', '2.0', '../x', '2;3', '1,2', '%32', undefined, null, NaN, 4, [2], ['1'], {}, true]) {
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
  for (const bad of ['4', '2; Path=/x', '2\r\nSet-Cookie: a=b', '', undefined, null]) {
    assert.throws(() => uiCookie(bad), TypeError, JSON.stringify(bad));
  }
});

test('pickShell: the cookie wins, else the setting, else 1', () => {
  assert.equal(pickShell({ cookie: '2', setting: 1 }), 2);
  assert.equal(pickShell({ cookie: '1', setting: 2 }), 1, 'a browser that chose the old look keeps it after the global flip');
  assert.equal(pickShell({ cookie: null, setting: 2 }), 2);
  assert.equal(pickShell({ cookie: undefined, setting: 1 }), 1);
  assert.equal(pickShell({ cookie: '../x', setting: 2 }), 2, 'a bad cookie is ignored, the setting decides');
  assert.equal(pickShell({ cookie: '4', setting: 1 }), 1);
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

test('pickShell: the setting is read only when the cookie does not decide (fix 6)', () => {
  let reads = 0;
  const setting = () => { reads += 1; return 2; };
  assert.equal(pickShell({ cookie: '1', setting }), 1);
  assert.equal(pickShell({ cookie: '2', setting }), 2);
  assert.equal(reads, 0, 'a good cookie: the setting is never read');
  assert.equal(pickShell({ cookie: null, setting }), 2);
  assert.equal(pickShell({ cookie: '../x', setting }), 2);
  assert.equal(reads, 2, 'no cookie, or a bad one: read once each');
  assert.equal(pickShell({ cookie: null, setting: () => undefined }), 1);
});

test('uiSettingFrom: ui.version from the settings reader; an unreadable setting is undefined and logged (fix 5/2)', () => {
  const warnings = [];
  const log = { warn: (message, extra) => warnings.push({ message, extra }) };
  assert.equal(uiSettingFrom(() => ({ ui: { version: 2 } }), log), 2);
  assert.equal(uiSettingFrom(() => ({ ui: { version: 1 } }), log), 1);
  assert.equal(uiSettingFrom(() => ({}), log), undefined, 'no ui block');
  assert.equal(warnings.length, 0);
  assert.equal(uiSettingFrom(() => { throw new Error('database is locked'); }, log), undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /ui\.version/);
  assert.equal(warnings[0].extra.error, 'database is locked');
  assert.equal(pickShell({ cookie: null, setting: () => uiSettingFrom(() => { throw new Error('x'); }, log) }), 1, 'so the first interface is served');
});

test('switchAllowed: /?ui= is taken from a typed address, a bookmark or this site only (fix 9)', () => {
  const req = (value) => ({ headers: value === undefined ? {} : { 'sec-fetch-site': value } });
  for (const ok of [undefined, 'none', 'same-origin']) assert.equal(switchAllowed(req(ok)), true, String(ok));
  for (const no of ['cross-site', 'same-site', '', 'NONE', 'none, cross-site', 'x']) assert.equal(switchAllowed(req(no)), false, JSON.stringify(no));
});

test('sameFileAs: the second shell is recognised by its real path, whatever the spelling (fix 4)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-shell-path-'));
  try {
    const pub = path.join(tmp, 'public');
    fs.mkdirSync(path.join(pub, 'v2'), { recursive: true });
    fs.writeFileSync(path.join(pub, 'v2', 'index.html'), '<meta name="csrf-token" content="__CSRF_TOKEN__">');
    fs.writeFileSync(path.join(pub, 'v2', 'index.html.bak'), 'x');
    fs.writeFileSync(path.join(pub, 'index.html'), 'v1');
    fs.writeFileSync(path.join(pub, 'v2', 'app.js'), 'x');
    const isShell = sameFileAs(path.join(pub, 'v2', 'index.html'));
    const yes = [
      path.join(pub, 'v2', 'index.html'),
      path.join(pub, 'v2//index.html'),
      path.join(pub, 'v2', '.', 'index.html'),
      path.join(pub, 'v2', '..', 'v2', 'index.html'),
      `${path.join(pub, 'v2')}${path.sep}${path.sep}index.html`,
      `${path.join(pub, 'v2', 'index.html')}${path.sep}`,
    ];
    if (process.platform === 'win32') {
      const win = path.join(pub, 'V2', 'INDEX.HTML');
      yes.push(win, win.toUpperCase(), win.toLowerCase(), path.join(pub, 'v2::$INDEX_ALLOCATION', 'index.html'), path.join(pub, 'v2:$I30:$INDEX_ALLOCATION', 'index.html'));
      // the 8.3 name, when this volume makes one
      for (const short of [path.join(pub, 'v2', 'INDEX~1.HTM'), path.join(pub, 'V2', 'INDEX~1.HTM')]) if (fs.existsSync(short)) yes.push(short);
    }
    for (const file of yes) assert.equal(isShell(file), true, file);
    for (const file of [path.join(pub, 'index.html'), path.join(pub, 'v2', 'app.js'), path.join(pub, 'v2', 'index.html.bak'), path.join(pub, 'v2'), path.join(pub, 'v2', 'missing.html'), path.join(pub, 'nothing', 'index.html')]) {
      assert.equal(isShell(file), false, file);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('sameFileAs: without a shell file it matches nothing; a shell laid later is recognised without a restart', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-shell-late-'));
  try {
    const shell = path.join(tmp, 'v2', 'index.html');
    const isShell = sameFileAs(shell);
    assert.equal(isShell(shell), false, 'no file yet');
    fs.mkdirSync(path.dirname(shell));
    fs.writeFileSync(shell, 'x');
    assert.equal(isShell(shell), true, 'the file appeared after the check was made');
    assert.equal(isShell(path.join(tmp, 'v2', 'other.html')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
