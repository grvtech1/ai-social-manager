import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingVideo, addTake, wordAt, wordsOf } from './editor-ai-pass-helpers.js';
import { getEditorDraft, commandEditorDraft } from '../src/content/edit-drafts.js';
import * as api from '../src/content/editor-ai-pass.js';

function fixture() {
  const f = recordingVideo();
  const line = f.draft.project.package.takePlan.lines.find(l => l.status === 'kept' && f.words.some(w => w.text === 'umm' && w.start >= l.start && w.end <= l.end));
  return {...f, line};
}
const cut = (takeId, i) => ({type:'words.cut',takeId,ranges:[{firstWord:i,lastWord:i}],cut:true});
test('B2 reads two full occurrences without writing; explicit lock keeps the later take', () => {
  const f = fixture();
  const words = f.words.filter(w => w.start >= f.line.start - .001 && w.end <= f.line.end + .001).map(w => ({...w,start:w.start+20,end:w.end+20}));
  const other = addTake(f.db,f.id,words);
  const before = getEditorDraft(f.db,f.id);
  const pair = api.compareLineTakes(f.db,f.id,before.rev,f.line.id);
  assert.equal(pair.candidates.length,2);
  assert.ok(pair.candidates.every(c=>c.gain === 1 && c.rate === 1));
  assert.deepEqual(getEditorDraft(f.db,f.id),before);
  const chosen = pair.candidates.find(c=>c.takeId===other);
  const next = api.lockLineTake(f.db,f.id,before.rev,f.line.id,chosen.id);
  const locked = next.project.package.takePlan.lineChoices.find(c=>c.lineId===f.line.id);
  assert.equal(locked.takeId,other);
  assert.equal(locked.end,words.at(-1).end);
  assert.equal(next.history.length,1);
  assert.throws(()=>api.lockLineTake(f.db,f.id,before.rev,f.line.id,chosen.id),e=>e.status===409);
});
test('B3 selected-line suggestions are read only, replay safe, and selectively undone', () => {
  const f=fixture(),rev=f.draft.rev;
  const suggestions=api.suggestLineCuts(f.db,f.id,rev,f.line.id);
  assert.ok(suggestions.length);
  const proposal=suggestions.find(p=>p.command.ranges.some(r=>r.firstWord===wordAt(f.words,'umm')));
  assert.ok(proposal);
  assert.equal(getEditorDraft(f.db,f.id).rev,rev);
  const applied=api.applyLineCut(f.db,f.id,rev,f.line.id,proposal.id);
  assert.equal(applied.history.length,1);
  assert.throws(()=>api.applyLineCut(f.db,f.id,applied.rev,f.line.id,proposal.id),e=>e.status===409);
  const independent=cut(f.takeId,wordAt(f.words,'useful'));
  const edited=commandEditorDraft(f.db,f.id,applied.rev,independent);
  const undone=api.undoLineCut(f.db,f.id,edited.rev,proposal.id);
  assert.deepEqual(undone.project.package.takePlan.wordCuts[0].ranges.map(r=>r.firstWord),[wordAt(f.words,'useful')]);
});
test('B3 refuses an overlapping owner edit and a changed transcript even at the same draft revision', () => {
  const f=fixture();
  const p=api.suggestLineCuts(f.db,f.id,f.draft.rev,f.line.id)[0];
  assert.ok(p);
  const word=p.command.ranges[0].firstWord;
  const changed=commandEditorDraft(f.db,f.id,f.draft.rev,cut(f.takeId,word));
  // The overlap guard: at the new revision the owner's words are no longer offered, whatever the old identity was.
  const fresh=api.suggestLineCuts(f.db,f.id,changed.rev,f.line.id);
  assert.ok(fresh.every(s=>s.command.ranges.every(r=>r.lastWord<word||r.firstWord>word)));
  assert.throws(()=>api.applyLineCut(f.db,f.id,changed.rev,f.line.id,p.id),e=>e.status===409);
  // Control: an edit elsewhere moves the revision too, yet the same words are offered again and can be accepted.
  const h=fixture();
  const q=api.suggestLineCuts(h.db,h.id,h.draft.rev,h.line.id)[0];
  const moved=commandEditorDraft(h.db,h.id,h.draft.rev,cut(h.takeId,wordAt(h.words,'useful')));
  const again=api.suggestLineCuts(h.db,h.id,moved.rev,h.line.id).find(s=>s.text===q.text);
  assert.ok(again);
  assert.equal(api.applyLineCut(h.db,h.id,moved.rev,h.line.id,again.id).history.length,2);
  const g=fixture();
  const stale=api.suggestLineCuts(g.db,g.id,g.draft.rev,g.line.id)[0];
  const row=g.db.get('SELECT meta_json FROM assets WHERE id = ?',g.takeId);
  const meta=JSON.parse(row.meta_json); meta.transcript.words[0].text='Changed';
  g.db.run('UPDATE assets SET meta_json = ? WHERE id = ?',JSON.stringify(meta),g.takeId);
  assert.throws(()=>api.applyLineCut(g.db,g.id,g.draft.rev,g.line.id,stale.id),e=>e.status===409);
});

