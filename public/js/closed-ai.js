// GitHub closed GitHub Models. The app keeps a saved choice of it as it was and sends nothing there (src/ai/provider-registry.js).
// These say when a screen must tell the owner that the AI chosen in Settings is gone. Pure: settings.ai in, true or false out.
const CLOSED_ID = 'github_models';
const CLOSED_URL = /^https:\/\/models\.(github\.ai|inference\.ai\.azure\.com)\.?(?:[:/?#]|$)/i;

/** The saved free order holds only the closed AI (the server keeps such an order as exactly that). */
export const orderClosed = (ai) => Array.isArray(ai?.fallbackChain) && ai.fallbackChain.length > 0 && ai.fallbackChain.every((id) => id === CLOSED_ID);

/** The main AI is an OpenAI-compatible address of the closed service. */
export const mainClosed = (ai) => ai?.provider === 'openai_compatible' && CLOSED_URL.test(String(ai.openaiCompatible?.baseUrl ?? ''));
