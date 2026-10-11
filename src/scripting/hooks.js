// Small hook-template library derived from competitor teardown (see knowledge/reference-analysis.md).
// Used as writing hints in the AI system prompt only — never shown to the creator directly.
// These patterns resonate with Indian audiences because they open with either a direct personal
// stake ("aapka X risk mein") or a conversational question the audience already has in their head.

/**
 * Hook-pattern templates. Each entry has:
 *   pattern  – the opening formula (shown to the AI writer as a structural hint)
 *   angle    – the hook angle it naturally creates
 *   example  – one concrete Hinglish or English example
 */
export const HOOK_TEMPLATES = [
  {
    pattern: 'Please don\'t …',
    angle: 'mistake',
    example: 'Please don\'t share this screenshot without blurring your name.',
  },
  {
    pattern: 'Why …?',
    angle: 'question',
    example: 'Why does your phone slow down after every update?',
  },
  {
    pattern: 'Aapka X risk mein hai …',
    angle: 'outcome',
    example: 'Aapka data risk mein hai — ye ek setting abhi off karo.',
  },
  {
    pattern: 'Kya aapko pata hai …?',
    angle: 'question',
    example: 'Kya aapko pata hai ke AI ne aapka jawaab pehle se decide kar liya?',
  },
  {
    pattern: 'Ye galti mat karna …',
    angle: 'mistake',
    example: 'Ye galti mat karna — ye setting by default on hai aur aapko pata bhi nahi.',
  },
];

/**
 * A short block of hook-pattern examples to include in the AI prompt.
 * The AI uses these as inspiration, not as forced templates.
 */
export function hookTemplateHint() {
  const lines = HOOK_TEMPLATES.map(
    (t) => `- Pattern "${t.pattern}" (${t.angle} angle) — e.g. "${t.example}"`,
  ).join('\n');
  return `HOOK PATTERNS that work for Indian short-video audiences (use as inspiration, not as required templates):\n${lines}`;
}
