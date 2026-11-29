// The table the fixtures were written for: DEFAULT_CONFIG with the Examiner and challenges on. New tables start
// with both off (playtest 2026-11-18), but most fixtures exercise every optional rule, so they opt back in here.
import { DEFAULT_CONFIG, type GameConfig } from '../../src/shared/protocol.js';
export const FIXTURE_CONFIG: Readonly<GameConfig> = Object.freeze({
  ...DEFAULT_CONFIG,
  enableExaminer: true,
  challenges: true,
  aiModels: [] as string[],
});
