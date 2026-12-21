import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingVideo, addTake, wordAt } from './editor-ai-pass-helpers.js';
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
  const changed=commandEditorDraft(f.db,f.id,f.draft.rev,cut(f.takeId,p.command.ranges[0].firstWord));
  assert.throws(()=>api.applyLineCut(f.db,f.id,changed.rev,f.line.id,p.id),e=>e.status===409);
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
  assert.throws(()=>api.undoLineCut(f.db,f.id,kept.rev,p.id),e=>e.status===409);
  const owner=commandEditorDraft(f.db,f.id,kept.rev,p.command);
  assert.ok(api.suggestLineCuts(f.db,f.id,owner.rev,f.line.id).every(s=>s.text!==p.text));
});
