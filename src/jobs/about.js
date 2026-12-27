// What a job is about: the video, the picture post or the paper reel it works for, so that the list of jobs can say "Make the video: <title>" and not only
// what kind of work it is. A job names it by one of a few ids in its payload (the video itself, or a run, a render, a post or an episode that belongs to one).
// Reads only. A job about nothing in particular (a backup, the morning plan), or about something that is gone, has null.
const BY_CONTENT = 'SELECT id AS contentId, title FROM content_items WHERE id = ?';
const VIA = (table) => `SELECT c.id AS contentId, c.title FROM ${table} t JOIN content_items c ON c.id = t.content_id WHERE t.id = ?`;
const EPISODE = 'SELECT content_id AS contentId, title FROM riso_episodes WHERE id = ?';

/** [the start of a job's type ('' = any), the id in its payload, the question]: the first that fits decides. */
const WAYS = Object.freeze([
  ['', 'contentId', BY_CONTENT],
  ['imagepost.', 'postId', 'SELECT NULL AS contentId, title FROM image_posts WHERE id = ?'],
  ['', 'postId', VIA('posts')],
  ['aiclips.', 'runId', VIA('ai_clip_runs')],
  ['voice.', 'runId', VIA('voice_runs')],
  ['riso.voice.', 'runId', 'SELECT e.content_id AS contentId, e.title FROM riso_voice_runs r JOIN riso_episodes e ON e.id = r.episode_id WHERE r.id = ?'],
  ['riso.', 'episodeId', EPISODE],
  ['', 'renderId', VIA('renders')],
]);

/** The jobs as given, each with `about`: { contentId, title } or null. A thing that many jobs work for is asked for once. */
export function withAbout(db, jobs) {
  const known = new Map();
  const ask = (sql, id) => {
    const key = `${sql}|${id}`;
    if (!known.has(key)) known.set(key, db.get(sql, id) ?? null);
    return known.get(key);
  };
  return jobs.map((job) => {
    const way = WAYS.find(([start, key]) => job.type.startsWith(start) && typeof job.payload?.[key] === 'string');
    const found = way ? ask(way[2], job.payload[way[1]]) : null;
    return { ...job, about: found ? { contentId: found.contentId ?? null, title: found.title } : null };
  });
}
