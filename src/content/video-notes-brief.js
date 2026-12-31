// The one brief for whoever makes the next version (Claude or Codex, outside the app): every open note with its second, the sentence
// said then, the video file and the version. Read by the Copy button on Check and by scripts/video-notes.mjs, so both say the same.
// It only reads (get / all), so a read-only database is enough.
import fs from 'node:fs';
import path from 'node:path';
import { stamp } from '../../public/v5/features/review/video-notes.model.js'; // pure: the screen's own 0:23
import { activeApproval, getItem } from './store.js';
import { openNotes, videoOnCheck } from './video-notes.js';

/** Where the note's video is: its full path, or with `relativeTo` (the phone) the path inside the app's data folder. */
function videoOf(db, note, relativeTo) {
  const row = db.get('SELECT video_path, duration_s FROM renders WHERE id = ?', note.renderId);
  const file = row?.video_path && fs.existsSync(row.video_path) ? row.video_path : null;
  return {
    video: file && relativeTo ? path.relative(relativeTo, file).replaceAll('\\', '/') : file,
    length: row?.duration_s ?? null,
  };
}

const saidLine = (note) => {
  if (!note.said) return 'Said then: not known';
  const said = note.said.replace(/\s+/g, ' ');
  return note.saidHow === 'estimated' ? `Said about then (estimated): "${said}"` : `Said then: "${said}"`;
};

const fileLine = (note, inData) => {
  if (!note.video) return 'File: no longer on this computer';
  const length = note.length ? `${stamp(note.length)} long` : 'length not known';
  return `File: ${note.video} (${inData ? "in the app's data folder, " : ''}${length})`;
};

// The states the maker's import refuses: a new version cannot bring such a video back to Check.
const CLOSED = Object.freeze({ published: 'already posted', uploading: 'already posted', cancelled: 'put away' });

/** What the maker may do with the new video. Never a way round the owner's OK: a new version takes it back. */
function endOf(db, item) {
  if (Object.hasOwn(CLOSED, item.state)) return `This video ${item.state === 'cancelled' ? 'was' : 'is'} ${CLOSED[item.state]}. The repaired one is a new video: import it without a contentId.`;
  const into = `import it with contentId "${item.id}".`;
  const waits = db.get("SELECT 1 FROM posts WHERE content_id = ? AND state IN ('scheduled', 'held_for_review', 'uploading', 'publishing')", item.id);
  if (!waits && !activeApproval(db, item.id) && item.state !== 'approved' && item.state !== 'scheduled') return `When the new video is ready, send it back into this same video: ${into}`;
  return `The owner has approved this video. Ask them before you send a new one: it takes back their OK and cancels a planned post. After their yes, ${into}`;
}

function textOf({ contentId, title, notes }, inData, end) {
  const head = ['Notes for the maker', `Video: ${title} (id ${contentId})`];
  if (!notes.length) return [...head, 'No open notes.'].join('\n');
  const count = notes.length === 1 ? '1 open note' : `${notes.length} open notes`;
  const lines = notes.flatMap((note, i) => {
    const newGroup = i === 0 || notes[i - 1].version !== note.version || notes[i - 1].video !== note.video || notes[i - 1].current !== note.current;
    const which = note.current ? 'the video on Check now' : 'an earlier video: not yet marked Fixed or Still there';
    return [
      ...(newGroup ? ['', `Version ${note.version} (${which})`, fileLine(note, inData)] : []),
      '',
      `${i + 1}. At ${note.at} (${Number(note.second.toFixed(2))} s)`,
      `   Change: ${note.text.replaceAll('\n', '\n           ')}`,
      `   ${saidLine(note)}`,
    ];
  });
  return [...head, `${count}. Each time is counted in the file named above it.`, ...lines, '', end].join('\n');
}

/** { contentId, title, version, open, notes, text } */
export function notesBrief(db, contentId, { relativeTo = null } = {}) {
  const item = getItem(db, contentId);
  const version = db.get('SELECT version_no FROM content_versions WHERE id = ?', item.current_version_id)?.version_no ?? null;
  const now = videoOnCheck(db, contentId)?.id;
  const notes = openNotes(db, contentId).map((n) => ({
    id: n.id, second: n.second, at: stamp(n.second), text: n.text, said: n.said, saidHow: n.saidHow,
    version: n.versionNo, current: n.renderId === now, ...videoOf(db, n, relativeTo),
  }));
  const data = { contentId, title: item.title, version, open: notes.length, notes };
  return { ...data, text: textOf(data, Boolean(relativeTo), endOf(db, item)) };
}
