// Pick 9 (14 Nov 2026): Trusted Types in REPORT-ONLY mode for the v2 UI.
// Content-Security-Policy-Report-Only: require-trusted-types-for 'script' tells browsers to
// report (never block) any innerHTML / outerHTML / insertAdjacentHTML / document.write call
// that is not wrapped in a Trusted Type policy. 58 such sinks exist in public/v2 as of 14 Nov.
// REPORT-ONLY means the page behaves exactly as today; violations appear in DevTools console.
// Reference: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/require-trusted-types-for
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECURITY_HEADERS } from '../src/web/http.js';

test('SECURITY_HEADERS contains Content-Security-Policy-Report-Only with require-trusted-types-for', () => {
  const val = SECURITY_HEADERS['Content-Security-Policy-Report-Only'];
  assert.ok(val, 'Content-Security-Policy-Report-Only header must be present in SECURITY_HEADERS');
  assert.ok(
    val.includes("require-trusted-types-for 'script'"),
    `Expected "require-trusted-types-for 'script'" in CSP-RO; got: ${val}`,
  );
});

test('Content-Security-Policy-Report-Only does not affect Content-Security-Policy (no blocking)', () => {
  // The existing enforcing CSP must be unchanged — REPORT-ONLY is a separate header.
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.ok(csp, 'Content-Security-Policy must still be present');
  assert.ok(!csp.includes('require-trusted-types-for'), 'require-trusted-types-for must NOT be in the enforcing CSP');
  assert.ok(csp.includes("script-src 'self'"), "script-src 'self' must still be in enforcing CSP");
});
