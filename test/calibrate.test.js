// Editor plan Phase 3.4: his QC ticks read with Wilson intervals (a craft warning he nearly always leaves is offered as
// "noted, not asked", for his confirm), the golden gate (a rule that changes how his takes are joined must not break
// review 104's approved edit), and the critic reading every block of its config.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, fakeRenderAndQc, settingsFor, defaultSettings } from './helpers.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import { MIN_VIDEOS, MUTE_FROM, qcCalibration, wilson } from '../src/learning/calibrate.js';
import { GATE, golden104, goldenGate } from '../src/learning/gate.js';
import { confirmRule, listRules, mutedChecks, suggestFromQc } from '../src/learning/rules.js';
import { BLOCKS, criticConfig } from '../src/critic/config.js';

test('the Wilson interval: 9 of 9 is at least 70%; 5 of 5 is not yet 60%, 6 of 6 is; 9 of 10 just under; nothing seen says nothing', () => {
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const w = (k, n) => { const { low, high } = wilson(k, n); return [r3(low), r3(high)]; };
  assert.deepEqual(w(9, 9), [0.701, 1]);
  assert.equal(w(5, 5)[0], 0.566);
  assert.equal(w(6, 6)[0], 0.61);
  assert.deepEqual(w(3, 10), [0.108, 0.603]);
  // 0.596: shown as 60% to two places, but under the 0.6 a mute needs (decided on the unrounded value).
  assert.equal(w(9, 10)[0], 0.596);
  assert.deepEqual(wilson(0, 0), { low: 0, high: 1 });
  assert.ok(MIN_VIDEOS === 5 && MUTE_FROM === 0.6);
});

const warn = (id, label = id) => ({ id, status: 'warn', label, group: 'g', detail: '' });
const pass = (id, label = id) => ({ id, status: 'pass', label, group: 'g', detail: '' });

/** A video with renders whose QC gave `reports` (oldest first), approved on the last with `ticked`. */
async function video(db, n, reports, ticked, { revoked = false, sameTime = false } = {}) {
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const item = createContentItem(db, { title: `Video ${n}`, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('counter-arguments'), settingsFor(db)), { createdBy: 'test' });
  let last = null;
  for (const [i, checks] of reports.entries()) {
    last = await fakeRenderAndQc(db, item.id, v.id, { checks });
    db.run('UPDATE qc_reports SET created_at = ? WHERE render_id = ?', `2026-10-${String(10 + n).padStart(2, '0')}T0${sameTime ? 0 : i}:00:00.000Z`, last.renderId);
  }
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at, revoked_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', ?, ?, ?)",
    newId('apr'), item.id, v.id, last.renderId, JSON.stringify(ticked), `2026-10-${String(10 + n).padStart(2, '0')}T09:00:00.000Z`, revoked ? '2026-10-30T00:00:00.000Z' : null);
}

test('his ticks, warning by warning: left as it was, fixed, and a mute offered only where they clearly support it', async () => {
  const db = freshDb();
  try {
    // Six approved videos with the hook-formula warning left as it was; on two, the phrasing warning was fixed first.
    for (let n = 1; n <= 6; n += 1) {
      const first = n <= 2 ? [warn('hook.formula', 'Hook: talks to the viewer'), warn('writing.human')] : [warn('hook.formula', 'Hook: talks to the viewer')];
      const approved = [warn('hook.formula', 'Hook: talks to the viewer'), pass('writing.human')];
      // Video 1's two checks carry the same time: which came first is their order, not the clock.
      await video(db, n, n <= 2 ? [first, approved] : [approved], ['hook.formula'], { sameTime: n === 1 });
    }
    // Honesty and the critic's own checks are counted, but never offered as mutes; a warning a rule already notes, and
    // a revoked approval, are not evidence.
    await video(db, 7, [[warn('claims.attribution'), warn('critic.transitions'), { ...pass('writing.spoken'), muted: 'qc.mute.writing_spoken' }]], ['claims.attribution', 'critic.transitions']);
    await video(db, 8, [[warn('hook.length')]], ['hook.length'], { revoked: true });
    const rows = qcCalibration(db);
    const by = Object.fromEntries(rows.map((r) => [r.check, r]));
    assert.deepEqual(rows[0].check, 'hook.formula', 'the most met first');
    assert.deepEqual([by['hook.formula'].videos, by['hook.formula'].leftAsIs, by['hook.formula'].fixed, by['hook.formula'].low], [6, 6, 0, 0.61]);
    assert.equal(by['hook.formula'].label, 'Hook: talks to the viewer');
    assert.deepEqual([by['hook.formula'].rule, by['hook.formula'].suggested], ['qc.mute.hook_formula', true]);
    assert.deepEqual([by['writing.human'].videos, by['writing.human'].leftAsIs, by['writing.human'].fixed, by['writing.human'].suggested], [2, 0, 2, false]);
    assert.deepEqual([by['claims.attribution'].rule, by['claims.attribution'].suggested], [null, false], 'honesty: always asked');
    assert.deepEqual([by['critic.transitions'].protected, by['critic.transitions'].suggested], [true, false]);
    assert.ok(!by['writing.spoken'], 'noted by a rule already: not new evidence');
    assert.ok(!by['hook.length'], 'a revoked approval counts for nothing');
    // The suggestion, once, with its numbers; nothing else.
    assert.deepEqual(suggestFromQc(db), ['qc.mute.hook_formula']);
    assert.deepEqual(suggestFromQc(db), [], 'once');
    const rule = listRules(db).find((r) => r.key === 'qc.mute.hook_formula');
    assert.equal(rule.status, 'candidate');
    assert.deepEqual(rule.evidence, [{ check: 'hook.formula', leftAsIs: 6, fixed: 0, videos: 6, low: 0.61, high: 1 }]);
    assert.match(rule.history[0].why, /left "Hook: talks to the viewer" as it was on 6 of 6 videos \(95%: at least 61%\)/);
    // He confirms it: the warning is noted from then on.
    confirmRule(db, 'qc.mute.hook_formula');
    assert.ok(mutedChecks(db).has('hook.formula'));
  } finally {
    db.close();
  }
});

