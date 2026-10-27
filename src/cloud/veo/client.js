// Official Google Cloud REST only. No browser cookies, CLI spawning, account rotation or retry of submit.
// https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-text
import { IntegrationError, invalid, MissingRequirementError } from '../../core/errors.js';
import { sha256 } from '../../core/util.js';
import { validateVeoRequest } from './capabilities.js';

const MAX_RESPONSE = 96 * 1024 ** 2;
const checkedProject = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(v);
const checkedModel = (v) => ['veo-3.1-generate-001', 'veo-3.1-fast-generate-001'].includes(v);

async function boundedJson(response, maxBytes) {
  const length = response.headers?.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > maxBytes)) throw new IntegrationError('The Veo response exceeded its size limit');
  const mime = response.headers?.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (mime !== 'application/json') throw new IntegrationError('Veo returned an unexpected response type');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new IntegrationError('The Veo response exceeded its size limit');
    chunks.push(Buffer.from(chunk));
  }
  if (length && Number(length) !== bytes) throw new IntegrationError('The Veo response was truncated');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new IntegrationError('Veo returned an unreadable response'); }
}

export function createVeoClient({ project, region = 'us-central1', model, fetchImpl = globalThis.fetch,
  getAccessToken, loadReference, now = () => new Date(), timeoutMs = 60_000, maxResponseBytes = MAX_RESPONSE } = {}) {
  if (!checkedProject(project) || region !== 'us-central1' || !checkedModel(model)) throw invalid('Choose a verified Cloud project, region and Veo model');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000 || !Number.isInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 192 * 1024 ** 2) throw invalid('Invalid Veo request limits');
  const base = `https://${region}-aiplatform.googleapis.com/v1/projects/${project}/locations/${region}/publishers/google/models/${model}`;
  const operationPrefix = `projects/${project}/locations/${region}/publishers/google/models/${model}/operations/`;
  const checkOperation = (name) => {
    if (typeof name !== 'string' || !name.startsWith(operationPrefix) || !/^[a-zA-Z0-9_-]{1,160}$/.test(name.slice(operationPrefix.length))) throw invalid('This Veo operation does not belong to the configured project and model');
    return name;
  };
  async function call(method, payload, max = maxResponseBytes) {
    if (typeof getAccessToken !== 'function') throw new MissingRequirementError('Veo backend authentication is not configured', 'Keep Flow import selected until official account setup is authorized.');
    const token = await getAccessToken();
    if (typeof token !== 'string' || !token || token.length > 16_384 || /[\r\n]/.test(token)) throw new MissingRequirementError('Veo backend authentication is unavailable');
    let response;
    try {
      response = await fetchImpl(`${base}:${method}`, { method: 'POST', redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) {
        // Provider bodies can repeat prompts or signed URLs. Never copy them into errors or job history.
        await response.body?.cancel?.();
        const err = new IntegrationError(`Veo refused the ${method === 'predictLongRunning' ? 'generation request' : 'status check'} (HTTP ${response.status})`, { retryable: method !== 'predictLongRunning' && (response.status === 429 || response.status >= 500) });
        const retry = response.headers?.get('retry-after');
        err.retryAfterMs = /^\d{1,4}$/.test(retry ?? '') ? Math.min(600_000, Number(retry) * 1000) : null;
        throw err;
      }
      return await boundedJson(response, max);
    } catch (err) {
      if (err instanceof IntegrationError) throw err;
      throw new IntegrationError('The Veo request could not be confirmed', { retryable: method !== 'predictLongRunning' });
    }
  }

  return {
    checkOperation,
    async submit(rawIntent) {
      const intent = validateVeoRequest(rawIntent, { now: now() });
      if (intent.project !== project || intent.region !== region || intent.model !== model) throw invalid('The authorized shot and configured Veo client do not match');
      const instance = { prompt: intent.prompt };
      for (const ref of intent.references) {
        if (typeof loadReference !== 'function') throw new MissingRequirementError('This authorized reference is not available to the Veo backend');
        const bytes = await loadReference(ref.assetId);
        if (!Buffer.isBuffer(bytes) || bytes.length !== ref.sizeBytes || sha256(bytes) !== ref.sha256) throw invalid('A reference changed after generation was authorized');
        if ((ref.mimeType === 'image/png' && !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
          || (ref.mimeType === 'image/jpeg' && !(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255))) throw invalid('An authorized reference does not have its declared image type');
        const image = { bytesBase64Encoded: bytes.toString('base64'), mimeType: ref.mimeType };
        if (ref.role === 'first') instance.image = image;
        else if (ref.role === 'last') instance.lastFrame = image;
        else (instance.referenceImages ??= []).push({ image, referenceType: 'asset' });
      }
      const parameters = { aspectRatio: intent.aspectRatio, durationSeconds: intent.durationSeconds,
        sampleCount: intent.sampleCount, resolution: intent.resolution, generateAudio: intent.generateAudio,
        personGeneration: 'allow_adult', ...(intent.seed !== undefined ? { seed: intent.seed } : {}),
        ...(intent.negativePrompt ? { negativePrompt: intent.negativePrompt } : {}) };
      // No storageUri: Google documents inline video bytes as the supported no-new-bucket route.
      const out = await call('predictLongRunning', { instances: [instance], parameters }, 128 * 1024);
      return { operationName: checkOperation(out?.name) };
    },
    async poll(operationName) {
      const out = await call('fetchPredictOperation', { operationName: checkOperation(operationName) });
      if (!out || typeof out !== 'object' || (out.name && out.name !== operationName)) throw new IntegrationError('Veo returned a different operation');
      if (out.done !== true) return { operationName, done: false };
      if (out.error) return { operationName, done: true, error: { code: String(out.error.code ?? 'provider_error').slice(0, 40), message: 'Veo reported a failed generation' } };
      return { operationName, done: true, videos: Array.isArray(out.response?.videos) ? out.response.videos : [],
        filteredCount: Number.isInteger(out.response?.raiMediaFilteredCount) ? out.response.raiMediaFilteredCount : 0 };
    },
  };
}
