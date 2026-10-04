// Optional AI image generation (OpenAI Images API — paid, off unless you add a key and a price).
// Each image becomes a 'generated_image' asset: it is always labelled "AI-generated
// illustration" on screen, the package discloses AI visuals, and Instagram's AI label is on.
// Never use it to depict real people, real products' interfaces or real events.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { assertBudget, loadPricing, recordCost } from '../core/costs.js';
import { getOps } from '../core/settings.js';
import { IntegrationError, MissingRequirementError, invalid } from '../core/errors.js';
import { newId, nowIso, sha256File, truncate } from '../core/util.js';

const API = process.env.ASM_TEST_OPENAI_IMAGES ?? 'https://api.openai.com/v1/images/generations';

export function imageConfig() {
  return loadPricing().image_generation ?? {};
}

export async function generateImage({ db, secrets, settings, prompt, contentId = null, jobId = null, fetchImpl = (...a) => fetch(...a) }) {
  const text = String(prompt ?? '').trim();
  if (text.length < 10) throw invalid('Describe the image in a sentence (subject, style, composition)');
  const cfg = imageConfig();
  if (cfg.perImage === null || cfg.perImage === undefined) {
    throw new MissingRequirementError('No price is set for image generation', 'Enter the per-image price for your model and quality in config/pricing.json → image_generation.perImage, so the spending limit can be enforced.');
  }
  assertBudget(db, settings, getOps(db), cfg.perImage, 'image generation');
  const key = (await secrets.get('openai_images_api_key')) ?? (await secrets.get('openai_api_key'));
  if (!key) throw new MissingRequirementError('No OpenAI key for images', 'Add it in Setup → Secrets → "OpenAI API key for image generation".');

  let res;
  try {
    res = await fetchImpl(API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, prompt: `${text}\n\nVertical 2:3 illustration for an educational video. No text, no logos, no real people.`, size: cfg.size, quality: cfg.quality, n: 1 }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (err) {
    throw new IntegrationError(`Image generation failed: ${err.message}`, { retryable: true });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new IntegrationError(`Image generation failed: ${truncate(body?.error?.message ?? `HTTP ${res.status}`, 200)}`, { retryable: res.status >= 500 || res.status === 429 });
  const b64 = body?.data?.[0]?.b64_json;
  if (!b64) throw new IntegrationError('Image generation returned no image');

  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.png`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  recordCost(db, settings, { provider: 'openai', operation: 'image generation', model: cfg.model, units: { images: 1, size: cfg.size, quality: cfg.quality }, estimatedUsd: cfg.perImage, actualUsd: cfg.perImage, jobId, contentId });
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at)
     VALUES (?, 'generated_image', ?, ?, ?, ?, ?, '', 'owned', ?, '["youtube","instagram"]', 0, 1, 1, ?, ?)`,
    id, file, `generated-${id}.png`, await sha256File(file), `generated:openai/${cfg.model}`, `Generated with OpenAI ${cfg.model} (check OpenAI's usage terms)`, truncate(`Prompt: ${text}`, 300), contentId, nowIso()
  );
  db.audit('owner', 'asset.generated_image', id, { model: cfg.model, contentId });
  return db.get('SELECT * FROM assets WHERE id = ?', id);
}
