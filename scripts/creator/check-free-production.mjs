// Readiness only against the signed-in local app; no generation, installation or setting changes.
import { appClient } from './app-api.mjs';

const call = await appClient();
const tools = await call('GET', '/api/production/tools');
const { settings } = await call('GET', '/api/settings');
console.log(JSON.stringify({
  checkedAt: new Date().toISOString(),
  active: { mainAi: settings.ai.provider, editAi: settings.aiEdit.ai, localModel: settings.ai.local.model || null, speech: settings.production.timing.method },
  readiness: tools,
  note: 'Readiness is not an inference benchmark or a creative-quality approval. No model was loaded or downloaded.',
}, null, 2));
