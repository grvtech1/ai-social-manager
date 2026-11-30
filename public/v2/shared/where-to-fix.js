// Phase 5: maps v1 page names in server hint text to v2 destinations.
// whereToFix(text) -> frozen { text, href } where known v1 page names (Setup → X, Operations page) are replaced
// by their v2 path in plain words, and href is the v2 hash of the first replacement found (null when none).
// Pure: no DOM, no network. Never mutates input. Used by publish-sheet.js and reschedule.dialog.js to show
// server hints as links instead of plain text that names pages v2 does not have.
//
// V1 page name → v2 section (from public/v2/strings/en.js command.settingsNames and en.settings.js):
//   accounts = 'Accounts', brand = 'Brand and look', voice = 'Voice and video',
//   ai = 'AI and keys', rules = 'Publishing rules', system = 'System'
// AI sub-tabs: ai = 'AI', secrets = 'Keys'
// Brand sub-tabs: creator = 'Brand', presenter = 'Presenter'

// Each entry: { re (global regex), to (replacement text), href (v2 hash, null = no link) }.
// Order matters: more-specific patterns first (Secrets before AI).
const MAPPINGS = Object.freeze([
  // Setup → Secrets (and "Secret" without trailing s)
  { re: /\bSetup\s*→\s*Secrets?\b/g, to: 'Settings › AI and keys › Keys', href: '#/settings/ai?tab=secrets' },
  // Setup → AI (keep after Secrets so "Setup → AI" does not match the beginning of "Setup → AI → ...")
  { re: /\bSetup\s*→\s*AI\b/g, to: 'Settings › AI and keys', href: '#/settings/ai' },
  // Setup → Advanced (also "Advance", the final d is optional)
  { re: /\bSetup\s*→\s*Advanced?\b/g, to: 'Settings › System', href: '#/settings/system' },
  // Setup → Cloud (Kaggle/cloud settings)
  { re: /\bSetup\s*→\s*Cloud\b/g, to: 'Settings › System', href: '#/settings/system' },
  // Setup → Backup
  { re: /\bSetup\s*→\s*Backup\b/g, to: 'Settings › System', href: '#/settings/system' },
  // Setup → research (lowercase in src)
  { re: /\bSetup\s*→\s*research\b/g, to: 'Settings › System', href: '#/settings/system' },
  // Setup → Budget (AI spending)
  { re: /\bSetup\s*→\s*Budget\b/g, to: 'Settings › AI and keys', href: '#/settings/ai' },
  // Setup → aiEdit
  { re: /\bSetup\s*→\s*aiEdit\b/g, to: 'Settings › AI and keys', href: '#/settings/ai' },
  // Setup → Presenter (brand section, presenter tab)
  { re: /\bSetup\s*→\s*Presenter\b/g, to: 'Settings › Brand and look › Presenter', href: '#/settings/brand?tab=presenter' },
  // Setup → Creator (brand section)
  { re: /\bSetup\s*→\s*Creator\b/g, to: 'Settings › Brand and look', href: '#/settings/brand' },
  // Setup → Voice or Voic (voice and video section)
  { re: /\bSetup\s*→\s*Voice?\b/g, to: 'Settings › Voice and video', href: '#/settings/voice' },
  // Setup → production (voice and video)
  { re: /\bSetup\s*→\s*production\b/g, to: 'Settings › Voice and video', href: '#/settings/voice' },
  // Setup → caption (voice section, captions tab)
  { re: /\bSetup\s*→\s*caption\b/g, to: 'Settings › Voice and video › Captions', href: '#/settings/voice?tab=captions' },
  // Setup → Publishing
  { re: /\bSetup\s*→\s*Publishing\b/g, to: 'Settings › Publishing rules', href: '#/settings/rules' },
  // Setup → notifications / Phone / Screen (all accounts section)
  { re: /\bSetup\s*→\s*(?:notifications|Phone|Screen)\b/g, to: 'Settings › Accounts', href: '#/settings/accounts' },
  // "Operations →" (page name as breadcrumb prefix, capital O) → "Automations:"
  { re: /\bOperations\s*→\s*/g, to: 'Automations: ', href: '#/automations' },
  // "Open Operations" (page name after "Open") → "open Automations"
  { re: /\bOpen Operations\b/g, to: 'open Automations', href: '#/automations' },
]);

/**
 * Maps v1 page names in `text` to their v2 destinations.
 * Returns a frozen { text, href } where `text` has known v1 names replaced by v2 plain words,
 * and `href` is the v2 hash of the first replacement found, or null when none.
 * Never mutates input.
 */
export function whereToFix(raw) {
  const text = typeof raw === 'string' ? raw : String(raw ?? '');
  let result = text;
  let href = null;
  let place = null; // the exact v2 words written for the first mapping found: the link label
  for (const { re, to, href: h } of MAPPINGS) {
    re.lastIndex = 0; // reset stateful global regex before each use
    const replaced = result.replace(re, to);
    if (replaced !== result) {
      if (href === null) { href = h; place = to.trim(); }
      result = replaced;
    }
  }
  return Object.freeze({ text: result, href, place });
}

/** Splits a mapped hint into the text before the v2 place, the place itself (the link label) and the rest; null when nothing was mapped. */
export function hintParts(mapped) {
  if (!mapped?.href || !mapped.place) return null;
  const i = mapped.text.indexOf(mapped.place);
  if (i < 0) return null;
  return Object.freeze({ before: mapped.text.slice(0, i), link: mapped.place, after: mapped.text.slice(i + mapped.place.length) });
}
