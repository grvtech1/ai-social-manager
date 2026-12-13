// His per-video sound level trims (editSettings.mix), in dB on top of each track's level as made (0 = as made).
// No imports: the package schema, the editor command and the render's sound graph all read this one range.
export const MIX_RANGE = Object.freeze({ voice: Object.freeze({ min: -6, max: 6 }), music: Object.freeze({ min: -24, max: 6 }), sfx: Object.freeze({ min: -24, max: 6 }) });
