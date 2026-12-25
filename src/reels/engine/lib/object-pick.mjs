// object-pick.mjs - E1: which real 3D object a spoken line is about. The app's old shot showed the longest short word of the line as 3D letters (a random verb);
// this picks one of the CC0 models in assets/models-cc0 by MEANING: each object has a list of English and Hinglish keywords (whole words; "stem*" = any word that starts so).
// The object with the most distinct keywords in the line wins; a tie goes to the keyword that comes first in the line, then to the table order. No keyword = null (no object, never a guess).
// Pure and deterministic: no Date, no random, no file reads. The table is checked against the model folders by test/object-pick.test.mjs.
const TABLE = Object.freeze({
  classic_laptop: ['computer', 'laptop', 'pc', 'software', 'app', 'apps', 'code', 'coding', 'program*', 'bug', 'bugs', 'update*', 'upgrade*', 'install*', 'chrome', 'browser', 'website', 'windows', 'chatgpt'],
  alarm_clock_01: ['time', 'deadline', 'minute', 'minutes', 'second', 'seconds', 'hour', 'hours', 'ghanta', 'ghante', 'samay', 'waqt', 'jaldi', 'fast', 'slow', 'speed', 'tez', 'dheere', 'late', 'der', 'wait', 'schedule', 'reminder', 'urgent'],
  vintage_video_camera: ['video', 'videos', 'reel', 'reels', 'film', 'shoot', 'shooting', 'record', 'recording', 'camera', 'youtube', 'creator', 'vlog'],
  filmstrip_projector_8mm: ['demo', 'present', 'presentation', 'slide', 'slides', 'story', 'movie', 'cinema', 'screening', 'project', 'preview'],
  security_camera_01: ['privacy', 'surveillance', 'spy', 'spying', 'tracking', 'tracked', 'track', 'monitor', 'monitoring', 'cctv', 'watching', 'nigrani', 'logs', 'observability', 'audit'],
  lightbulb_led: ['idea', 'ideas', 'tip', 'tips', 'trick', 'tricks', 'insight', 'smart', 'learn', 'seekho', 'samajh', 'concept', 'solution', 'hack', 'tarika', 'sochna'],
  kite_shield: ['protect*', 'protection', 'defence', 'defense', 'secure', 'security', 'safe', 'safety', 'hacker', 'hackers', 'firewall', 'antivirus', 'malware', 'virus', 'surakshit', 'suraksha', 'shield', 'password', 'passwords', '2fa'],
  television_02: ['news', 'ad', 'ads', 'advert', 'advertisement', 'tv', 'television', 'media', 'channel', 'headline', 'headlines', 'breaking'],
  Megaphone_01: ['launch*', 'announce*', 'announcement', 'viral', 'marketing', 'notification', 'notifications', 'broadcast', 'promote', 'promotion', 'campaign', 'shout', 'awaaz'],
  metal_tool_chest: ['tool', 'tools', 'toolbox', 'fix', 'fixes', 'repair', 'build', 'devops', 'setup', 'utility', 'utilities', 'workshop', 'sudharo', 'theek'],
  seadogs_compass: ['roadmap', 'direction', 'path', 'raasta', 'rasta', 'guide', 'navigate', 'navigation', 'strategy', 'plan', 'lost', 'journey', 'north', 'disha', 'map'],
  cardboard_box_01: ['package', 'packages', 'parcel', 'delivery', 'deliver', 'ship', 'shipping', 'deploy', 'deployed', 'deployment', 'release', 'container', 'containers', 'docker', 'order', 'orders', 'courier'],
  CashRegister_01: ['bill', 'bills', 'billing', 'price', 'prices', 'payment', 'payments', 'pay', 'cost', 'costly', 'money', 'paise', 'paisa', 'rupees', 'rupee', 'sale', 'sales', 'invoice', 'gst', 'discount', 'refund', 'cashback', 'shop', 'store'],
  fire_alarm: ['outage', 'down', 'crash', 'crashed', 'incident', 'emergency', 'alert', 'alerts', 'warning', 'fail', 'failed', 'failure', 'breach', 'error', 'errors', 'danger', 'khatra', 'alarm', 'broken'],
  mousetrap: ['scam', 'scams', 'phishing', 'trap', 'bait', 'fraud', 'fake', 'cheat', 'dhokha', 'link', 'click', 'clickbait', 'catch', 'lure', 'spam'],
  binder_notebook: ['note', 'notes', 'document', 'documents', 'doc', 'docs', 'file', 'files', 'pdf', 'report', 'reports', 'resume', 'cv', 'paper', 'form', 'records', 'notebook', 'folder', 'checklist'],
});

export const OBJECT_IDS = Object.freeze(Object.keys(TABLE));
const ORDER = new Map(OBJECT_IDS.map((id, i) => [id, i]));

// stem entries ("update*") become a prefix test, plain entries an exact test
const RULES = OBJECT_IDS.map((id) => ({ id, exact: new Set(TABLE[id].filter((w) => !w.endsWith('*'))), stems: TABLE[id].filter((w) => w.endsWith('*')).map((w) => w.slice(0, -1)) }));
const hits = (rule, word) => rule.exact.has(word) || rule.stems.some((s) => word.startsWith(s));

/** the object a line is about: { id, score, matched (the line's words that matched, in line order), at (index of the first one) } or null when no keyword of any object is in the line.
 *  exclude = object ids a reel already used (the next best meaning is taken, or null). */
export function pickObject(line, { exclude = [] } = {}) {
  if (typeof line !== 'string') return null;
  const words = line.toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:[-'\u2019][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
  const skip = new Set(exclude);
  let best = null;
  for (const rule of RULES) {
    if (skip.has(rule.id)) continue;
    const matched = []; let at = -1;
    words.forEach((w, i) => { if (hits(rule, w) && !matched.includes(w)) { matched.push(w); if (at < 0) at = i; } });
    if (!matched.length) continue;
    const cand = { id: rule.id, score: matched.length, matched, at };
    if (!best || cand.score > best.score || (cand.score === best.score && (cand.at < best.at || (cand.at === best.at && ORDER.get(cand.id) < ORDER.get(best.id))))) best = cand;
  }
  return best;
}

/** a one-line reason for a log or a review sheet */
export const explainPick = (p) => (p ? `${p.id}: the line says ${p.matched.map((w) => `"${w}"`).join(', ')}` : 'no object: no keyword of any object is in the line');