test('the golden gate: review 104 plans cleanly with Setup as it is; a pause under 0.13 s or a much longer 104 is refused', () => {
  const plan = golden104();
  assert.ok(plan, "review 104's takes are with the tests");
  const s = defaultSettings();
  assert.deepEqual(goldenGate(s, s, { plan }), { checked: true, findings: [] });
  const step = goldenGate(s, { ...s, aiEdit: { ...s.aiEdit, pauseScale: 0.6 } }, { plan });
  assert.deepEqual(step.findings, [], 'the learned pauses at their hard limit still plan cleanly');
  const rushed = goldenGate(s, { ...s, aiEdit: { ...s.aiEdit, pauseScale: 0.3, gapSeconds: 0.1 } }, { plan });
  assert.ok(rushed.findings.some((f) => new RegExp(`under ${GATE.minPause} s`).test(f)), rushed.findings.join('; '));
  // Wider gaps cannot stretch 104 (a pause takes only the quiet his takes have): its length holds.
  assert.deepEqual(goldenGate(s, { ...s, aiEdit: { ...s.aiEdit, gapSeconds: 1.2, pointGapSeconds: 1.5 } }, { plan }).findings, []);
  // The rest of the gate on a stand-in plan: other lines, a pace out of range, a length 10% off.
  const fake = (opts) => ({ lines: (opts.gap > 1 ? ['a'] : ['a', 'b']).map((id) => ({ id })), speed: opts.speed, pieces: [{ gapAfter: 0.3 }, { gapAfter: 0 }], seconds: opts.pauseScale > 1 ? 100 : 89 });
  const findings = goldenGate(s, { ...s, aiEdit: { ...s.aiEdit, gapSeconds: 2, speed: 1.2, pauseScale: 1.4 } }, { plan: fake }).findings;
  assert.equal(findings.length, 3, findings.join('; '));
  assert.match(findings.join('; '), /keep other lines \(1 instead of 2\).*pace would be 1\.2x.*would run 100\.0 s instead of 89\.0 s/);
  // Where 104's takes are not (the cloud render's copy of the code), the gate says it did not check.
  ensureDataDirs();
  const empty = fs.mkdtempSync(path.join(paths.data, 'no-golden-'));
  assert.deepEqual(goldenGate(s, s, { plan: golden104({ dir: empty }) }), { checked: false, why: "review 104's takes are not on this computer", findings: [] });
  // Takes that cannot be read (a file cut short) or planned: not checked, said plainly, never an error of the gate's own.
  for (const f of ['edit-104.json', 'edit-104-levels.json']) fs.writeFileSync(path.join(empty, f), '{"takes": [');
  const broken = goldenGate(s, s, { dir: empty });
  assert.equal(broken.checked, false);
  assert.match(broken.why, /could not be planned as it is/);
  assert.equal(goldenGate(s, s, { plan: () => { throw new Error('no words'); } }).why, 'review 104 could not be planned as it is (no words)');
});

test('a pace or pause rule goes live only through the gate; refused, it stays suggested and Setup is unchanged', () => {
  const db = freshDb();
  try {
    const before = settingsFor(db).aiEdit.pauseScale;
    const refuse = () => ({ checked: true, findings: ['3 pause(s) between his pieces would be under 0.13 s'] });
    assert.throws(() => confirmRule(db, 'edit.pauses_shorter', { gate: refuse }), /Not confirmed: 3 pause\(s\)/);
    assert.equal(settingsFor(db).aiEdit.pauseScale, before);
    assert.equal(listRules(db).find((r) => r.key === 'edit.pauses_shorter').status, 'candidate');
    // Through the real gate (104 plans cleanly one step shorter): live, and its history says it was checked.
    const rule = confirmRule(db, 'edit.pauses_shorter');
    assert.equal(rule.status, 'confirmed');
    assert.equal(settingsFor(db).aiEdit.pauseScale, Math.round((before - 0.1) * 100) / 100);
    assert.match(rule.history.at(-1).why, /review 104 still plans cleanly/);
    // A rule that does not touch the join is never gated.
    let called = false;
    confirmRule(db, 'length.max_88', { gate: () => { called = true; return { checked: true, findings: ['x'] }; } });
    assert.equal(called, false);
  } finally {
    db.close();
  }
});

test('the critic reads every block of its config (the story limit was skipped before)', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(paths.root, 'config', 'critic.json'), 'utf8'));
  assert.deepEqual(Object.keys(raw).filter((k) => !['version', 'about'].includes(k)).sort(), [...BLOCKS].sort());
  assert.equal(criticConfig().story.minSpeechShare, raw.story.minSpeechShare);
});
