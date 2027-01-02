import { previewSpec } from './preview-spec.js';

export function previewClient(origin, credential, send = fetch) {
  const parsed = URL.parse(origin);
  if (!parsed || parsed.origin !== origin || !/^https:\/\/[a-z0-9-]+\.kuberns\.cloud$/.test(origin))
    throw new Error('Set ASM_PREVIEW_ORIGIN to the exact HTTPS Kuberns origin without a trailing slash.');
  if (!/^[\w-]{43}$/.test(credential ?? '')) throw new Error('Set the worker credential in this process.');

  async function post(body) {
    const response = await send(origin+'/worker', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
      headers:{ Authorization:'Bearer '+credential, Origin:origin, 'Content-Type':'application/json' },
      body:JSON.stringify(body),
    });
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json' || !response.body) {
      await response.body?.cancel();
      throw new Error('Worker unavailable');
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 4096) throw new Error('Unexpected worker response');
      chunks.push(chunk);
    }
    const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (reply.ok !== true) throw new Error('Request refused');
    return reply.data;
  }
  return {
    async poll() {
      const reply = await post({ action:'poll' });
      return reply === null ? null : previewSpec.parse(reply);
    },
    pulse: lease => post({ action:'pulse', lease }),
    complete: (lease,saved) => post({ action:saved?'saved':'failed', lease }),
  };
}
