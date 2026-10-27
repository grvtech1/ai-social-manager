// Full npm suite, with a durable local log and bounded evidence for the integration gate.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=path.join(root,'.unlazy','editor155');
fs.mkdirSync(dir,{recursive:true});
const log=path.join(dir,'full-suite.log');
const fd=fs.openSync(log,'w');
const child=spawn('npm test',{cwd:root,shell:true,windowsHide:true,stdio:['ignore',fd,fd]});
const result=await new Promise(resolve=>{
  child.once('error',error=>resolve({code:1,error:error.message}));
  child.once('exit',(code,signal)=>resolve({code:code??1,signal}));
});
fs.closeSync(fd);
const output=fs.readFileSync(log,'utf8');
const summary=output.split(/\r?\n/).filter(line=>/^(?:#|ℹ) (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)|^not ok|^✖|^×/.test(line));
console.log(summary.slice(-50).join('\n'));
console.log(`Full-suite log: ${log}`);
if(result.code!==0||!/(?:#|ℹ) fail 0\b/.test(output)){
  if(result.error)console.error(result.error);
  console.error(`Full suite failed (exit ${result.code}${result.signal?`, signal ${result.signal}`:''}).`);
  process.exitCode=1;
}else console.log('EDITOR_FULL_SUITE_PASSED');
