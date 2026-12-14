// W0.5: calls of the Post to Facebook switch (src/web/api-fb-switch.js). Every change is a click; turning off is sent only with confirmed: true.
import { lazyApi } from '../../core/jobs.js';

const BASE = '/api/settings/facebook-switch';
const callOf = (deps) => deps.call ?? lazyApi;

export const loadSwitch = (deps = {}) => callOf(deps)('GET', BASE);
export const loadPreflight = (deps = {}) => callOf(deps)('GET', `${BASE}/preflight`);
export const loadEligibility = (deps = {}) => callOf(deps)('GET', `${BASE}/eligibility`);
export const turnOff = (deps = {}) => callOf(deps)('POST', BASE, { on: false, confirmed: true });
export const turnOn = (deps = {}) => callOf(deps)('POST', BASE, { on: true });
