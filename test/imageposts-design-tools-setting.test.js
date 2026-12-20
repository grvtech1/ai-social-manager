// Phase 09 section 5.1: the one off-switch for the image-post design tools, imagePosts.designTools, default OFF.
// Settings stored before the key existed load unchanged and read false; a stored true is kept.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { defaultSettings, settingsSchema, validateSettings } from '../src/core/settings.js';

test('RED: the switch is off by default, in the defaults file and after validation', () => {
  assert.equal(defaultSettings().imagePosts.designTools, false, 'config/default-settings.json carries the key');
  assert.equal(validateSettings(defaultSettings()).imagePosts.designTools, false);
});

test('RED: an imagePosts block stored before the key existed validates and reads false', () => {
  const { designTools, ...oldBlock } = defaultSettings().imagePosts;
  const parsed = settingsSchema.parse({ ...defaultSettings(), imagePosts: oldBlock });
  assert.equal(parsed.imagePosts.designTools, false);
  assert.deepEqual({ ...parsed.imagePosts, designTools: undefined }, { ...oldBlock, designTools: undefined }, 'the other keys load unchanged');
});

test('RED: a stored true is kept, and a fresh database reads false until it is turned on', () => {
  assert.equal(settingsSchema.parse({ ...defaultSettings(), imagePosts: { ...defaultSettings().imagePosts, designTools: true } }).imagePosts.designTools, true);
  assert.equal(settingsSchema.safeParse({ ...defaultSettings(), imagePosts: { ...defaultSettings().imagePosts, designTools: 'yes' } }).success, false);
  const db = freshDb('design-tools-setting');
  assert.equal(settingsFor(db).imagePosts.designTools, false);
  assert.equal(settingsFor(db, { imagePosts: { designTools: true } }).imagePosts.designTools, true);
  assert.equal(settingsFor(db).imagePosts.designTools, true, 'saved');
});
