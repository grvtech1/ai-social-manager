// Observable planning gaps, not a score for taste, realism, retention or views.
// Runs on the current saved choices, including manual changes after storyboard generation.
const words = (s) => String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const CARDS = new Set(['big', 'rules', 'timeline', 'access', 'end', 'quote']);

export function productionNotes(pkg, { wordsPerSecond = 2.6 } = {}) {
  const rate = Number.isFinite(wordsPerSecond) && wordsPerSecond > 0 ? wordsPerSecond : 2.6;
  const notes = [];
  const add = (id, sceneIds, message) => notes.push({ id, sceneIds, status: 'needs-review', message });
  const points = (pkg.scenes ?? []).map((s) => {
    const own = s.visual?.type === 'media' || s.broll?.kind === 'recording';
    const kind = own ? 'own' : s.broll?.kind === 'motion' ? s.broll.motion?.type : s.broll?.kind ?? 'face';
    const motion = s.broll?.kind === 'motion' ? s.broll.motion : null;
    const texts = motion ? [motion.text, motion.title, motion.question, motion.value,
      ...(motion.items ?? []).flatMap((x) => [x.text, x.label]), ...(motion.events ?? []).map((x) => x.what)].filter(Boolean) : [];
    return { scene: s, kind, texts, seconds: words(s.narration).length / rate };
  });
  let run = [];
  const flush = () => {
    if (run.length >= 3) add('visual.repeated-cards', run.map((p) => p.scene.id), `${run.length} consecutive points use text or diagram cards. Replace a point with a real screen action, relevant source footage, or a literal labelled illustration; movement alone does not make a card realistic.`);
    run = [];
  };
  for (const p of points) {
    if (CARDS.has(p.kind)) run.push(p); else flush();
    const shown = words(p.texts.join(' '));
    const spoken = new Set(words(p.scene.narration));
    if (shown.length >= 8 && shown.filter((w) => spoken.has(w)).length / shown.length >= 0.85) {
      add('visual.repeats-narration', [p.scene.id], 'Most graphic text repeats the narration. Show the actual action, a comparison, a source highlight or one short keyword instead.');
    }
    if (shown.length > 10 && shown.length / Math.max(0.1, p.seconds) > 3) {
      add('visual.reading-load', [p.scene.id], 'This card has more than three words per estimated second while the viewer listens. Shorten the graphic or use a readable full-screen cutaway.');
    }
    if (p.scene.role === 'demo' && !['own', 'page'].includes(p.kind)) {
      add('visual.demo-needs-screen', [p.scene.id], 'A demo needs the real screen or page. An animated card or generated clip does not demonstrate the result.');
    }
  }
  flush();
  if (pkg.presenter?.mode === 'none') {
    let elapsed = 0;
    let proofAt = null;
    for (const p of points) {
      if (['own', 'page'].includes(p.kind)) { proofAt = elapsed; break; }
      elapsed += p.seconds;
    }
    if (proofAt === null || proofAt > 12) add('visual.proof-late', points.slice(0, 2).map((p) => p.scene.id), proofAt === null
      ? 'No real screen or source page is selected. For a factual explainer, show visible evidence early; label any reconstruction as illustrative.'
      : `The first real screen or page arrives after about ${Math.round(proofAt)} seconds. Bring a concrete incident or result forward before explaining terminology.`);
  }
  return { basis: 'saved plan and estimated speech duration; rendered motion and viewer appeal are not measured', notes };
}
