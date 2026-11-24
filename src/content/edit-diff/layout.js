// How a point looks: its layout, clip in/out points and card position, and the video's card style.
import { makeItem, orNull, sameValue } from './shared.js';

const layoutOf = (scene) => (scene.shot === 'cutaway' ? 'cutaway' : scene.layout === 'split' ? 'split' : 'face');

function clipOf(scene) {
  const source = scene.visual.type === 'media' ? scene.visual : ['stock', 'recording', 'ai'].includes(scene.broll?.kind) ? scene.broll : null;
  if (!source || (source.clipStart === undefined && source.clipEnd === undefined)) return null;
  return { clipStart: orNull(source.clipStart), clipEnd: orNull(source.clipEnd) };
}

function motionOf(pkg, sceneId) {
  const control = (pkg.editSettings?.transforms ?? []).find((t) => t.sceneId === sceneId);
  if (!control) return null;
  return structuredClone(Object.fromEntries(Object.entries(control).filter(([key]) => key !== 'sceneId')));
}

const sceneItem = (scene, field, labelKey, command, before, after) => makeItem({
  id: `layout:${field}:${scene.id}`, kind: 'layout', labelKey, field, sceneId: scene.id, command, before, after, at: { type: 'scene', sceneId: scene.id },
});

function diffScene(scene, was, before, after) {
  const items = [];
  const [oldLayout, newLayout] = [layoutOf(was), layoutOf(scene)];
  if (oldLayout !== newLayout) items.push(sceneItem(scene, 'layout', 'diff.layout.scene', 'scene.layout', { layout: oldLayout }, { layout: newLayout }));
  const [oldClip, newClip] = [clipOf(was), clipOf(scene)];
  if (!sameValue(oldClip, newClip)) items.push(sceneItem(scene, 'clip', 'diff.layout.clip', 'scene.clip', oldClip, newClip));
  const [oldMotion, newMotion] = [motionOf(before, scene.id), motionOf(after, scene.id)];
  if (!sameValue(oldMotion, newMotion)) items.push(sceneItem(scene, 'motion', 'diff.layout.motion', 'motion.control', oldMotion, newMotion));
  return items;
}

export function diffLayout(before, after) {
  const was = new Map(before.scenes.map((s) => [s.id, s]));
  const items = after.scenes.flatMap((scene) => (was.has(scene.id) ? diffScene(scene, was.get(scene.id), before, after) : []));
  if (before.cardStyle !== after.cardStyle) {
    items.push(makeItem({
      id: 'layout:card_style', kind: 'layout', labelKey: 'diff.layout.card_style', field: 'cardStyle', command: 'style.set',
      before: { cardStyle: orNull(before.cardStyle) }, after: { cardStyle: orNull(after.cardStyle) }, at: { type: 'whole' },
    }));
  }
  return items;
}
