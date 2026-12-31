// Claude adapter using the official Anthropic SDK with structured outputs.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { AppError, IntegrationError, MissingRequirementError } from '../core/errors.js';
import { trimOverlongStrings } from './json-repair.js';
import { limitWindowOf } from './failure-class.js';
import { isLocalNetworkFailure } from './openai-compatible.js';

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

function asAppError(err) {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new MissingRequirementError('Anthropic rejected the API key', 'Update the key in Setup → Secrets. Keys are created at console.anthropic.com.');
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new IntegrationError('Anthropic does not recognise this model', { hint: 'Pick a listed model in Setup → AI.' });
  }
  if (err instanceof Anthropic.RateLimitError) return new IntegrationError('Anthropic rate limit reached', { retryable: true, status: 429 });
  if (err instanceof Anthropic.BadRequestError) {
    return new IntegrationError(`Anthropic rejected the request: ${err.message}`.slice(0, 400), { status: 400 });
  }
  if (err instanceof Anthropic.APIConnectionError) return new IntegrationError('Could not reach the Anthropic API', { retryable: true, hint: 'Check the internet connection.' });
  if (err instanceof Anthropic.APIError) return new IntegrationError(`Anthropic API error ${err.status}`, { retryable: (err.status ?? 500) >= 500 });
  return err;
}

/** The app's error, with the marks for the stored reason of a failure (src/ai/failure-class.js); nothing else reads them. */
function mapError(err) {
  if (!(err instanceof Anthropic.APIError)) return asAppError(err);
  const timedOut = err instanceof Anthropic.APIConnectionTimeoutError;
  return Object.assign(asAppError(err), {
    httpStatus: err.status ?? null,
    limitWindow: err.status === 429 ? limitWindowOf(err.message) : null,
    timedOut,
    offline: !timedOut && err instanceof Anthropic.APIConnectionError && isLocalNetworkFailure(err.cause),
  });
}

/**
 * One structured call. Returns validated data plus token usage. The schema is enforced by the
 * API (output_config.format) and re-checked locally; a 400 on the schema retries once with
 * prompt-only JSON instructions so an unsupported constraint never blocks the pipeline.
 * beforeSend throws when the request may no longer be sent: it runs before each one, the client's own second tries too.
 */
export async function anthropicStructured({ apiKey, model, effort, maxTokens, system, user, schema, fallbacks, beforeSend = () => {} }) {
  let stopped = null;
  const send = async (...request) => {
    try { beforeSend(); } catch (err) { stopped = err; throw err; }
    return fetch(...request);
  };
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 180_000, fetch: send });
  const base = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] };

  async function call(withFormat) {
    const output_config = withFormat ? { effort, format: zodOutputFormat(schema) } : { effort };
    const params = { ...base, output_config };
    return fallbacks
      ? client.beta.messages.create({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' })
      : client.messages.create(params);
  }

  let response;
  let usedFormat = true;
  try {
    response = await call(true);
  } catch (err) {
    if (stopped) throw stopped;
    if (err instanceof Anthropic.BadRequestError && /output_config|format|schema/i.test(err.message)) {
      usedFormat = false;
      try {
        response = await call(false);
      } catch (inner) {
        throw stopped ?? mapError(inner);
      }
    } else {
      throw mapError(err);
    }
  }

  if (response.stop_reason === 'refusal') {
    const category = response.stop_details?.category ?? 'unspecified';
    throw new AppError('ai_refusal', `Claude declined this request (category: ${category})`, { hint: 'Rephrase the topic or write this script manually.' });
  }
  if (response.stop_reason === 'max_tokens') {
    throw new AppError('ai_truncated', 'The AI response hit the token limit before finishing', { hint: 'Raise "max tokens" in Setup → AI.' });
  }
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const jsonText = usedFormat ? text : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  let json;
  try {
    json = JSON.parse(jsonText);
  } catch {
    throw new AppError('ai_bad_output', 'The AI response was not valid JSON', { retryable: true });
  }
  let parsed = schema.safeParse(json);
  if (!parsed.success) {
    // An over-long explanatory field is cut to its limit instead of failing the whole job; spoken text never is (src/ai/json-repair.js).
    const cut = trimOverlongStrings(json, parsed.error.issues);
    const again = cut.changed.length ? schema.safeParse(cut.value) : null;
    if (again?.success) parsed = again;
  }
  if (!parsed.success) {
    const first = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new AppError('ai_bad_output', `The AI response did not match the expected structure (${first})`, { retryable: true });
  }
  const u = response.usage ?? {};
  return {
    data: parsed.data,
    model: response.model ?? model,
    usage: {
      inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? 0,
    },
  };
}
