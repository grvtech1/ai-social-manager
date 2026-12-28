// Story-level split/duplicate operations. Spoken words, fact references and source selections travel together.
import { cueWords, motionWords } from './package-schema.js';
import { autoCue } from './delivery.js';
import { scriptLines } from '../edit/lines.js';
import { chooseStoryFromTranscripts } from '../edit/choose.js';
import { savedCheck } from './story-plan.js';
import { tokensOf } from '../edit/tokens.js';
import { invalid, notFound } from '../core/errors.js';
import { assertCuesFollow } from './caption-follow.js';

const normalize = text => String(text).trim().replace(/\s+/g,' ');
const hasWords = (text,phrase) => {
  const said=new Set(cueWords(text).split(' '));
  return cueWords(phrase).split(' ').filter(Boolean).every(w=>said.has(w));
};
function sceneAt(pkg,id) {
  const index=pkg.scenes.findIndex(s=>s.id===id);
  if(index<0)throw notFound('Point');
  return {scene:pkg.scenes[index],index};
}
function nextSceneId(pkg,id) {
  const ids=new Set(pkg.scenes.map(s=>s.id));
  for(let i=2;i<100;i++) {
    const suffix=`-${i.toString(36)}`;
    const candidate=`${id.slice(0,12-suffix.length)}${suffix}`;
    if(!ids.has(candidate))return candidate;
  }
  throw invalid('Cannot allocate a new point identifier');
}
function note(pkg,code,sceneId,message) {
  pkg.editNotes ??=[];
  if(!pkg.editNotes.some(n=>n.code===code && n.sceneId===sceneId && n.message===message)) {
    if(pkg.editNotes.length>=50)throw invalid('This project has too many unresolved edit notes');
    pkg.editNotes.push({code,sceneId,message});
  }
}
function beforeStructureChange(pkg) {
  if(pkg.scenes.length>=10)throw invalid('This format supports at most ten points');
  assertCuesFollow(pkg,'Reset custom caption timings before changing the scene structure; their absolute times would no longer match');
}
/** Where each sentence of a point stands in its narration: [{ ...line, from, to }]. */
export function spans(scene,offset=0) {
  let cursor=0;
  return scriptLines({scenes:[scene]}).map(line=>{
    const start=scene.narration.indexOf(line.text,cursor);
    if(start<0)throw invalid('This point\'s sentences cannot be mapped safely');
    cursor=start+line.text.length;
    return {...line,from:start+offset,to:cursor+offset};
  });
}
export function pageAnchors(page) {
  return [...(page?.marks ?? []).flatMap(m=>m.word?[m.word]:[]),...(page?.stamps ?? []).flatMap(s=>s.word?[s.word]:[]),page?.type?.word,page?.click?.word].filter(Boolean);
}
function partitionBroll(original,left,right) {
  const anchors=original.broll?.kind==='motion' ? motionWords(original.broll.motion).map(w=>w.word) : original.broll?.kind==='page' ? pageAnchors(original.broll.page) : [];
  if(!anchors.length)return;
  const leftFits=anchors.every(a=>hasWords(left.narration,a));
  const rightFits=anchors.every(a=>hasWords(right.narration,a));
  if(!leftFits && !rightFits)throw invalid('This split crosses the visual\'s spoken-word anchors', 'Move the split before or after the anchored card, or edit that visual first.');
  const without=leftFits?right:left;
  delete without.broll;
  without.layout='face';
  without.shot='face';
}
function mapPlan(pkg,original,left,right,boundary,context) {
  const plan=pkg.takePlan;
  if(!plan)return;
  if(plan.engine!=='lines')throw invalid('Plan these takes line by line before splitting a spoken point');
  const oldSpans=spans(original);
  const newSpans=[...spans(left),...spans(right,boundary)];
  const origins=new Map();
  const mapped=[];
  const choices=[];
  for(const target of newSpans) {
    const origin=oldSpans.find(s=>target.from>=s.from && target.to<=s.to);
    if(!origin)throw invalid('This split cannot preserve the original sentence mapping');
    const old=plan.lines?.find(l=>l.id===origin.id);
    if(!old || normalize(old.text)!==normalize(origin.text))throw invalid('The take plan is stale; choose the takes again before splitting');
    origins.set(target.id,old.id);
    const explicit=plan.lineChoices?.find(c=>c.lineId===old.id);
    const range=explicit ?? old;
    let source=null;
    if(range.takeId && Number.isFinite(range.start) && Number.isFinite(range.end)) {
      if(cueWords(target.text)===cueWords(old.text))source={takeId:range.takeId,start:range.start,end:range.end,coverage:old.coverage,...(old.check ? {check:old.check} : {})};
      else {
        const take=context.takeSources?.find(t=>t.id===range.takeId);
        const selected=(take?.words ?? []).filter(w=>w.start>=range.start-0.001 && w.end<=range.end+0.001);
        if(!selected.length || selected.some(w=>w.est))throw invalid('A split inside a spoken line needs its measured source words');
        const candidate=chooseStoryFromTranscripts([{...target,tokens:tokensOf(target.text)}],[{id:range.takeId,words:selected}],tokensOf).lines[0];
        if(candidate?.status!=='kept' || !(candidate.end>candidate.start) || candidate.coverage<0.85)throw invalid('The selected take cannot locate both parts of this split precisely; choose another word boundary');
        source={takeId:range.takeId,start:candidate.start,end:candidate.end,coverage:candidate.coverage,...savedCheck(candidate.check)};
      }
    } else if(old.status==='kept')throw invalid('The chosen source range is missing; choose the takes again before splitting');
    const {check,...kept}=old; // the note belongs to the words of this part, not to the whole line it came from
    mapped.push({...kept,...(source ?? {}),id:target.id,sceneId:target.sceneId,text:target.text});
    if(source)choices.push({lineId:target.id,takeId:source.takeId,start:source.start,end:source.end});
  }
  for(let i=1;i<mapped.length;i++) {
    const a=mapped[i-1],b=mapped[i];
    if(origins.get(a.id)===origins.get(b.id) && a.takeId && a.takeId===b.takeId && a.end>b.start+0.001)throw invalid('These repeated source words make the split ambiguous; choose a sentence boundary or another telling');
  }
  plan.lines=pkg.scenes.flatMap(scene=>scene.id===left.id || scene.id===right.id ? mapped.filter(l=>l.sceneId===scene.id) : (plan.lines ?? []).filter(l=>l.sceneId===scene.id));
  plan.lineChoices=[...(plan.lineChoices ?? []).filter(c=>!oldSpans.some(l=>l.id===c.lineId)),...choices];
  const originalPoint=plan.points.find(p=>p.sceneId===original.id);
  const oldPoints=plan.points.filter(p=>p.sceneId!==original.id);
  for(const scene of [left,right]) {
    const kept=mapped.filter(l=>l.sceneId===scene.id && l.status==='kept');
    oldPoints.push({...originalPoint,sceneId:scene.id,takeId:kept[0]?.takeId ?? null,start:kept[0]?.start ?? 0,end:kept.at(-1)?.end ?? 0,score:kept.length?Math.min(...kept.map(l=>l.coverage ?? 0)):0,why:'Split in the editor; selected source preserved',added:[],drop:[],alternatives:[]});
  }
  plan.points=pkg.scenes.map(s=>oldPoints.find(p=>p.sceneId===s.id)).filter(Boolean);
  plan.pieces=[];
  plan.leftOut=(plan.leftOut ?? []).flatMap(entry=>{
    const targets=[...origins].filter(([,oldId])=>oldId===entry.lineId).map(([id])=>id);
    return targets.length?targets.map(lineId=>({...entry,lineId})):[entry];
  });
}
function copyPlan(pkg,original,copy) {
  const plan=pkg.takePlan;
  if(!plan)return;
  const sourcePoint=plan.points.find(p=>p.sceneId===original.id);
  if(sourcePoint)plan.points.push({...structuredClone(sourcePoint),sceneId:copy.id});
  const sourceLines=(plan.lines ?? []).filter(l=>l.sceneId===original.id);
  const ids=new Map(sourceLines.map(l=>[l.id,`${copy.id}:${l.id.slice(l.id.lastIndexOf(':')+1)}`]));
  const cloned=sourceLines.map(l=>({...structuredClone(l),id:ids.get(l.id),sceneId:copy.id}));
  if(plan.lines)plan.lines=[...plan.lines,...cloned];
  const explicit=new Map((plan.lineChoices ?? []).map(c=>[c.lineId,c]));
  const pinned=sourceLines.flatMap(l=>{
    const choice=explicit.get(l.id) ?? l;
    return choice.takeId && Number.isFinite(choice.start) && choice.end>choice.start ? [{lineId:ids.get(l.id),takeId:choice.takeId,start:choice.start,end:choice.end}]:[];
  });
  if(pinned.length)plan.lineChoices=[...(plan.lineChoices ?? []),...pinned];
  if(plan.leftOut)plan.leftOut=[...plan.leftOut,...plan.leftOut.filter(l=>ids.has(l.lineId)).map(l=>({...l,lineId:ids.get(l.lineId)}))];
  plan.points=pkg.scenes.map(s=>plan.points.find(p=>p.sceneId===s.id)).filter(Boolean);
  if(plan.lines)plan.lines=pkg.scenes.flatMap(s=>plan.lines.filter(l=>l.sceneId===s.id));
  plan.pieces=[];
}
function followMetadata(pkg,original,copies) {
  if(pkg.storyboard) {
    const existing=pkg.storyboard.scenes.find(s=>s.sceneId===original.id);
    if(existing)for(const copy of copies)if(copy.id!==original.id)pkg.storyboard.scenes.push({...structuredClone(existing),sceneId:copy.id,by:'owner',why:'Split or duplicated in the editor; review this visual'});
    pkg.storyboard.scenes=pkg.scenes.flatMap(s=>pkg.storyboard.scenes.filter(x=>x.sceneId===s.id));
    pkg.storyboard.approvedAt=null;
  }
  if(pkg.sourceCards) {
    const cards=pkg.sourceCards.filter(c=>c.sceneId===original.id);
    for(const copy of copies)if(copy.id!==original.id)pkg.sourceCards.push(...cards.map(c=>({...c,sceneId:copy.id})));
    if(pkg.sourceCards.length>40)throw invalid('The duplicated source cards exceed this format\'s limit');
  }
  const control=pkg.editSettings?.transforms?.find(t=>t.sceneId===original.id);
  if(control) {
    pkg.editSettings.transforms=pkg.editSettings.transforms.filter(t=>t.sceneId!==original.id);
    for(const copy of copies)if(copy.broll?.kind==='motion')pkg.editSettings.transforms.push({...structuredClone(control),sceneId:copy.id});
  }
}

