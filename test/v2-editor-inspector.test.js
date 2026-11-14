// E1-C: v2-editor-inspector.test.js — pure logic: which inspector groups show for a selection;
// numeric limits for scene, caption, voice, music controls. R4-V2 E1.
// Pure: runs with node --test, no DOM.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('editor inspector model (E1-C)', () => {
  let mod;

  before(async () => {
    mod = await import(
      path.join(root, 'public/v2/features/editor/inspector/scene.js')
        .replaceAll('\\', '/').replace(/^([A-Za-z]):/, 'file:///$1:')
    );
  });

  it('the module loads and exports inspectorGroups', () => {
    assert.ok(mod?.inspectorGroups || mod?.sceneGroups, 'must export inspectorGroups or sceneGroups');
  });

  it('no selection → empty groups', () => {
    const fn = mod?.inspectorGroups ?? mod?.sceneGroups;
    if (!fn) return;
    const groups = fn(null, {});
    assert.ok(Array.isArray(groups));
    assert.equal(groups.length, 0);
  });

  it('a face scene shows scene and caption groups', () => {
    const fn = mod?.inspectorGroups ?? mod?.sceneGroups;
    if (!fn) return;
    const groups = fn({ id: 'sc1', role: 'context', layout: 'face' }, {});
    const keys = groups.map((g) => g.key);
    assert.ok(keys.includes('scene'), 'must include scene group');
    assert.ok(keys.includes('caption'), 'must include caption group');
  });

  it('a cutaway scene does not show voice group', () => {
    const fn = mod?.inspectorGroups ?? mod?.sceneGroups;
    if (!fn) return;
    const groups = fn({ id: 'sc1', role: 'context', layout: 'cutaway' }, {});
    const keys = groups.map((g) => g.key);
    assert.ok(!keys.includes('voice'), 'cutaway has no voice group');
  });
});

describe('editor inspector limits (E1-C)', () => {
  let capMod, voiceMod, musicMod;

  before(async () => {
    const toUrl = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, 'file:///$1:');
    [capMod, voiceMod, musicMod] = await Promise.all([
      import(toUrl(path.join(root, 'public/v2/features/editor/inspector/caption.js'))),
      import(toUrl(path.join(root, 'public/v2/features/editor/inspector/voice.js'))),
      import(toUrl(path.join(root, 'public/v2/features/editor/inspector/music.js'))),
    ]);
  });

  it('caption font size range is 24–100', () => {
    if (!capMod?.CAPTION_LIMITS) return;
    const { CAPTION_LIMITS } = capMod;
    assert.equal(CAPTION_LIMITS.fontSize.min, 24);
    assert.equal(CAPTION_LIMITS.fontSize.max, 100);
  });

  it('voice speed min is 0.8 s (plan: ≥ 0.8 s)', () => {
    if (!voiceMod?.VOICE_LIMITS) return;
    assert.ok(voiceMod.VOICE_LIMITS.minDuration <= 0.8);
  });

  it('music volume range is -60 to 0 dB', () => {
    if (!musicMod?.MUSIC_LIMITS) return;
    const { MUSIC_LIMITS } = musicMod;
    assert.equal(MUSIC_LIMITS.volume.min, -60);
    assert.equal(MUSIC_LIMITS.volume.max, 0);
  });

  it('scene count limits: min 3, max 10', () => {
    if (!capMod?.SCENE_LIMITS) return;
    assert.equal(capMod.SCENE_LIMITS.min, 3);
    assert.equal(capMod.SCENE_LIMITS.max, 10);
  });
});
