// A stand-in for the two routes behind Cancel video and Reject, in memory, with the server's own transition table
// (src/content/states.js) and the rules of src/content/store.js reject / cancelItem. Synthetic data only.
import { canTransition } from '../src/content/states.js';

class Refused extends Error {
  constructor(message, hint = '', status = 409) { super(message); this.status = status; this.hint = hint; }
}

export const ID = 'vid-9';
const WAITING = ['pending', 'scheduled', 'missed'];

export const detailOf = ({ state = 'review_required', posts = [], version = true, approvals = [] } = {}) => ({
  item: { id: ID, state, title: 'Synthetic video', current_version_id: version ? 'v2' : null },
  version: version ? { id: 'v2', version_no: 3 } : null,
  render: { id: 'r1', status: 'succeeded' },
  qc: { id: 'qc1', render_id: 'r1', result: 'warn', checks: [{ id: 'creator.visuals', status: 'manual' }, { id: 'captions.fit', status: 'warn' }] },
  qcOverridable: [], qcAccept: { renderId: 'r1', acceptable: [], hard: [] },
  urls: { video: '/files/renders/demo/video.mp4' }, approvals, posts,
});

/** control: lost = the write never arrives; dropAnswer = done but no answer; refuse = an Error to throw; readDown = reading fails; slow = a promise. */
export function standIn(start = {}) {
  let detail = detailOf(start); // what the server has
  let seen = detail; // what the page last read
  const calls = [];
  const control = { lost: false, dropAnswer: false, refuse: null, readDown: false, slow: null, jobs: [], jobsDown: false };
  const jobReads = [];
  const noAnswer = () => Object.assign(new Error('Failed to fetch'), { status: 0 });

  const move = (to) => {
    const from = detail.item.state;
    if (from !== to && !canTransition(from, to)) throw new Refused(`Cannot move content from "${from}" to "${to}"`, 'Refresh the page.');
    const posts = detail.posts.map((p) => (WAITING.includes(p.state) ? { ...p, state: 'cancelled' } : p));
    detail = { ...detail, item: { ...detail.item, state: to }, posts };
  };

  async function api(method, path, body) {
    const jobs = method === 'GET' && /^\/api\/jobs\?status=(\w+)$/.exec(path);
    if (jobs) {
      jobReads.push(path);
      if (control.jobsDown) throw noAnswer();
      return control.jobs.filter((j) => j.status === jobs[1]);
    }
    calls.push({ method, path, body });
    if (control.slow) await control.slow;
    if (control.lost) throw noAnswer();
    if (control.refuse) throw control.refuse;
    if (method === 'POST' && path === `/api/content/${ID}/reject`) {
      if (!String(body?.reason ?? '').trim()) throw new Refused('Give a reason so the next draft can improve', '', 422);
      move('rejected');
    } else if (method === 'POST' && path === `/api/content/${ID}/cancel`) move('cancelled');
    else throw new Refused(`No route ${method} ${path}`, '', 404);
    if (control.dropAnswer) throw noAnswer();
    return { ...detail.item };
  }

  return {
    api, calls, control, jobReads, Refused,
    detail: () => seen,
    set: (patch) => { detail = { ...detail, ...patch }; seen = detail; },
    read: async () => {
      calls.push({ method: 'GET', path: `/api/content/${ID}` });
      if (control.readDown) throw noAnswer();
      seen = detail;
    },
    writes: () => calls.filter((c) => c.method !== 'GET'),
  };
}
