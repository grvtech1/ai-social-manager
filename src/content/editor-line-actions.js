// Local, revision-bound comparisons and selected sentence cut suggestions.
// Existing line.take and words.cut commands remain the only writes to the project.
import { commandEditorDraft, commandsEditorDraft } from './edit-drafts.js';
import { openDraft } from './editor-ai-pass.js';
import { findTellings } from '../edit/align.js';
import { tokensOf } from '../edit/tokens.js';
import { findCuts, MAX_CUT_SHARE } from '../edit/fillers.js';
import { insideLine, keptLinesOf, wordCutsOf, isCutIn, applyWordCut } from './edit-words.js';
import { savedTranscript } from '../media/transcript.js';
import { canonicalJson, sha256, parseJson } from '../core/util.js';
import { conflict } from '../core/errors.js';
import { hasUnanchoredCues } from './caption-follow.js';

const hash = value => sha256(canonicalJson(value));
const MAX_COMPARE_TOKENS = 12000;
const stale = () => conflict('This suggestion changed. Open the sentence again.');
const intersects = (a,b) => a.start < b.end && b.start < a.end;
const wordSpan = (words, first, last) => ({start:words[first].start,end:words[last].end});
const context = (db,id,rev,lineId) => {
  // Opening an absent draft would create it. These actions require an already-open draft.
  if (!db.get('SELECT content_id FROM edit_drafts WHERE content_id = ?',id)) throw conflict('Open the edit first.');
  const state = openDraft(db,id,rev);
  const {draft} = state;
  const pkg = draft.project.package;
  const line = pkg.takePlan?.lines?.find(l => l.id === lineId && l.status === 'kept');
  if (draft.stale || pkg.takePlan?.engine !== 'lines' || !line) throw stale();
  return {...state,pkg,line};
};

// takeId: read that one take only, so a long recording of other takes never blocks it.
function sources(db,id,takeId) {
  const rows = takeId
    ? db.all("SELECT id, sha256, meta_json FROM assets WHERE content_id = ? AND kind = 'take_video' AND id = ?",id,takeId)
    : db.all("SELECT id, sha256, meta_json FROM assets WHERE content_id = ? AND kind = 'take_video' ORDER BY created_at,id LIMIT 30",id);
  return rows.flatMap(row => {
      const tr = savedTranscript(row);
      if (!tr || !tr.provenance.heard) return [];
      const meta = parseJson(row.meta_json,{});
      const shift = tr.clock === 'file' ? 0 : meta.takeLook?.offset;
      const seconds = meta.takeLook?.seconds;
      return [{id:row.id, words:tr.words, shift, seconds, exclude:meta.exclude ?? [], revision:hash([row.sha256,tr,shift,seconds,meta.exclude])}];
    });
}

