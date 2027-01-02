// Outbound only. Run in a fresh process, without starting a local HTTP server.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.platform !== 'win32') throw new Error('This preview uses the Windows voice.');
const origin = process.env.ASM_PREVIEW_ORIGIN;
const credential = process.env.ASM_PREVIEW_TOKEN;
for (const key of Object.keys(process.env)) if (/^ASM_/i.test(key)) delete process.env[key];
if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('Enable TLS certificate verification.');
const parent = path.join(os.homedir(),'AI-PopUp-Previews');
const disk = fs.statfsSync(os.homedir());
if (disk.bavail * disk.bsize < 3e9) throw new Error('The app needs 3 GB free on the output drive.');
fs.mkdirSync(parent,{recursive:true});
if (fs.lstatSync(parent).isSymbolicLink()) throw new Error('Use a real output folder.');
const root = fs.mkdtempSync(path.join(parent,'session-'));
const work = path.join(root,'work');
fs.mkdirSync(work);
Object.assign(process.env,{ ASM_DATA_DIR:work, ASM_NO_MODEL_DOWNLOADS:'1', ASM_STAGE_CACHE:'off',
  TMP:root, TEMP:root, TMPDIR:root });
const {previewClient} = await import('../src/cloud/preview-client.js');
const client = previewClient(origin,credential);
const {renderPreview} = await import('../src/cloud/render-preview.js');
const {assertDiskSpace} = await import('../src/ops/prune.js');

const end = Date.now()+2*3600000;
console.log('Waiting for one local preview. Ctrl+C stops the worker. Output:',root);
let misses = 0;
while (Date.now()<end) {
  assertDiskSpace(root);
  let job;
  try { job=await client.poll(); misses=0; }
  catch { if (++misses>=4) throw new Error('Check the trial address, worker credential and service status.'); }
  if (!job) { await sleep(8000); continue; }
  const pulse = setInterval(()=>client.pulse(job.lease).catch(()=>{}),12000);
  let saved = false;
  try {
    const file = await renderPreview(job, work);
    console.log('Local preview saved:',file);
    saved = true;
  } catch (err) {
    console.error('Local render failed:',err.message);
    process.exitCode=1;
  } finally { clearInterval(pulse); }
  await client.complete(job.lease,saved).catch(()=>console.error('Could not confirm the result. Check the local folder before retrying.'));
  break;
}