test('B2 same-take retakes have distinct stable identity and the chosen later occurrence survives planning', async () => {
  const f=fixture();
  const lineWords=f.words.filter(w=>w.start>=f.line.start-.001&&w.end<=f.line.end+.001);
  const later=lineWords.map(w=>({...w,start:w.start+100,end:w.end+100}));
  const row=f.db.get('SELECT meta_json FROM assets WHERE id = ?',f.takeId);
  const meta=JSON.parse(row.meta_json);
  meta.takeLook.seconds=170;
  meta.transcript.words=[...meta.transcript.words,...later];
  f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?',JSON.stringify(meta),f.takeId);
  const pair=api.compareLineTakes(f.db,f.id,f.draft.rev,f.line.id).candidates;
  assert.equal(pair.length,2);
  assert.notEqual(pair[0].occurrence,pair[1].occurrence);
  const next=api.lockLineTake(f.db,f.id,f.draft.rev,f.line.id,pair[1].id);
  const {storyPlan}=await import('../src/content/story-plan.js');
  const pkg=next.project.package;
  const planned=storyPlan({scenes:pkg.scenes,takes:[{id:f.takeId,words:meta.transcript.words}],choices:pkg.takePlan.lineChoices});
  const kept=planned.lines.find(l=>l.id===f.line.id);
  assert.equal(kept.start,later[0].start);
  assert.equal(kept.end,later.at(-1).end);
});
test('B3 existing owner cuts are excluded and undo refuses later overlap',()=>{
  const f=fixture(),p=api.suggestLineCuts(f.db,f.id,f.draft.rev,f.line.id)[0];
  const applied=api.applyLineCut(f.db,f.id,f.draft.rev,f.line.id,p.id);
  const kept=commandEditorDraft(f.db,f.id,applied.rev,{...p.command,cut:false});
  // Kept again by the owner: nothing is left to undo. This is the not-cut check, not the overlap conflict.
  assert.throws(()=>api.undoLineCut(f.db,f.id,kept.rev,p.id),e=>e.status===409&&/This suggestion changed/.test(e.message));
  const owner=commandEditorDraft(f.db,f.id,kept.rev,p.command);
  assert.ok(api.suggestLineCuts(f.db,f.id,owner.rev,f.line.id).every(s=>s.text!==p.text));
  // Cut again by the owner: the words are cut, so only the overlap conflict can refuse the undo.
  assert.throws(()=>api.undoLineCut(f.db,f.id,owner.rev,p.id),e=>e.status===409&&/You changed these words again/.test(e.message));
});

