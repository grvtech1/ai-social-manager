// Zod schema for settings.risoReels (PLAN §4.4).
// Added to src/core/settings.js beside engineReelsSchema.
// Local-only paths (risoWorkDir etc.) are in data/local-tools.json only
// and are never accepted over HTTP (they are added to LOCAL_ONLY_SETTINGS).
import { z } from 'zod';

export const risoReelsSchema = z.object({
  /** Master switch. All /api/riso/* routes answer 409 when false. */
  enabled: z.boolean().default(false),
  /** Number of Playwright browsers for rendering: 1 (safe) or 3 (fast). 2 caused blank frames (Ep.3). */
  renderWorkers: z.union([z.literal(1), z.literal(3)]).default(3),
  /** Minimum free MB on the render drive before starting a render job. */
  minFreeDiskMB: z.number().int().min(500).default(1500),
  /** Minimum free committed-memory MB before starting a render job. */
  minFreeMemoryMB: z.number().int().min(500).default(4000),
  /** Maximum simultaneous Kaggle voice runs across both voice tables. */
  maxKaggleVoiceRuns: z.number().int().min(1).max(2).default(2),
  /** Seeds sent to the voice kernel per line (8 raw takes). */
  defaultSeeds: z.array(z.number().int().min(0)).min(1).max(16).default([7, 21, 42, 3, 11, 99, 5, 63]),
  /** Maximum minutes a voice Kaggle run is allowed before it is considered stalled. */
  voiceRunMinutes: z.number().int().min(10).max(360).default(150),
  /** How many unfiled rendered videos to keep (oldest over this limit is deleted). */
  keepUnfiledRenders: z.number().int().min(0).max(5).default(1),
  /** How many still sheets per episode to keep. */
  keepStillSheets: z.number().int().min(1).max(10).default(2),
}).default({
  enabled: false,
  renderWorkers: 3,
  minFreeDiskMB: 1500,
  minFreeMemoryMB: 4000,
  maxKaggleVoiceRuns: 2,
  defaultSeeds: [7, 21, 42, 3, 11, 99, 5, 63],
  voiceRunMinutes: 150,
  keepUnfiledRenders: 1,
  keepStillSheets: 2,
});
