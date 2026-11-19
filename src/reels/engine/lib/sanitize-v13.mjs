// sanitize-v13.mjs - checks every NEW agent-written string of v1.3 (plan section 9.3 #5) before any tool uses it: closed enums for types, poses and
// props; /^[a-z0-9-]{1,24}$/ for names. Pure, no I/O. checkV13(raw) -> [{field, msg}] (empty = clean). A spec that uses none of the v1.3 options gives [].
// lib/lint.mjs turns each issue into a lint error with code V13 (always, not only under lint.profile "v2": these are safety checks, not taste).
import { TRANSITIONS } from '../bar.mjs';
import { LINT_PROFILES, MOUTH_SOURCES, PROP_KINDS, NAME_RE, BEAT_FLAGS, CHIP_POPS, IDLE_MAX } from '../bar-v2.mjs';

// the 20 poses of the Muse rig (presenter/rig/muse/muse-rig.json, 18 Nov 2026); test/sanitize-v13.test.mjs compares this list with the rig file
export const RIG_POSES = Object.freeze(['rest', 'point_up_left', 'point_up_right', 'open_palms', 'both_hands_up', 'count_1', 'count_2', 'count_3', 'hand_on_chin',
  'thumbs_up', 'arms_wide', 'wave', 'point_viewer', 'hands_on_head', 'facepalm', 'arms_crossed', 'stop', 'finger_lips', 'holding_phone', 'laptop']);
const PROMISE_RE = /^[\p{L}\p{N}][\p{L}\p{N}.,%-]{0,23}$/u;   // a spoken word anchor ("10x", "3.5", "guna"), not a path or a name
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = (v) => { const s = JSON.stringify(v); return s === undefined ? String(v) : s.length > 40 ? `${s.slice(0, 40)}...` : s; };
const finite = (t) => typeof t === 'number' && Number.isFinite(t) && t >= 0;

/** issues of one [t, name] event list: t a finite number >= 0, name in the closed list */
function eventList(list, field, allowed, what, out) {
  if (list === undefined) return;
  if (!Array.isArray(list)) { out.push({ field, msg: `${field} must be a list of [time, ${what}]` }); return; }
  list.forEach((e, k) => {
    if (!Array.isArray(e) || e.length !== 2) { out.push({ field: `${field}[${k}]`, msg: `must be [time, ${what}], got ${show(e)}` }); return; }
    if (!finite(e[0])) out.push({ field: `${field}[${k}][0]`, msg: `time must be a number >= 0, got ${show(e[0])}` });
    if (typeof e[1] !== 'string' || !allowed.includes(e[1])) out.push({ field: `${field}[${k}][1]`, msg: `unknown ${what} ${show(e[1])} (allowed: ${allowed.join('|')})` });
  });
}

/** a v1.3 beat flag: true/false, or a plain name (hero: "bulb") */
function flag(v, field, out) {
  if (v === undefined || typeof v === 'boolean') return;
  if (typeof v !== 'string' || !NAME_RE.test(v)) out.push({ field, msg: `must be true/false or a name of 1-24 characters a-z 0-9 -, got ${show(v)}` });
}

export function checkV13(raw) {
  const out = [];
  if (!isObj(raw)) return out;
  if (raw.lint !== undefined && isObj(raw.lint)) {
    const { profile, promise } = raw.lint;
    if (profile !== undefined && !LINT_PROFILES.includes(profile)) out.push({ field: 'lint.profile', msg: `unknown profile ${show(profile)} (allowed: ${LINT_PROFILES.join('|')})` });
    if (promise !== undefined && (typeof promise !== 'string' || !PROMISE_RE.test(promise))) out.push({ field: 'lint.promise', msg: `must be one spoken word (letters, digits, . , % -; 1-24 characters), got ${show(promise)}` });
  }
  if (isObj(raw.presenter)) {
    const { mouthSource, propEvents, props, idle } = raw.presenter;
    if (mouthSource !== undefined && !MOUTH_SOURCES.includes(mouthSource)) out.push({ field: 'presenter.mouthSource', msg: `unknown mouth source ${show(mouthSource)} (allowed: ${MOUTH_SOURCES.join('|')})` });
    eventList(propEvents, 'presenter.propEvents', PROP_KINDS, 'prop', out);
    if (props !== undefined && typeof props !== 'boolean') out.push({ field: 'presenter.props', msg: `must be true or false (true draws presenter.propEvents), got ${show(props)}` });
    if (idle !== undefined && !(finite(idle) && idle <= IDLE_MAX)) out.push({ field: 'presenter.idle', msg: `must be a number from 0 to ${IDLE_MAX} (scale of the breathing + sway; leave it out for the normal motion), got ${show(idle)}` });
  }
  if (isObj(raw.motion) && raw.motion.chipPop !== undefined && !CHIP_POPS.includes(raw.motion.chipPop)) {
    out.push({ field: 'motion.chipPop', msg: `unknown chip pop ${show(raw.motion.chipPop)} (allowed: ${CHIP_POPS.join('|')})` });
  }
  if (isObj(raw.transition) && raw.transition.type !== undefined && !TRANSITIONS.includes(raw.transition.type)) {
    out.push({ field: 'transition.type', msg: `unknown transition ${show(raw.transition.type)} (allowed: ${TRANSITIONS.join('|')})` });
  }
  (Array.isArray(raw.beats) ? raw.beats : []).forEach((b, i) => {
    if (!isObj(b)) return;
    const at = `beats[${i}]`;
    eventList(b.poseEvents, `${at}.poseEvents`, RIG_POSES, 'pose', out);
    if (isObj(b.in) && b.in.type !== undefined && !TRANSITIONS.includes(b.in.type)) out.push({ field: `${at}.in.type`, msg: `unknown transition ${show(b.in.type)} (allowed: ${TRANSITIONS.join('|')})` });
    if (b.carry !== undefined && (typeof b.carry !== 'string' || !NAME_RE.test(b.carry))) out.push({ field: `${at}.carry`, msg: `a data-carry name must be 1-24 characters a-z 0-9 -, got ${show(b.carry)}` });
    BEAT_FLAGS.forEach((k) => flag(b[k], `${at}.${k}`, out));
    // templates/cursordemo.js loads params.shot as assets/<shot>: it must be a key of spec.assets (a closed set; the page server serves only those keys)
    if (isObj(b.params) && b.params.shot !== undefined && !(typeof b.params.shot === 'string' && isObj(raw.assets) && Object.hasOwn(raw.assets, b.params.shot))) {
      out.push({ field: `${at}.params.shot`, msg: `must be a key of spec.assets, got ${show(b.params.shot)}` });
    }
  });
  return out;
}
