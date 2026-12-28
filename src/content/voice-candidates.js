// Local audition of preserved IndicF5 takes. Diagnostics never approve a voice performance.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { insideDir, isNetworkPath } from '../core/safe-paths.js';
import { conflict, invalid } from '../core/errors.js';
import { newId, nowIso, parseJson, sha256, sha256File } from '../core/util.js';
import { assertNotFinished } from './finished-reel.js';
import { addVersion, currentVersion } from './store.js';
import { withDisclosures } from './presenter.js';
import { getEditorDraft,resetEditorDraft } from './edit-drafts.js';
import { fullFollows, queuePicture, voiceKey } from './make-queue.js';
import { startNext } from './make-video.js';
import { segmentUnits } from '../voice/segment-units.js';
import { speechText } from '../media/tts.js';
import { probe } from '../media/ffmpeg.js';
import { mediaUrl } from '../web/http.js';
import { getSettings } from '../core/settings.js';
import {
  pickTake, candidatePauses, candidateFullPauses, pausesLimiter,
  pickNarration, countSyllables, smoothPausesBuffer, wavStats, remapTime,
} from './voice-pick.js';

export const MAX_VOICE_UNITS = 120;
export const MAX_CANDIDATE_BYTES = 12 * 1024 ** 2;
const MAX_TOTAL_BYTES = 300 * 1024 ** 2;
const RATE = 48000;
const GAP_SAME = 0.25;
const GAP_CROSS = 0.45;
const LEAD = 0.12;
const INDICF5_RULES = 'indicf5-tightened-v1';
const VOXCPM2_RULES = 'voxcpm2-tightened-v1';
// Legacy alias: code that imports RULES still gets indicf5 behaviour.
const RULES = INDICF5_RULES;
export const INDICF5_WEIGHTS_SHA256 = 'ba7f3671180fb7784e24bd1dafc96e729a38ce02e7f6d3877cdef32525a1865c';
// openbmb/VoxCPM2 model.safetensors at rev 32279eff (4,580,080,592 bytes). Pinned 31 Oct 2026: Hugging Face's LFS
// sha256 and a local SHA256 of the same downloaded file agree. Candidates with other weights are refused.
export const VOXCPM2_WEIGHTS_SHA256 = 'f7f964cfa9da23653baec6e6f7750719977ad944ed9f95fe52fe3a620506891d';
const HASH = /^[a-f0-9]{64}$/;
const cleanText = value => String(value).normalize('NFC');
export const voiceTextFingerprint = scenes => sha256(scenes.filter(s => s.narration).map(s => speechText(s.narration)).join('\n'));
export const unitTextFingerprint = unit => sha256(`${unit.sceneId}\n${unit.id}\n${cleanText(unit.text)}`);
const safeFile = file => {
  try { return Boolean(file && !isNetworkPath(file) && fs.existsSync(file) && fs.statSync(file).isFile() && insideDir(fs.realpathSync(paths.uploads), fs.realpathSync(file))); }
  catch { return false; }
};

