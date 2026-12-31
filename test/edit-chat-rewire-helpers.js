// Shared builders for the R5 P4 tests (test/edit-chat-rewire-*.test.js): the two videos the old chat tests use (a script with a
// card on point 2, and a video joined from his takes), each with the switch settings.aiEdit.proposals set as the test says, a
// stand-in for the AI that must never be asked, and counters for what the chat must not make (versions, renders, joins).
import './helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { draftAsIs, getEditorDraft } from '../src/content/edit-drafts.js';
import { askedNow } from '../src/content/his-words.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { chatChange } from '../src/content/edit-chat.js';
import { newId, nowIso } from '../src/core/util.js';

const REPORT = 'On July 18, during an automated test, Claude submitted a tip to a police website. Anthropic told police on October 8, more than two months later.';
export const noAi = async () => { throw new Error('the AI must not be asked'); };
export const noKey = { has: () => false };

/** The video of test/edit-chat.test.js: four points, a "big" card on point 2 (half screen), no recording yet. */
export function storyboardVideo({ proposals = true, createdBy = 'test', aiPatch = {}, hookCard = false } = {}) {
  const db = freshDb('edit-chat-rewire');
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { proposals, ...aiPatch } });
  db.run('INSERT INTO evidence (id, url, publisher, title, excerpt, retrieved_at) VALUES (?, ?, ?, ?, ?, ?)', 'ev1', 'https://example.com/r', 'Anthropic report', 'Report', REPORT, nowIso());
  const item = createContentItem(db, { title: 'Chat', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const lines = ['Claude ne police ko fake tip bhej di, aur kisi ko pata nahi chala.', 'Anthropic ne police ko October 8 ko bataya, yaani do mahine baad, jab sab khatam ho chuka tha.', 'Agent ko sirf ye mat batao ki kya karna hai, ye bhi batao ki kya nahi karna.', 'Aap apne agent ko kya kya access dete ho? Comment mein batao.'];
  const scenes = lines.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'when', 'opinion', 'cta'][i], role: ['hook', 'explanation', 'takeaway', 'cta'][i], narration, claimIds: i === 1 ? ['c1'] : [] };
  });
  const pkg = {
    ...base,
    presenter: { mode: 'camera', assetId: null, focusY: 0.4 },
    scenes: scenes.map((s) => (s.id === 'when' ? { ...s, layout: 'split', broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } } : s.id === 'hook' && hookCard ? { ...s, layout: 'split', broll: { kind: 'motion', motion: { type: 'big', value: '8 October' } } } : s)),
    sources: [{ id: 's1', url: 'https://example.com/r', publisher: 'Anthropic report', title: 'Report', publishedAt: null, retrievedAt: nowIso(), evidenceId: 'ev1', verifiedAt: null }],
    claims: [{ id: 'c1', text: 'Anthropic told police on October 8', type: 'confirmed_fact', sourceIds: ['s1'] }],
  };
  const version = addVersion(db, item.id, pkg, { createdBy });
  return { db, settings, item, contentId: item.id, version };
}

// Point 2 holds two lines, both in his takes; point 3 has one line no take holds.
export const PLAN = {
  engine: 'lines', madeAt: 'x', by: 'lines', points: [], pieces: [{ takeId: 'ast_a', start: 1, end: 8, lineIds: ['hook:1', 'when:1', 'when:2'], cutouts: [] }], leftOut: [],
  lines: [
    { id: 'hook:1', sceneId: 'hook', text: 'AI ne police ko tip di.', status: 'kept', takeId: 'ast_a', start: 1, end: 3, coverage: 1, why: 'the only telling' },
    { id: 'when:1', sceneId: 'when', text: 'October 8 ko bataya.', status: 'kept', takeId: 'ast_a', start: 4, end: 6, coverage: 1, why: 'the only telling' },
    { id: 'when:2', sceneId: 'when', text: 'Kisi ko pata nahi chala.', status: 'kept', takeId: 'ast_a', start: 6.4, end: 8, coverage: 1, why: 'the only telling' },
    { id: 'cta:1', sceneId: 'cta', text: 'Comment mein batao.', status: 'missing', why: 'not said in any take' },
  ],
};

/** The video of test/edit-chat-takes.test.js: joined from his takes (its clip says so), on the lines engine. */
export function joinedVideo({ plan = PLAN, proposals = true, createdBy = 'test', aiPatch = {} } = {}) {
  const db = freshDb('edit-chat-rewire');
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { proposals, ...aiPatch } });
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = ['hook', 'when', 'cta'].map((id, i) => {
    const { beats: _b, delivery: _d, broll: _r, layout: _l, shot: _s, ...s } = base.scenes[i];
    return { ...s, id, role: ['hook', 'explanation', 'cta'][i], narration: plan.lines.filter((l) => l.sceneId === id).map((l) => l.text).join(' '), claimIds: [] };
  });
  const assetId = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at, meta_json) VALUES (?, 'presenter_video', 'clip.mp4', 'clip.mp4', 'x', 'user_upload', 'owned', 1, ?, ?, ?)",
    assetId, item.id, nowIso(), JSON.stringify({ joinedFrom: { madeAt: nowIso(), segments: [] } }));
  const version = addVersion(db, item.id, { ...base, scenes, claims: [], presenter: { mode: 'camera', assetId, focusY: 0.4 }, takePlan: plan }, { createdBy });
  return { db, settings, item, contentId: item.id, version };
}

/** What `chatChange` is asked in every test: no AI key, no AI call, everything else from the fixture. */
export const say = (f, text, extra = {}) => chatChange({ db: f.db, secrets: noKey, settings: f.settings, contentId: f.contentId, asked: askedFor(f), text, call: noAi, ...extra });
/** What the route keeps with his order. */
const askedFor = (f) => ({ ...askedNow(f.db, f.settings ?? settingsFor(f.db), f.contentId), draftRev: draftAsIs(f.db, f.contentId)?.rev ?? 0 });

/** Everything the chat must leave alone when it only edits the draft or asks for suggestions. */
export function tally(db, contentId) {
  const n = (sql, ...p) => db.get(sql, ...p).n;
  return {
    versions: n('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId),
    renders: n('SELECT COUNT(*) AS n FROM renders WHERE content_id = ?', contentId),
    renderJobs: n("SELECT COUNT(*) AS n FROM jobs WHERE type IN ('content.render', 'content.preview', 'takes.join')"),
    proposeJobs: n("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.edit_propose'"),
    state: db.get('SELECT state, current_version_id, approved_version_id FROM content_items WHERE id = ?', contentId),
  };
}

export const draftOf = (f) => getEditorDraft(f.db, f.contentId);
export const sceneOf = (draft, id) => draft.project.package.scenes.find((s) => s.id === id);