function excluded(pkg,take,span) {
  const ranges = pkg.takePlan.takeExcludes?.find(x=>x.takeId===take.id)?.ranges ?? [];
  return ranges.some(r=>intersects(span,{start:r.from,end:r.to})) ||
    take.exclude.some(r=>intersects(span,{start:r.from-take.shift,end:r.to-take.shift}));
}
function attached(pkg,line) {
  return [
    ...(pkg.takePlan.wordCuts ?? []).filter(x=>x.takeId===line.takeId).flatMap(x=>x.ranges),
    ...(pkg.takePlan.speedRanges ?? []).filter(x=>x.takeId===line.takeId),
    ...(pkg.editSettings?.inserts ?? []).filter(x=>x.takeId===line.takeId),
  ].some(r=>intersects(line,{start:r.from,end:r.to}));
}
function candidateList(db,id,rev,pkg,line) {
  const expected = tokensOf(line.text);
  if (!expected.length || expected.length>200) return {candidates:[],tooLong:0};
  const candidates = [];
  let tooLong = 0;
  for (const take of sources(db,id)) {
    if (!Number.isFinite(take.shift) || !Number.isFinite(take.seconds) || take.seconds<=0) continue;
    const tokens = take.words.flatMap((w,i)=>tokensOf(w.text).map(t=>({t,s:w.start,e:w.end,i})));
    if (tokens.length > MAX_COMPARE_TOKENS) { tooLong += 1; continue; }
    for (const t of findTellings(expected,tokens,{minCoverage:1})) {
      if (t.coverage!==1 || t.pairs.length!==expected.length) continue;
      const firstWord=tokens[t.i0].i, lastWord=tokens[t.i1].i;
      const span=wordSpan(take.words,firstWord,lastWord);
      if (span.end<=span.start || span.start+take.shift<0 || span.end+take.shift>take.seconds || excluded(pkg,take,span)) continue;
      if (keptLinesOf(pkg.takePlan,take.id).some(l=>l.id!==line.id && intersects(span,l))) continue;
      const current=take.id===line.takeId && Math.abs(span.start-line.start)<.001 && Math.abs(span.end-line.end)<.001;
      if (!current && (attached(pkg,line) || attached(pkg,{...span,takeId:take.id}) || hasUnanchoredCues(pkg))) continue;
      const occurrence=hash([line.id,line.text,take.id,take.revision,firstWord,lastWord]);
      candidates.push({id:hash([id,rev,occurrence]),occurrence,takeId:take.id,firstWord,lastWord,current,
        text:take.words.slice(firstWord,lastWord+1).map(w=>w.text).join(' '),
        wordStart:span.start+take.shift,wordEnd:span.end+take.shift,
        start:Math.max(0,span.start+take.shift-.25),end:Math.min(take.seconds,span.end+take.shift+.25),gain:1,rate:1});
    }
  }
  // Keep the current full telling in the pair when available.
  const pair=candidates.sort((a,b)=>Number(b.current)-Number(a.current)).slice(0,2);
  // The same lead-in and tail for both tellings, even if one is near a file edge.
  const lead=Math.min(.25,...pair.map(c=>c.wordStart-c.start));
  const tail=Math.min(.25,...pair.map(c=>c.end-c.wordEnd));
  return {candidates:pair.map(({wordStart,wordEnd,...c})=>({...c,start:wordStart-lead,end:wordEnd+tail})),tooLong};
}

export function compareLineTakes(db,id,rev,lineId) {
  const {pkg,line}=context(db,id,rev,lineId);
  return candidateList(db,id,rev,pkg,line);
}

export function lockLineTake(db,id,rev,lineId,candidateId) {
  return db.tx(()=>{
    const {pkg,line}=context(db,id,rev,lineId);
    const chosen=candidateList(db,id,rev,pkg,line).candidates.find(c=>c.id===candidateId);
    if (!chosen) throw stale();
    return commandEditorDraft(db,id,rev,{type:'line.take',lineId,takeId:chosen.takeId,firstWord:chosen.firstWord,lastWord:chosen.lastWord});
  });
}

