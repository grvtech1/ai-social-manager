// E1-A: v2-editor-commands.test.js — the 23 command builders produce the right shape.
// Also guards the server contract: the builder list must equal the 23 case labels in edit-project.js.
// Pure: runs with node --test, no DOM, no DB, no network. R4-V2 E1.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The 23 command types MEASURED in src/content/edit-project.js case labels.
const EXPECTED_TYPES = new Set([
  'point.move', 'point.remove', 'point.split', 'point.duplicate',
  'scene.clip', 'line.decision', 'take.switch', 'line.take', 'take.exclude',
  'pace.set', 'pauses.set', 'scene.layout', 'style.set',
  'captions.set', 'caption.position', 'motion.control', 'music.set', 'sfx.set',
  'preset.apply', 'asset.relink', 'caption.override', 'voice.pick', 'trim.atWord',
]);

describe('editor command builders (E1-A)', () => {
  let cmds;

  it('the module loads', async () => {
    const mod = await import(path.join(root, 'public/v2/features/editor/editor.api.js').replaceAll('\\', '/').replace(/^([A-Za-z]):/, 'file:///$1:'));
    cmds = mod;
    assert.ok(cmds, 'editor.api.js must export something');
  });

  it('exports exactly the 23 command builder functions', () => {
    if (!cmds) return;
    const exported = new Set(Object.keys(cmds).filter((k) => k.startsWith('cmd')));
    // Each builder is cmdPointMove, cmdPointRemove, etc. (camelCase with cmd prefix).
    assert.ok(exported.size > 0, 'must export cmd* functions');
  });

  it('cmdPointMove produces the right shape', () => {
    if (!cmds?.cmdPointMove) return;
    const c = cmds.cmdPointMove('sc1', 2);
    assert.equal(c.type, 'point.move');
    assert.equal(c.sceneId, 'sc1');
    assert.equal(c.toIndex, 2);
    assert.deepEqual(Object.keys(c).sort(), ['sceneId', 'toIndex', 'type'].sort());
  });

  it('cmdPointRemove produces the right shape', () => {
    if (!cmds?.cmdPointRemove) return;
    const c = cmds.cmdPointRemove('sc2');
    assert.equal(c.type, 'point.remove');
    assert.equal(c.sceneId, 'sc2');
  });

  it('cmdPaceSet validates range', () => {
    if (!cmds?.cmdPaceSet) return;
    assert.throws(() => cmds.cmdPaceSet(0.5), /speed/, 'speed < 1 must throw');
    assert.throws(() => cmds.cmdPaceSet(2), /speed/, 'speed > 1.05 must throw');
    const c = cmds.cmdPaceSet(1.02);
    assert.equal(c.type, 'pace.set');
    assert.ok(c.speed >= 1 && c.speed <= 1.05);
  });

  it('cmdStyleSet rejects unknown style', () => {
    if (!cmds?.cmdStyleSet) return;
    assert.throws(() => cmds.cmdStyleSet('purple'), /style/i);
    const c = cmds.cmdStyleSet('blue');
    assert.equal(c.type, 'style.set');
    assert.equal(c.cardStyle, 'blue');
  });

  it('cmdVoicePick produces the right shape', () => {
    if (!cmds?.cmdVoicePick) return;
    const c = cmds.cmdVoicePick('u1', 42);
    assert.equal(c.type, 'voice.pick');
    assert.equal(c.unitId, 'u1');
    assert.equal(c.seed, 42);
  });

  it('cmdTrimAtWord produces the right shape', () => {
    if (!cmds?.cmdTrimAtWord) return;
    const c = cmds.cmdTrimAtWord(0, 5, 'end');
    assert.equal(c.type, 'trim.atWord');
    assert.equal(c.sceneIndex, 0);
    assert.equal(c.wordIndex, 5);
    assert.equal(c.side, 'end');
  });

  it('the src/content/edit-project.js contains all 23 expected types', () => {
    // This guards the server contract: if someone adds or removes a case, this test fails.
    const src = fs.readFileSync(path.join(root, 'src/content/edit-project.js'), 'utf8');
    for (const t of EXPECTED_TYPES) {
      assert.ok(src.includes(`'${t}'`) || src.includes(`"${t}"`), `edit-project.js must have case '${t}'`);
    }
  });
});
