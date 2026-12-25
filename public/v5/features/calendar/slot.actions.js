// App v5 Calendar: what the buttons of a plan do: Make this video, Choose a topic, Edit. Browser only (the rules are in the *.model.js files and in
// the v2 Calendar's slot rules). `ctx` is the page: { api, ui(), set(patch), item(id), reload(), say(text) }; a failure is said in words, never thrown.
import { fmt } from '../../strings/en.js';
import { CAL } from '../../strings/en.calendar.js';
import { slotPatch, slotProblems } from '../../../v2/features/calendar/calendar.slot.js';
import { loadTopics, makeFromSlot, pickTopic, saveSlot } from './calendar.api.js';

const why = (err) => err?.message ?? String(err);
const said = (id, text, bad = false) => Object.freeze({ id, text, bad });
/** True while a plan is being made or saved: another plan's work is said in words, the same plan's second press is simply ignored. */
function waits(ctx, slotId) {
  const busy = ctx.ui().busy;
  if (busy && busy !== slotId) ctx.set({ formSay: CAL.form.waiting });
  return Boolean(busy);
}

/** "Make this video": starts the script from the slot's topic; the new video stays linked to the slot. Only ever on a press. */
export async function make(ctx, slotId) {
  const p = ctx.item(slotId);
  if (!p || p.next.kind !== 'make' || ctx.ui().busy) return; // a second press while the first is at work sends nothing
  ctx.set({ slotSay: said(slotId, CAL.slot.making1), busy: slotId });
  try {
    await makeFromSlot(ctx.api, slotId);
    ctx.set({ slotSay: said(slotId, fmt(CAL.slot.started, { title: p.title })), busy: '' });
    ctx.say(fmt(CAL.slot.started, { title: p.title }));
  } catch (err) {
    ctx.set({ slotSay: said(slotId, fmt(CAL.slot.makeFailed, { why: why(err) }), true), busy: '' });
  }
  await ctx.reload();
}

/** Opens the topic list inside the plan's row; the topics are read when it opens. */
export async function openTopic(ctx, slotId) {
  ctx.set({ picking: slotId, editing: '', topics: { state: 'loading' }, formSay: '', slotSay: null });
  try {
    const list = await loadTopics(ctx.api);
    if (ctx.ui().picking === slotId) ctx.set({ topics: { state: 'ready', list } });
  } catch (err) {
    if (ctx.ui().picking === slotId) ctx.set({ topics: { state: 'failed', why: why(err) } });
  }
}

export async function saveTopic(ctx, slotId, topicId) {
  if (waits(ctx, slotId)) return;
  if (!topicId) { ctx.set({ formSay: CAL.pick.title }); return; }
  ctx.set({ busy: slotId, formSay: '' });
  try {
    await pickTopic(ctx.api, slotId, topicId);
    ctx.set({ picking: '', busy: '', slotSay: said(slotId, CAL.pick.saved) });
    ctx.say(CAL.pick.saved);
    await ctx.reload();
  } catch (err) {
    ctx.set({ busy: '', formSay: fmt(CAL.pick.saveFailed, { why: why(err) }) });
  }
}

export const openEdit = (ctx, slotId) => ctx.set({ editing: slotId, picking: '', values: null, problems: null, formSay: '', slotSay: null });
export const cancelForm = (ctx) => ctx.set({ editing: '', picking: '', values: null, problems: null, formSay: '', busy: '' });

/** `values` = { title, hook, date, status, notes } as typed. Wrong fields are marked and nothing is sent. Resolves to true when saved. */
export async function saveEdit(ctx, slotId, values) {
  if (waits(ctx, slotId)) return false;
  const problems = slotProblems(values);
  if (Object.keys(problems).length) { ctx.set({ values, problems, formSay: '' }); return false; }
  ctx.set({ values, problems: null, busy: slotId, formSay: '' });
  try {
    await saveSlot(ctx.api, slotId, slotPatch(values));
    ctx.set({ editing: '', values: null, busy: '', slotSay: said(slotId, CAL.form.saved) });
    ctx.say(CAL.form.saved);
    await ctx.reload();
    return true;
  } catch (err) {
    ctx.set({ busy: '', formSay: fmt(CAL.form.failed, { why: why(err) }) });
    return false;
  }
}