/** wordIndex is the number of complete whitespace-delimited spoken words before the split. */
export function splitPoint(pkg,sceneId,wordIndex,context={}) {
  beforeStructureChange(pkg);
  const {scene:original,index}=sceneAt(pkg,sceneId);
  const words=[...original.narration.matchAll(/\S+/g)];
  if(!Number.isSafeInteger(wordIndex) || wordIndex<1 || wordIndex>=words.length || !/[\p{L}\p{N}]/u.test(words[wordIndex-1][0]) || !/[\p{L}\p{N}]/u.test(words[wordIndex][0]))throw invalid('Split between two complete spoken words inside this point');
  if(pkg.editSettings?.transforms?.find(t=>t.sceneId===sceneId)?.keyframes.length)throw invalid('Clear this card\'s keyframes before splitting; their scene-local times would change');
  const boundary=words[wordIndex].index;
  const newId=nextSceneId(pkg,sceneId);
  const left={...structuredClone(original),narration:original.narration.slice(0,boundary).trimEnd()};
  const right={...structuredClone(original),id:newId,narration:original.narration.slice(boundary).trimStart()};
  if(original.role==='hook')right.role='context';
  if(original.role==='cta')left.role='takeaway';
  for(const part of [left,right])part.delivery={...part.delivery,cue:autoCue(part.narration)};
  left.beats=(original.beats ?? []).filter(b=>hasWords(left.narration,b.word));
  right.beats=(original.beats ?? []).filter(b=>!hasWords(left.narration,b.word) && hasWords(right.narration,b.word));
  if((original.beats ?? []).some(b=>!hasWords(left.narration,b.word) && !hasWords(right.narration,b.word)))throw invalid('This split crosses a pop-up\'s spoken phrase');
  partitionBroll(original,left,right);
  if(pkg.coldOpen?.sceneId===original.id && original.broll && !left.broll && right.broll)pkg.coldOpen={sceneId:right.id};
  pkg.scenes.splice(index,1,left,right);
  mapPlan(pkg,original,left,right,boundary,context);
  followMetadata(pkg,original,[left,right]);
  if(!/[.!?।]["”']?$/.test(left.narration))note(pkg,'split_sentence',left.id,'This split is inside a sentence. All words remain; review grammar, pause and delivery before rendering.');
  if(original.visual.type==='media' || !original.broll || (left.broll && right.broll))note(pkg,'reused_visual',right.id,'Both parts reference the original visual. Trim each clip if the second part should continue at another source time.');
  if(pkg.takePlan)note(pkg,'split_source',right.id,'The split preserves measured source choices. Review the new join and generated delivery cues before approving.');
  return {sceneIds:[left.id,right.id]};
}

export function duplicatePoint(pkg,sceneId) {
  beforeStructureChange(pkg);
  const {scene:original,index}=sceneAt(pkg,sceneId);
  const copy={...structuredClone(original),id:nextSceneId(pkg,sceneId)};
  if(copy.role==='hook')copy.role='context';
  if(copy.role==='cta')copy.role='takeaway';
  const at=original.role==='cta'?index:index+1;
  pkg.scenes.splice(at,0,copy);
  copyPlan(pkg,original,copy);
  followMetadata(pkg,original,[original,copy]);
  for(const existing of (pkg.editNotes ?? []).filter(n=>n.sceneId===original.id))note(pkg,existing.code,copy.id,existing.message);
  note(pkg,'reused_visual',copy.id,'This duplicate intentionally repeats the same narration, selected source and visual. Review its purpose and pacing.');
  return {sceneId:copy.id};
}

export function clipSource(pkg,sceneId) {
  const {scene}=sceneAt(pkg,sceneId);
  if(scene.visual.type==='media')return {assetId:scene.visual.assetId,target:scene.visual};
  if(['stock','recording','ai'].includes(scene.broll?.kind) && scene.broll.assetId)return {assetId:scene.broll.assetId,target:scene.broll};
  throw invalid('This point does not use an editable source video');
}