// Six sentences, each with fillers: 53 measured words, so the 20% share is 10 words and the first five sentences use it up.
const SAID=[
  ['Aaj umm main uhh aapko video banana sikhata hoon.',0.6],
  ['Pehla umm step uhh document upload karo bhai.',0.6],
  ['Doosra umm step uhh settings kholo aur Hindi chuno.',0.6],
  ['Teesra umm step uhh notes likho aur script banao.',0.6],
  ['Chautha umm step uhh voice chuno aur video dekho.',0.6],
  ['Bas itna umm hi follow karna mat bhoolna dost.',0.4],
];
const SPENT=['step','document','upload','settings','kholo','notes','likho'];
function sixLines() {
  const f=recordingVideo(wordsOf(SAID));
  return {...f,lines:f.draft.project.package.takePlan.lines};
}
const cutMany=(takeId,indices)=>({type:'words.cut',takeId,ranges:indices.map(i=>({firstWord:i,lastWord:i})),cut:true});
const indicesOf=(words,texts)=>words.flatMap((w,i)=>texts.includes(w.text)?[i]:[]);
test('L5 owner cuts at the 20% cap leave nothing to suggest; one word below the cap allows exactly one more',()=>{
  const f=sixLines();
  assert.equal(api.suggestLineCuts(f.db,f.id,f.draft.rev,f.lines[0].id).length,2);
  const spent=indicesOf(f.words,SPENT);
  assert.equal(spent.length,10);
  const full=commandEditorDraft(f.db,f.id,f.draft.rev,cutMany(f.takeId,spent));
  assert.deepEqual(api.suggestLineCuts(f.db,f.id,full.rev,f.lines[0].id),[]);
  const g=sixLines();
  const near=commandEditorDraft(g.db,g.id,g.draft.rev,cutMany(g.takeId,spent.slice(0,9)));
  const offers=api.suggestLineCuts(g.db,g.id,near.rev,g.lines[0].id);
  assert.deepEqual(offers.map(o=>o.text),['umm','uhh']);
  const first=api.applyLineCut(g.db,g.id,near.rev,g.lines[0].id,offers[0].id);
  assert.deepEqual(api.suggestLineCuts(g.db,g.id,first.rev,g.lines[0].id),[]);
  assert.throws(()=>api.applyLineCut(g.db,g.id,first.rev,g.lines[0].id,offers[1].id),e=>e.status===409);
});
test('L6 a late sentence still gets its suggestion when the earlier sentences use the 20% share',()=>{
  const f=sixLines();
  assert.deepEqual(api.suggestLineCuts(f.db,f.id,f.draft.rev,f.lines.at(-1).id).map(o=>o.text),['umm']);
});
test('L6 a sentence that answers a question keeps its answer word',()=>{
  const f=recordingVideo(wordsOf([['Kya ye free hai?',0.6],['Haan, umm ye bilkul free hai.',0.6]]));
  const answer=f.draft.project.package.takePlan.lines.find(l=>l.text.startsWith('Haan'));
  assert.deepEqual(api.suggestLineCuts(f.db,f.id,f.draft.rev,answer.id).map(o=>o.text),['umm']);
});
test('L7 a cut of the last word left in a sentence is not offered',()=>{
  const f=sixLines(), first=f.lines[0], umm=wordAt(f.words,'umm');
  const bare=commandEditorDraft(f.db,f.id,f.draft.rev,cutMany(f.takeId,[0,2,3,4,5,6,7,8]));
  assert.throws(()=>commandEditorDraft(f.db,f.id,bare.rev,cut(f.takeId,umm)),e=>e.status===422);
  assert.deepEqual(api.suggestLineCuts(f.db,f.id,bare.rev,first.id),[]);
});
test('L7 a cut that would bury an insert is not offered',()=>{
  const g=sixLines();
  const card=commandEditorDraft(g.db,g.id,g.draft.rev,{type:'insert.set',takeId:g.takeId,fromWord:1,toWord:3,look:'text',text:'Card'});
  const thin=commandEditorDraft(g.db,g.id,card.rev,cutMany(g.takeId,[2,3]));
  assert.throws(()=>commandEditorDraft(g.db,g.id,thin.rev,cut(g.takeId,1)),e=>e.status===422);
  assert.deepEqual(api.suggestLineCuts(g.db,g.id,thin.rev,g.lines[0].id),[]);
});
test('L7 a take with estimated words is never offered for a comparison',()=>{
  const f=fixture();
  const words=f.words.filter(w=>w.start>=f.line.start-.001&&w.end<=f.line.end+.001).map((w,i)=>({...w,start:w.start+20,end:w.end+20,...(i===2?{est:true}:{})}));
  addTake(f.db,f.id,words);
  assert.equal(api.compareLineTakes(f.db,f.id,f.draft.rev,f.line.id).candidates.length,1);
});
const filler=(n,text='word')=>Array.from({length:n},(_,i)=>({text,start:100+i*.1,end:100.05+i*.1}));
test('L8 long unrelated takes do not block undo, suggestions or compare, and compare says it left a take out',()=>{
  const f=sixLines(), [first,second]=f.lines;
  const p=api.suggestLineCuts(f.db,f.id,f.draft.rev,first.id)[0];
  const applied=api.applyLineCut(f.db,f.id,f.draft.rev,first.id,p.id);
  for(let i=0;i<4;i+=1)addTake(f.db,f.id,filler(3000));
  assert.ok(api.suggestLineCuts(f.db,f.id,applied.rev,f.lines[2].id).length);
  const other=addTake(f.db,f.id,f.words.filter(w=>w.start>=second.start-.001&&w.end<=second.end+.001).map(w=>({...w,start:w.start+20,end:w.end+20})));
  addTake(f.db,f.id,filler(3000,'one two three four five'));
  const pair=api.compareLineTakes(f.db,f.id,applied.rev,second.id);
  assert.equal(pair.candidates.length,2);
  assert.ok(pair.candidates.some(c=>c.takeId===other));
  assert.equal(pair.tooLong,1);
  const undone=api.undoLineCut(f.db,f.id,applied.rev,p.id);
  assert.equal(undone.project.package.takePlan.wordCuts,undefined);
});
