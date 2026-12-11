// Shared fixtures of the P1D D1 rule tests (mix, availability, estimate). Not a test file: node --test never runs it.
import { LOOKS, LOOK_KEYS } from '../src/looks/catalog.js';

/** Freezes a fixture all the way down, so any in-place change by the code under test throws (ES modules are strict). */
export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** An availability answer for every look: all can be made, except what `over` changes ({ '3d': false, clip: null }). */
export function allAvailable(over = {}) {
  return deepFreeze(Object.fromEntries(LOOK_KEYS.map((key) => {
    const available = Object.hasOwn(over, key) ? over[key] : true;
    return [key, { available, reason: available === true ? 'Ready.' : `The ${key} look cannot be made.`, fix: available === true ? '' : 'Fix it.', waits: available === true ? 'none' : 'setup' }];
  })));
}

/** Only the named looks can be made. */
export const onlyAvailable = (...keys) => allAvailable(Object.fromEntries(LOOK_KEYS.map((key) => [key, keys.includes(key)])));

export const lines = (...roles) => deepFreeze(roles.map((role, i) => ({ lineId: `s${i + 1}`, role, look: null, source: null })));

/** The final look of every line: the mix's choice, or the locked look. */
export function finalLooks(lineList, assignments, locked = []) {
  const byLine = new Map([...locked, ...assignments].map((a) => [a.lineId, a.look]));
  return lineList.map((l) => byLine.get(l.lineId) ?? null);
}

export const labelOf = (key) => LOOKS.find((l) => l.key === key).label;

/** A small seeded number maker, so many different fixtures are the same on every run (no Math.random in tests either). */
export function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