function occurrenceOf(line,take) {
  return hash([line.id,line.text,line.takeId,line.start,line.end,take.revision]);
}
// The cut is tried on the plan first, so Accept never meets a refusal the offer could have seen (an insert or a sentence left empty).
function acceptable(pkg,words,command) {
  try { applyWordCut(pkg.takePlan,command,{takeWords:words,inserts:pkg.editSettings?.inserts ?? []}); return true; }
  catch (error) { if (error?.status===422) return false; throw error; }
}
const cutCommand=(takeId,c)=>({type:'words.cut',takeId,ranges:[{firstWord:c.firstWord,lastWord:c.lastWord}],cut:true});
function cutsFor(db,id,rev,pkg,line) {
  const [take]=sources(db,id,line.takeId);
  if (!take || excluded(pkg,take,line) || hasUnanchoredCues(pkg)) return [];
  const {words}=take;
  const occurrence=occurrenceOf(line,take);
  const prior=isCutIn(wordCutsOf(pkg.takePlan,take.id));
  const kept=keptLinesOf(pkg.takePlan,take.id);
  const keptIndices=words.flatMap((w,i)=>kept.some(l=>insideLine(w,l))?[i]:[]);
  const remaining=Math.floor(keptIndices.length*MAX_CUT_SHARE)-keptIndices.filter(prior).length;
  // Only this sentence is searched, so earlier sentences cannot use up its share; `remaining` is the one budget.
  // The sentence before it is read too: fillers.js keeps the answer word ("Haan") of a sentence after a question.
  const byTime=[...kept].sort((a,b)=>a.start-b.start), at=byTime.findIndex(l=>l.id===line.id);
  const cuts=findCuts(words,at<0?[line]:byTime.slice(Math.max(0,at-1),at+1),{maxShare:1}).cuts;
  return cuts.filter(c=>{
    const span=words.slice(c.firstWord,c.lastWord+1);
    return span.length && span.length<=remaining && span.every(w=>insideLine(w,line)) &&
      !keptLinesOf(pkg.takePlan,take.id).some(l=>l.id!==line.id && intersects(l,wordSpan(words,c.firstWord,c.lastWord))) &&
      !span.some((_,i)=>prior(c.firstWord+i)) && acceptable(pkg,words,cutCommand(take.id,c));
  }).slice(0,12).map(c=>{
    const command=cutCommand(take.id,c);
    const proposalId=hash([id,rev,occurrence,command]);
    return {id:proposalId,occurrence,transcriptRevision:take.revision,command,why:c.why,
      text:words.slice(c.firstWord,c.lastWord+1).map(w=>w.text).join(' ')};
  });
}
export function suggestLineCuts(db,id,rev,lineId) {
  const {pkg,line}=context(db,id,rev,lineId);
  return cutsFor(db,id,rev,pkg,line);
}

export function applyLineCut(db,id,rev,lineId,proposalId) {
  return db.tx(()=>{
    const {pkg,line}=context(db,id,rev,lineId);
    const proposal=cutsFor(db,id,rev,pkg,line).find(p=>p.id===proposalId);
    if (!proposal) throw stale();
    return commandsEditorDraft(db,id,{commands:[proposal.command],by:'ai',why:'Suggested sentence cut',expectedRev:rev},
      {kind:'line-cut',summary:{id:proposal.id,lineId,occurrence:proposal.occurrence,text:proposal.text}});
  });
}

export function undoLineCut(db,id,rev,proposalId) {
  return db.tx(()=>{
    const state=openDraft(db,id,rev);
    if (state.draft.stale) throw stale();
    const entries=state.entries.slice(0,state.cursor);
    const index=entries.findLastIndex(e=>e.kind==='line-cut' && e.summary?.id===proposalId);
    if (index<0 || entries.slice(index+1).some(e=>e.kind==='line-cut-undo' && e.summary?.id===proposalId)) throw stale();
    const entry=entries[index], command=entry.command;
    const pkg=state.draft.project.package;
    const line=pkg.takePlan?.lines?.find(l=>l.id===entry.summary.lineId && l.status==='kept');
    const [take]=sources(db,id,command.takeId);
    if (!line || !take || occurrenceOf(line,take)!==entry.summary.occurrence || excluded(pkg,take,line)) throw stale();
    const range=command.ranges[0];
    const isCut=isCutIn(wordCutsOf(pkg.takePlan,take.id));
    if (!take.words.slice(range.firstWord,range.lastWord+1).every((_,i)=>isCut(range.firstWord+i))) throw stale();
    const later=entries.slice(index+1).flatMap(e=>e.batch?.commands ?? [e.command]);
    if (later.some(c=>c.type==='words.cut' && c.takeId===take.id && c.ranges.some(r=>r.firstWord<=range.lastWord && range.firstWord<=r.lastWord))) throw conflict('You changed these words again. Keep your edit or use the history.');
    return commandsEditorDraft(db,id,{commands:[{...command,cut:false}],by:'owner',why:'Undo suggested sentence cut',expectedRev:rev},
      {kind:'line-cut-undo',summary:{id:proposalId}});
  });
}