/** Strict PCM WAV sniff and frame parser. A renamed MP3/manifest cannot reach a decoder. */
export function pcmWav(buffer, {maxBytes=MAX_CANDIDATE_BYTES} = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44 || buffer.length > maxBytes || buffer.toString('ascii',0,4) !== 'RIFF' || buffer.toString('ascii',8,12) !== 'WAVE' || buffer.readUInt32LE(4) + 8 !== buffer.length) throw invalid('A voice candidate must be a complete bounded PCM WAV');
  let fmt = null, data = null;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const name = buffer.toString('ascii',offset,offset+4), length = buffer.readUInt32LE(offset+4), start = offset+8;
    if (start+length > buffer.length) throw invalid('A candidate WAV chunk is incomplete');
    if (name === 'fmt ') {
      if (fmt || length < 16) throw invalid('A candidate WAV has an invalid format chunk');
      fmt = {format:buffer.readUInt16LE(start),channels:buffer.readUInt16LE(start+2),rate:buffer.readUInt32LE(start+4),bytes:buffer.readUInt32LE(start+8),align:buffer.readUInt16LE(start+12),bits:buffer.readUInt16LE(start+14)};
    }
    if (name === 'data') { if (data || length % 2) throw invalid('A candidate WAV has invalid PCM frames'); data=buffer.subarray(start,start+length); }
    offset=start+length+(length%2);
  }
  if (!fmt || !data?.length || fmt.format!==1 || fmt.channels!==1 || fmt.rate!==RATE || fmt.bits!==16 || fmt.align!==2 || fmt.bytes!==RATE*2) throw invalid('Voice candidates must be 48 kHz mono PCM16 WAV');
  return {pcm:data,seconds:data.length/(RATE*2)};
}
export function pcmWavHeader(bytes) {
  const h=Buffer.alloc(44); h.write('RIFF');h.writeUInt32LE(bytes+36,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(RATE,24);h.writeUInt32LE(RATE*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(bytes,40);return h;
}

/** Verify the kernel's joined output against the exact preserved defaults before remote cleanup. */
export function verifyCandidateNarration(db,file,timeline,candidateSet) {
  const joined=pcmWav(fs.readFileSync(file),{maxBytes:200*1024**2});
  let samples=Math.round(LEAD*RATE),previous=null;
  const expectedScenes=[],expectedWords={};
  if(!joined.pcm.subarray(0,samples*2).every(byte=>byte===0))throw invalid('Joined narration is missing its lead silence');
  for(const unit of candidateSet.units){
    const candidate=unit.candidates.find(c=>c.seed===unit.defaultSeed);
    const asset=db.get("SELECT * FROM assets WHERE id=? AND kind='voice_candidate'",candidate.id);
    if(!asset||!safeFile(asset.path))throw invalid('The default narration candidate is unavailable');
    const bytes=fs.readFileSync(asset.path);
    if(sha256(bytes)!==candidate.sha256)throw invalid('The preserved default candidate changed before verification');
    const source=pcmWav(bytes);
    if(previous){const gap=Math.round((previous===unit.sceneId?GAP_SAME:GAP_CROSS)*RATE);if(!joined.pcm.subarray(samples*2,(samples+gap)*2).every(byte=>byte===0))throw invalid('The joined narration gap differs from its source clock');samples+=gap;}
    if(!joined.pcm.subarray(samples*2,samples*2+source.pcm.length).equals(source.pcm))throw invalid('Joined narration does not contain each default candidate exactly once in script order');
    const start=samples/RATE,end=start+source.seconds;
    let scene=expectedScenes.find(s=>s.id===unit.sceneId);if(!scene){scene={id:unit.sceneId,start,end};expectedScenes.push(scene);}else scene.end=end;
    expectedWords[unit.sceneId]??=[];expectedWords[unit.sceneId].push(...candidate.words.map(w=>({...w,start:start+w.start,end:start+w.end})));
    samples+=source.pcm.length/2;previous=unit.sceneId;
  }
  if(samples*2!==joined.pcm.length||timeline.scenes?.length!==expectedScenes.length)throw invalid('Joined narration contains missing, repeated or trailing audio');
  expectedScenes.forEach((scene,index)=>{const actual=timeline.scenes[index];if(actual.id!==scene.id||Math.abs(actual.start-scene.start)>0.005||Math.abs(actual.end-scene.end)>0.005)throw invalid('Joined narration scene clock does not match its audio');const words=timeline.words?.[scene.id];if(!Array.isArray(words)||words.length!==expectedWords[scene.id].length||words.some((word,i)=>word.text!==expectedWords[scene.id][i].text||Math.abs(word.start-expectedWords[scene.id][i].start)>0.005||Math.abs(word.end-expectedWords[scene.id][i].end)>0.005))throw invalid('Joined narration word clock does not match its audio');});
  return true;
}

// Filename patterns for candidate takes.
// Old IndicF5: candidate_u01_1.wav (positional, [123]).
// Engine-tagged (4b dual-engine): candidate_u01_vx1.wav (VoxCPM2), candidate_u01_if1.wav (IndicF5).
const OLD_CANDIDATE_FILE = /^candidate_u\d{2,3}_[123]\.wav$/;
const TAGGED_CANDIDATE_FILE = /^candidate_u\d{2,3}_[a-z]{2}[123]\.wav$/;

export function validateCandidateManifest(value,run) {
  const units=run.units ?? parseJson(run.units_json,[]);
  // Detect engine: default 'indicf5' for manifests without an engine field (backward compat for stored sets).
  const manifestEngine = value?.engine ?? 'indicf5';
  // (1a) Only known engines are accepted; unknown engine ids are refused immediately.
  if (manifestEngine !== 'indicf5' && manifestEngine !== 'voxcpm2') throw invalid(`Voice manifest has unknown engine '${manifestEngine}'; expected indicf5 or voxcpm2`);
  // (1d) Manifest engine must match the run engine.  Legacy stored sets without a run.engine field
  //      default to 'indicf5', so old data does not break.
  const runEngine = run.engine ?? 'indicf5';
  if (manifestEngine !== runEngine) throw invalid(`Voice manifest engine '${manifestEngine}' does not match run engine '${runEngine}'`);
  const expectedRules = manifestEngine === 'voxcpm2' ? VOXCPM2_RULES : INDICF5_RULES;
  if (!value || value.schemaVersion!==1 || value.runId!==run.id || value.rules!==expectedRules || !Array.isArray(value.units) || !units.length || units.length>MAX_VOICE_UNITS || value.units.length!==units.length) throw invalid('The voice candidate manifest does not match this run');
  // VoxCPM2 runs must report the pinned model weights; any other file (changed upstream, wrong revision) is refused.
  if (manifestEngine === 'voxcpm2' && value.weightsSha256 !== VOXCPM2_WEIGHTS_SHA256) {
    throw invalid('These VoxCPM2 voice takes were made with an unexpected model file, so they were not used. Run the voice again.');
  }
  const filenames=new Set(); let total=0;
  value.units.forEach((unit,index)=>{
    const expected=units[index];
    if (!expected || unit.id!==expected.id || unit.sceneId!==expected.sceneId || unit.text!==expected.text || unit.textFingerprint!==unitTextFingerprint(expected) || !Array.isArray(unit.candidates) || unit.candidates.length<1 || unit.candidates.length>3) throw invalid('Voice candidate units must match the exact script in order');
    const seeds=new Set();
    unit.candidates.forEach((candidate,i)=>{
      // Accept old positional filenames (candidate_uXX_N.wav) or engine-tagged (candidate_uXX_pfN.wav).
      // The file must belong to the correct unit.
      const isOldFmt = candidate.file===`candidate_${expected.id}_${i+1}.wav` && OLD_CANDIDATE_FILE.test(candidate.file);
      const isTaggedFmt = TAGGED_CANDIDATE_FILE.test(candidate.file) && candidate.file.startsWith(`candidate_${expected.id}_`);
      if (!isOldFmt && !isTaggedFmt) throw invalid('A voice candidate has unsafe filenames, format, size or provenance');
      if (filenames.has(candidate.file) || !Number.isSafeInteger(candidate.seed) || candidate.seed<0 || candidate.seed>2147483647 || seeds.has(candidate.seed) || !HASH.test(candidate.sha256 ?? '') || !Number.isSafeInteger(candidate.bytes) || candidate.bytes<46 || candidate.bytes>MAX_CANDIDATE_BYTES || !Number.isFinite(candidate.seconds) || candidate.seconds<=0 || candidate.seconds>120 || !Array.isArray(candidate.words) || candidate.words.length>300 || !(candidate.heard===undefined||(typeof candidate.heard==='string'&&candidate.heard.length<=2000))) throw invalid('A voice candidate has unsafe filenames, format, size or provenance');
      // (1b) Each candidate's declared engine (if present) must match the manifest engine.
      //      A candidate claiming to be a different engine than the manifest is refused.
      if (candidate.engine !== undefined && candidate.engine !== manifestEngine) throw invalid(`A voice candidate declares engine '${candidate.engine}' but the manifest engine is '${manifestEngine}'`);
      // Per-engine model and weights hash checks.
      // candidateEngine always equals manifestEngine here (ensured by the check above).
      if (manifestEngine === 'voxcpm2') {
        // (1c) VoxCPM2 candidate weightsSha256 must be the pinned constant, not just any 64-hex string.
        if (candidate.model!=='openbmb/VoxCPM2' || candidate.weightsSha256!==VOXCPM2_WEIGHTS_SHA256) throw invalid('A voice candidate has unsafe filenames, format, size or provenance');
      } else {
        if (candidate.model!=='AI4Bharat/IndicF5' || candidate.weightsSha256!==INDICF5_WEIGHTS_SHA256) throw invalid('A voice candidate has unsafe filenames, format, size or provenance');
      }
      let previous=0;
      const expectedWords=expected.tokens?.map(t=>t.rom) ?? expected.text.split(/\s+/);
      if(candidate.words.length!==expectedWords.length)throw invalid('A candidate is missing narration words');
      candidate.words.forEach((word,j)=>{if(word.text!==expectedWords[j] || !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start<previous-0.001 || word.end<word.start || word.end>candidate.seconds+0.005)throw invalid('Candidate words do not match its measured audio clock');previous=word.end;});
      filenames.add(candidate.file);seeds.add(candidate.seed);total+=candidate.bytes;
    });
    if(!unit.candidates.some(c=>c.seed===unit.defaultSeed))throw invalid('Each narration unit needs one default candidate');
    // 29 Oct 2026 Bug #1: optional manualSeed marks a kernel-level override for
    // this unit.  When present it must be a valid seed that exists in candidates.
    if(unit.manualSeed!=null){
      if(!Number.isSafeInteger(unit.manualSeed)||unit.manualSeed<0||unit.manualSeed>2147483647)throw invalid('manualSeed must be a valid seed integer');
      if(!unit.candidates.some(c=>c.seed===unit.manualSeed))throw invalid('manualSeed must be one of the candidate seeds');
    }
  });
  if(total>MAX_TOTAL_BYTES)throw invalid('The narration candidate set exceeds the import size limit');
  return value;
}

/** Called only for output-list entries of this run, before its private cloud files are deleted. */
export async function importVoiceCandidates({db,run,files,kaggle,dir,inspect=probe,pausesDetect=candidatePauses,fullPausesDetect=null,statsDetect=null}) {
  // When fullPausesDetect is not provided: if a custom pausesDetect was supplied (a test
  // mock that only returns {count,longest}), wrap it to fit the extended format.  If the
  // default candidatePauses is in use, fall back to the real candidateFullPauses.
  const effectiveFullPauses = fullPausesDetect ??
    (pausesDetect === candidatePauses
      ? candidateFullPauses
      : async (file) => { const r=await pausesDetect(file); return {count:r.count,longest:r.longest??0,totalPauseS:0,pauses:[]}; });
  // statsDetect: (file, text) => {sylPerS, count, longest, innerPauses}
  // Default: read PCM from file and call wavStats (exact flow_check.py port).
  // Overrides fullPausesDetect when provided (test mock for smartPick unit tests).
  const effectiveStatsDetect = statsDetect ??
    (async (file, text) => { const buf=fs.readFileSync(file); const {pcm}=pcmWav(buf); return wavStats(pcm,RATE,text); });
  const manifests=files.filter(f=>f.name==='voice_candidates.json');
  // (1e) VoxCPM2 runs must supply a voice_candidates.json manifest.
  //      Without it we cannot verify which model weights produced the audio.
  //      Returning null (accepting unchecked audio) is a security failure for VoxCPM2.
  if(!manifests.length){
    if((run.engine??'indicf5')==='voxcpm2')throw invalid('VoxCPM2 run did not produce a voice_candidates.json manifest — refusing unchecked audio import');
    return null; // Older indicf5 completed runs cannot acquire candidates retroactively.
  }
  if(manifests.length!==1)throw invalid('Duplicate voice candidate manifest');
  const manifestPath=path.join(dir,'voice_candidates.json');
  await kaggle.download(manifests[0].url,manifestPath,2*1024**2);
  if(fs.statSync(manifestPath).size>2*1024**2)throw invalid('The candidate manifest is too large');
  const manifest=validateCandidateManifest(parseJson(fs.readFileSync(manifestPath,'utf8'),null),run);
  // (1f) Build per-candidate provenance fields from constants, not from the manifest.
  //      The manifest was validated above; by rebuilding from constants we ensure that
  //      even if a future change loosens validation, stored candidates never carry
  //      attacker-controlled model/engine/hash strings.
  const constEngine=run.engine??'indicf5';
  const constModel=constEngine==='voxcpm2'?'openbmb/VoxCPM2':'AI4Bharat/IndicF5';
  const constWeightsSha256=constEngine==='voxcpm2'?VOXCPM2_WEIGHTS_SHA256:INDICF5_WEIGHTS_SHA256;
  const stored=[],created=[];
  try {
    for(const unit of manifest.units){
      const candidates=[];
      for(const candidate of unit.candidates){
        const listed=files.filter(f=>f.name===candidate.file);
        if(listed.length!==1)throw invalid(`The run did not preserve ${candidate.file}`);
        const existing=db.all("SELECT * FROM assets WHERE kind='voice_candidate' AND content_id=?",run.content_id).find(a=>{const meta=parseJson(a.meta_json,{});return meta.runId===run.id&&meta.unitId===unit.id&&meta.seed===candidate.seed&&a.sha256===candidate.sha256;});
        if(existing && safeFile(existing.path) && await sha256File(existing.path)===candidate.sha256){candidates.push({...candidate,engine:constEngine,model:constModel,weightsSha256:constWeightsSha256,assetId:existing.id});continue;}
        const assetId=newId('ast'),dest=path.join(paths.uploads,`${assetId}.wav`);
        fs.mkdirSync(paths.uploads,{recursive:true});created.push(dest);
        await kaggle.download(listed[0].url,dest,MAX_CANDIDATE_BYTES);
        const stat=fs.statSync(dest);
        if(stat.size!==candidate.bytes || await sha256File(dest)!==candidate.sha256)throw invalid('A candidate download failed its exact size/hash check');
        const wav=pcmWav(fs.readFileSync(dest));
        if(Math.abs(wav.seconds-candidate.seconds)>1/RATE+0.001)throw invalid('Candidate duration does not match its manifest');
        const checked=await inspect(dest);
        if(!checked.streams?.some(s=>s.codec_type==='audio'&&s.codec_name==='pcm_s16le'&&Number(s.sample_rate)===RATE&&s.channels===1) || checked.streams.some(s=>s.codec_type==='video') || Math.abs(Number(checked.format?.duration)-wav.seconds)>0.01)throw invalid('The candidate media probe failed');
        candidates.push({...candidate,engine:constEngine,model:constModel,weightsSha256:constWeightsSha256,assetId});
      }
      stored.push({...unit,candidates});
    }
    // 29 Oct 2026: when smartPick is ON, re-pick the defaultSeed using heard words +
    // fluency (inner pauses from silencedetect) instead of the kernel's ASR score alone.
    // OFF (default) = stored data is byte-identical to what the kernel set.
    //
    // 31 Oct 2026: upgraded from per-unit pickTake to global pickNarration (Viterbi).
    // Viterbi picks takes for the whole narration at once so speaking rate flows across
    // units instead of jumping (pick_build_v3.py port).  Manual seeds (manualSeed ≠ null)
    // are passed to pickNarration which preserves them while still using their rate in
    // the transition cost for adjacent units.
    // Bug #6 fix: wrap fullPausesDetect in pausesLimiter (max 3 concurrent ffmpeg calls).
    if(getSettings(db).production.voice.smartPick){
      // Collect speech stats + sylPerS for every candidate across all units.
      // Uses wavStats (voiced-frame algorithm, exact flow_check.py port) via effectiveStatsDetect.
      // This replaces the old ffmpeg silencedetect path and matches the Python reference exactly.
      const unitsCandidates=await Promise.all(stored.map(unit=>
        Promise.all(unit.candidates.map(c=>pausesLimiter(async()=>{
          const file=path.join(paths.uploads,`${c.assetId}.wav`);
          const stats=await effectiveStatsDetect(file,unit.text);
          return{seed:c.seed,asrScore:c.asrScore??0,heard:c.heard??'',
                 pauses:stats.count,longest:stats.longest??0,sylPerS:stats.sylPerS};
        })))
      ));
      // Pass manual seeds so pickNarration keeps them and uses their rate in Viterbi.
      const manualSeeds={};
      for(const unit of stored)if(unit.manualSeed!=null)manualSeeds[unit.id]=unit.manualSeed;
      const narUnits=stored.map(u=>({id:u.id,text:u.text,sceneId:u.sceneId??null}));
      const picks=pickNarration(narUnits,unitsCandidates,{manualSeeds});
      for(let i=0;i<stored.length;i++){
        const{seed}=picks[i];
        if(seed!=null)stored[i].defaultSeed=seed;
      }
    }
    const source=stored.map(unit=>({...unit,candidates:unit.candidates.map(candidate=>({...candidate,id:candidate.assetId}))}));
    db.tx(()=>{
      for(const unit of source)for(const candidate of unit.candidates){
        if(db.get('SELECT id FROM assets WHERE id=?',candidate.id))continue;
        const meta={runId:run.id,unitId:unit.id,sceneId:unit.sceneId,text:unit.text,textFingerprint:unit.textFingerprint,seed:candidate.seed,model:candidate.model,weightsSha256:candidate.weightsSha256,words:candidate.words,seconds:candidate.seconds,asrScore:candidate.asrScore??null,heard:typeof candidate.heard==='string'?candidate.heard.slice(0,2000):null,timing:'proportional-after-silence-tightening',needsReview:true};
        db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_candidate',?,?,?,'generated','owned',1,0,1,?,?,?,'[\"youtube\",\"instagram\",\"facebook\"]')",candidate.id,path.join(paths.uploads,`${candidate.id}.wav`),candidate.file,candidate.sha256,run.content_id,nowIso(),JSON.stringify(meta));
      }
    });
    // Phase 5 (31 Oct 2026): preserve the manifest's engine, rules, and top-level weights hash.
    // Earlier code hard-coded RULES (= indicf5-tightened-v1), so re-validation of stored VoxCPM2
    // candidateSets failed: the model check compared 'openbmb/VoxCPM2' against the IndicF5 rule.
    // The manifest was validated above; what is stored still comes from this file's constants, never from the
    // manifest, so a stored candidateSet can only ever name a known engine with its own rules and pinned weights.
    const storedEngine=manifest.engine==='voxcpm2'?'voxcpm2':'indicf5';
    return {
      schemaVersion:1,runId:run.id,engine:storedEngine,
      rules:storedEngine==='voxcpm2'?VOXCPM2_RULES:INDICF5_RULES,
      ...(storedEngine==='voxcpm2'?{model:'openbmb/VoxCPM2',weightsSha256:VOXCPM2_WEIGHTS_SHA256}:{}),
      units:source,
    };
  }catch(error){for(const file of created)if(fs.existsSync(file))fs.rmSync(file,{force:true});throw error;}
}

function candidateSource(db,contentId,version) {
  const fingerprint=voiceTextFingerprint(version.package.scenes);
  const assets=db.all("SELECT * FROM assets WHERE kind='voice_narration' AND content_id=? ORDER BY created_at DESC,rowid DESC",contentId);
  const matching=a=>{const meta=parseJson(a.meta_json,{});return meta.narrationFingerprint===fingerprint&&meta.voiceCandidates?.units?.length;};
  const bound=version.package.voice?.narrationAssetId;
  const source=bound?assets.find(a=>a.id===bound&&matching(a)):assets.find(matching);
  if(!source)return {fingerprint,source:null};
  const meta=parseJson(source.meta_json,{}),candidateSet=meta.voiceCandidates;
  const expected=segmentUnits(version.package.scenes);
  if(expected.length!==candidateSet.units.length || expected.some((u,i)=>unitTextFingerprint(u)!==candidateSet.units[i].textFingerprint))return {fingerprint,source:null};
  // Pass the stored engine so the run-engine match check (1d) is satisfied when re-validating
  // a stored candidateSet (the stored engine IS the run engine by construction).
  validateCandidateManifest(candidateSet,{id:candidateSet.runId,engine:candidateSet.engine??'indicf5',units:expected});
  return {fingerprint,source,meta,candidateSet};
}
export function listVoiceCandidates(db,contentId) {
  const version=currentVersion(db,contentId);
  if(!version)throw invalid('Create the script first');
  if(version.package.presenter?.mode && version.package.presenter.mode!=='none')return {versionId:version.id,available:false,units:[],runId:null,fingerprint:voiceTextFingerprint(version.package.scenes),reason:'This video uses its presenter recording. Preserved narration choices are available on the faceless voice route.'};
  const {fingerprint,source,meta,candidateSet}=candidateSource(db,contentId,version);
  if(!source){
    // Issue 3 fix (30 Oct 2026): if the version still has pickedSeeds but no matching candidateSet,
    // the script was edited after the picks were made.  Surface a Hinglish warning so the editor can
    // see the problem in the Sounds step and re-run voice generation.
    const stalePicks=(version.package.voice?.pickedSeeds?.length??0)>0;
    return {versionId:version.id,fingerprint,runId:null,available:false,units:[],
      reason:'No preserved candidates match this exact narration. Older runs contain only the joined voice.',
      ...(stalePicks?{stalePicks:true,staleWarning:'Voice takes are outdated — script changed, record new takes'}:{})};
  }
  const selected=new Map((meta.voiceSelections??[]).map(s=>[s.unitId,s.candidateId]));
  // Phase 5 (31 Oct 2026): expose the engine that produced this candidate set so the UI can
  // show a chip per take.  Prefer voice_runs.engine (the authoritative source, migration 30);
  // fall back to 'indicf5' for old runs that pre-date the column or were pruned.
  const voiceRunRow=db.get('SELECT engine FROM voice_runs WHERE id=?',candidateSet.runId);
  const runEngine=voiceRunRow?.engine??'indicf5';
  return {versionId:version.id,fingerprint,runId:candidateSet.runId,runEngine,available:true,units:candidateSet.units.map(unit=>{
    // Slice 5: smart pick hint — best seed by ASR score + key-term coverage (no pause data stored).
    // Omitted when asrScore unavailable; shown in the UI only when it differs from the user's pick.
    let smartPickSeed=null;
    try{const hints=unit.candidates.map(c=>({seed:c.seed,asrScore:c.asrScore??0,heard:c.heard??'',pauses:0,longest:0}));const{seed}=pickTake({id:unit.id,text:unit.text},hints);smartPickSeed=seed;}catch{/* omit */}
    return {id:unit.id,sceneId:unit.sceneId,text:unit.text,smartPickSeed,selectedCandidateId:selected.get(unit.id)??unit.candidates.find(c=>c.seed===unit.defaultSeed)?.id,candidates:unit.candidates.map(c=>{const asset=db.get('SELECT * FROM assets WHERE id=? AND content_id=? AND kind=?',c.id,contentId,'voice_candidate');return {id:c.id,url:asset&&safeFile(asset.path)?mediaUrl(paths.data,asset.path):null,seconds:c.seconds,seed:c.seed,model:c.model,sourceSha256:c.sha256,diagnostics:{asrScore:Number.isFinite(c.asrScore)?c.asrScore:null,heard:typeof c.heard==='string'?c.heard.slice(0,2000):null},needsReview:true};})};
  })};
}

/**
 * Slice 5 (29 Oct 2026): Translate the current version's pickedSeeds into
 * [{unitId, candidateId, seed}] selections ready for selectVoiceCandidates.
 * Returns null when no matching candidate set exists for the current script.
 * Unpicked units fall back to defaultSeed; a missing defaultSeed candidate falls
 * back to the first available candidate for that unit.
 */
export function readCandidates(db, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) return null;
  const { source, candidateSet } = candidateSource(db, contentId, version);
  if (!source || !candidateSet) return null;
  const pickedSeeds = version.package.voice?.pickedSeeds ?? [];
  // Issue 2 fix (30 Oct 2026): if the version has no picks the join is already resolved (or was never
  // needed). Returning null lets the handler's !selections guard skip silently, preventing V3 on retry.
  if (!pickedSeeds.length) return null;
  return candidateSet.units.map(unit => {
    const pick = pickedSeeds.find(p => p.unitId === unit.id);
    const seed = pick != null ? pick.seed : unit.defaultSeed;
    const candidate =
      unit.candidates.find(c => c.seed === seed) ??
      unit.candidates.find(c => c.seed === unit.defaultSeed) ??
      unit.candidates[0];
    // Return only unitId + candidateId — selectVoiceCandidates rejects extra keys.
    return { unitId: unit.id, candidateId: candidate.id };
  });
}

/**
 * PCM joins reuse the kernel's already tightened/normalised candidates. No synthesis occurs. `byJob`: the job of his picks asks (handlers.js),
 * so what that job carries follows: the finished video, or the quick copy.
 */
export async function selectVoiceCandidates({db,contentId,versionId,selections,smoothPausesDetect=null,byJob=false}) {
  // smoothPausesDetect: (rawPcm, text) => {innerPauses: [{s, d}]}
  // Default: wavStats on the raw PCM (pure JS, no ffmpeg, exact flow_check.py port).
  const effectiveSmoothDetect=smoothPausesDetect??((rawPcm,text)=>wavStats(rawPcm,RATE,text));
  const version=currentVersion(db,contentId);
  if(!version || version.id!==versionId)throw conflict('The script changed; reopen its voice candidates');
  assertNotFinished(db,contentId);
  if(version.package.presenter?.mode && version.package.presenter.mode!=='none')throw conflict('The presenter recording supplies this video\'s voice', 'Use the faceless narration route before selecting synthesized narration.');
  const draft=getEditorDraft(db,contentId);
  if(draft.dirty||draft.stale)throw conflict('Apply or reset your saved editor draft before choosing narration');
  if(!Array.isArray(selections)||!selections.length||selections.length>MAX_VOICE_UNITS||selections.some(s=>!s||typeof s.unitId!=='string'||typeof s.candidateId!=='string'||Object.keys(s).some(k=>!['unitId','candidateId'].includes(k)))||new Set(selections.map(s=>s.unitId)).size!==selections.length)throw invalid('Choose each narration unit once');
  const item=db.get('SELECT * FROM content_items WHERE id=?',contentId);
  if(['uploading','published','cancelled'].includes(item.state))throw conflict('This publication cannot be replaced by a narration edit');
  const {source,meta,candidateSet,fingerprint}=candidateSource(db,contentId,version);
  if(!source)throw invalid('No complete candidate set matches this exact script');
  const choices=new Map((meta.voiceSelections??[]).map(s=>[s.unitId,s.candidateId]));
  for(const selected of selections){const unit=candidateSet.units.find(u=>u.id===selected.unitId);if(!unit?.candidates.some(c=>c.id===selected.candidateId))throw invalid('Choose a candidate belonging to this exact unit');choices.set(selected.unitId,selected.candidateId);}
  const picked=[];let total=LEAD;
  for(const unit of candidateSet.units){
    const candidate=unit.candidates.find(c=>c.id===choices.get(unit.id))??unit.candidates.find(c=>c.seed===unit.defaultSeed);
    if(!candidate)throw invalid('Every narration unit needs one candidate');
    const asset=db.get("SELECT * FROM assets WHERE id=? AND content_id=? AND kind='voice_candidate'",candidate.id,contentId);
    if(!asset||!safeFile(asset.path)||asset.sha256!==candidate.sha256||await sha256File(asset.path)!==candidate.sha256)throw invalid('A selected candidate is missing or changed; re-import its verified output');
    const wav=pcmWav(fs.readFileSync(asset.path));
    const gap=picked.length?(picked.at(-1).unit.sceneId===unit.sceneId?GAP_SAME:GAP_CROSS):0;
    total+=gap+wav.seconds;if(total>600)throw invalid('The selected narration exceeds ten minutes');
    picked.push({unit,candidate,asset,seconds:wav.seconds,gap});
  }
  // 31 Oct 2026: silence smoothing — shorten mid-phrase stops and long natural pauses.
  // OFF (default): the existing path is byte-identical and render fingerprints unchanged.
  // ON: pre-process each candidate's PCM so the output WAV is shorter; word timestamps
  // are remapped through the cut map so captions stay in sync (issue 2 fix, 31 Oct 2026).
  const doSmooth=getSettings(db).production.voice.smoothPauses;
  // Fix 3 (Security L1): verify the candidate file hash BEFORE smoothing so the PCM we smooth
  // is the same buffer that passed the sha256 check. No mutation of picked entries (Fix 4).
  // Fix 4 (immutability): build pickedFinal as new objects instead of mutating p.
  let pickedFinal=picked;
  if(doSmooth){
    pickedFinal=[];
    for(const p of picked){
      const rawBuf=fs.readFileSync(p.asset.path);
      if(sha256(rawBuf)!==p.candidate.sha256)throw conflict('A candidate changed before smoothing; re-import verified output');
      const rawPcm=pcmWav(rawBuf).pcm;
      const pauseData=await effectiveSmoothDetect(rawPcm,p.unit.text);
      const commaCount=(p.unit.text.match(/[,?।!]/g)??[]).length;
      const {pcm:smoothedPcm,cuts}=smoothPausesBuffer(rawPcm,RATE,commaCount,pauseData.innerPauses??[]);
      pickedFinal.push({...p,smoothedPcm,cuts});
    }
  }
  const assetId=newId('ast'),dest=path.join(paths.uploads,`${assetId}.wav`);
  const bytes=Math.round(LEAD*RATE)*2+pickedFinal.reduce((n,p)=>{
    const size=p.smoothedPcm?p.smoothedPcm.length:Math.round(p.seconds*RATE)*2;
    return n+Math.round(p.gap*RATE)*2+size;
  },0);
  const timeline=[],words={},accepted=[];let cursor=LEAD;
  let fd;
  try {
    fd=fs.openSync(dest,'wx');fs.writeSync(fd,pcmWavHeader(bytes));fs.writeSync(fd,Buffer.alloc(Math.round(LEAD*RATE)*2));
    for(const p of pickedFinal){
      const buffer=fs.readFileSync(p.asset.path);
      if(sha256(buffer)!==p.candidate.sha256)throw conflict('A candidate changed during assembly');
      const wav=pcmWav(buffer);if(p.gap)fs.writeSync(fd,Buffer.alloc(Math.round(p.gap*RATE)*2));cursor+=p.gap;
      const pcmToWrite=p.smoothedPcm??wav.pcm;
      const unitSeconds=pcmToWrite.length/(RATE*2);
      fs.writeSync(fd,pcmToWrite);
      let scene=timeline.find(s=>s.id===p.unit.sceneId);if(!scene){scene={id:p.unit.sceneId,start:cursor,end:cursor+unitSeconds};timeline.push(scene);}else scene.end=cursor+unitSeconds;
      // Fix 2: clamp word end >= start after remapping to prevent negative-duration words.
      words[p.unit.sceneId]??=[];words[p.unit.sceneId].push(...p.candidate.words.map(w=>{
        const ws=Number((cursor+(p.cuts?remapTime(w.start,p.cuts):w.start)).toFixed(3));
        const we=Number((cursor+(p.cuts?remapTime(w.end,p.cuts):w.end)).toFixed(3));
        return{...w,start:ws,end:Math.max(ws,we)};
      }));
      accepted.push({unitId:p.unit.id,candidateId:p.candidate.id,sourceSha256:p.candidate.sha256});cursor+=unitSeconds;
    }
    fs.closeSync(fd);fd=null;
    const digest=await sha256File(dest);
    return db.tx(()=>{
      if(currentVersion(db,contentId)?.id!==versionId)throw conflict('The script changed while narration was assembled');
      const liveDraft=getEditorDraft(db,contentId);
      if(liveDraft.dirty||liveDraft.stale||liveDraft.rev!==draft.rev)throw conflict('The editor draft changed while narration was assembled','Apply or reset the draft before choosing narration.');
      const active=db.all("SELECT type,payload_json FROM jobs WHERE status IN ('queued','running','paused')");
      if(active.some(j=>['content.render','content.preview','takes.join','content.storyboard','content.regenerate'].includes(j.type)&&parseJson(j.payload_json,{}).contentId===contentId))throw conflict('Wait for the current edit/render before choosing narration');
      if(db.get("SELECT id FROM voice_runs WHERE content_id=? AND status IN ('queued','transliterating','uploading','running','downloading')",contentId))throw conflict('Wait for the active voice run before choosing preserved narration');
      // Slice 5: strip editor pick markers — they are resolved into narrationAssetId here.
      const {pickedSeeds:_picks,...voiceRest}=version.package.voice??{};
      // The stored set names its engine (only ever 'voxcpm2' or 'indicf5', from this file's constants); older sets have none.
      const engine=candidateSet.engine==='voxcpm2'?'voxcpm2':'indicf5';
      const nextPackage=withDisclosures({...version.package,voice:{...voiceRest,engine,narrationAssetId:assetId}},{syntheticVoice:true});
      const next=addVersion(db,contentId,nextPackage,{createdBy:'owner',note:'Selected preserved narration candidates',actor:'owner'});
      if(next.package.voice.narrationAssetId!==assetId)throw conflict('The narration selection binding is not supported by this app version');
      resetEditorDraft(db,contentId,draft.rev);
      // Issue 2 fix (30 Oct 2026): stamp manualSeed INSIDE the tx so it is atomic with the INSERT.
      // If the handler crashes after commit but before the old out-of-tx write-back, the picks are
      // already in the asset and a retry (idempotency gate: no pickedSeeds on V2) is a safe no-op.
      const resolvedPicks=version.package.voice?.pickedSeeds??[];
      const candidateSetForAsset=resolvedPicks.length?{...candidateSet,units:candidateSet.units.map(u=>{
        const pick=resolvedPicks.find(p=>p.unitId===u.id);
        if(!pick)return u;
        const cand=u.candidates.find(c=>c.seed===pick.seed);
        if(!cand||cand.seed===u.defaultSeed)return u;
        return{...u,manualSeed:pick.seed};
      })}:candidateSet;
      db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,'selected-narration.wav',?,'generated','owned',1,0,1,?,?,?,'[\"youtube\",\"instagram\",\"facebook\"]')",assetId,dest,digest,contentId,nowIso(),JSON.stringify({versionId:next.id,narrationFingerprint:fingerprint,scenes:timeline,words,runId:candidateSetForAsset.runId,voiceCandidates:candidateSetForAsset,voiceSelections:accepted,needsReview:true}));
      const full=byJob&&fullFollows(db,voiceKey(versionId));
      const job=full?startNext(db,getSettings(db),next,{full}).job:queuePicture(db,contentId,next.id,false,`voice-candidates-preview:${next.id}`);
      db.audit('owner','voice.candidates.select',contentId,{versionId:next.id,assetId,selections:accepted});
      return {versionId:next.id,assetId,jobId:job?.id??null,needsReview:true};
    });
  }catch(error){if(fd!==null&&fd!==undefined)fs.closeSync(fd);fs.rmSync(dest,{force:true});throw error;}
}
