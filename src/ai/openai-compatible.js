// Adapter for non-Claude providers that expose an OpenAI-compatible /chat/completions API
// (OpenAI, OpenRouter, Groq, or a local Ollama/LM Studio server).
import { z } from 'zod';
import { AppError, IntegrationError, MissingRequirementError } from '../core/errors.js';

export async function openaiCompatibleStructured({ baseUrl, apiKey, model, system, user, schema, timeoutMs = 180_000 }) {
  if (!model) throw new MissingRequirementError('No model is set for the OpenAI-compatible provider', 'Set the model name in Setup → AI.');
  const jsonSchema = z.toJSONSchema(schema);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: `${system}\n\nReply with a single JSON object that matches this JSON Schema:\n${JSON.stringify(jsonSchema)}` },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_object' },
      }),
    });
  } catch (err) {
    throw new IntegrationError(`Could not reach ${new URL(baseUrl).host}: ${err?.name === 'AbortError' ? 'timeout' : err?.message}`, { retryable: true });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new MissingRequirementError('The provider rejected the API key', 'Update it in Setup → Secrets.');
  if (res.status === 429 || res.status >= 500) throw new IntegrationError(`Provider returned HTTP ${res.status}`, { retryable: true, status: res.status });
  if (!res.ok) throw new IntegrationError(`Provider returned HTTP ${res.status}`, { status: res.status });
  const body = await res.json();
  const text = body?.choices?.[0]?.message?.content ?? '';
  let json;
  try {
    json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    throw new AppError('ai_bad_output', 'The AI response was not valid JSON', { retryable: true });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new AppError('ai_bad_output', `The AI response did not match the expected structure (${first})`, { retryable: true });
  }
  return {
    data: parsed.data,
    model: body.model ?? model,
    usage: { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 },
  };
}
