// Loaded into the browser test's server (NODE_OPTIONS --import): made-up pages stand in for the network, and nothing
// else is reached. ASM_OFFLINE refuses before the reader's transport, so it is lifted here, with both doors closed first.
import { transport } from '../src/research/fetch.js';

const page = (title, sentences) => `<html><head><title>${title}</title></head><body><main>${sentences.map((s) => `<p>${s}</p>`).join('')}</main></body></html>`;

const PAGES = {
  'https://93.184.216.34/lumo-launch': page('Lumo ships a faster model for everyone who writes, draws and builds', [
    'Lumo released its new model on July 19 in San Francisco.',
    'The company says the plan costs $20 a month, the same as last year, with no extra charge for the longer answers that most people had asked for since spring.',
    'More than 5 million people have used it.',
    'It is 40 percent faster than the one before and needs 12 GB of memory on a laptop.',
    'It will be free for everyone from 29 September.',
  ]),
  'https://93.184.216.34/lumo-india': page('Lumo in India', [
    'In India the plan is priced at ₹1,700 a month.',
    'It speaks 100 languages and opens to all from 28 September.',
  ]),
};

globalThis.fetch = async () => { throw new Error('No network in this test.'); };
transport.get = async (url) => new Response(PAGES[String(url)] ?? 'no', { status: PAGES[String(url)] ? 200 : 403 });
delete process.env.ASM_OFFLINE;
