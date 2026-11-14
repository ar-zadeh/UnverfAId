// Runtime selection between the scripted and the live AI (build/05 section 2.1). Given the
// provider settings, this builds the room runtime's options: the lobby model list, the Brain
// factory, the Narrator, the personalities and the ice breaker pool. Mock settings produce the
// scripted MockBrain with simulated latency, fresh personas, MockModerator and built-in
// questions. The capacity wrappers are applied by the Runtime, not here.

import { personaSource } from './agents/personality.js';
import { createBrainFactory } from './agents/brain.js';
import type { FetchLike } from './chat-client.js';
import { createSystemClock, systemRandom } from './clock.js';
import { aiModelOptions, defaultAiModelId, type LlmSettings } from './config.js';
import { createIcebreakers } from './icebreaker.js';
import { createModerator } from './moderator.js';
import { createQuestionHistory } from './questions.js';
import type { RuntimeOptions, RuntimeServices } from './runtime.js';
import type { Clock } from './services.js';

export interface LlmWiringDeps {
  clock?: Clock;
  /** Randomness for per-seat streams and question topics. */
  rng?: () => number;
  /** Tests only: replaces global fetch. */
  fetch?: FetchLike;
  log?: (line: string) => void;
}

/** The Runtime options for these settings. Pass them to `new Runtime(...)`. */
export function buildLlmRuntimeOptions(settings: LlmSettings, deps: LlmWiringDeps = {}): RuntimeOptions {
  const clock = deps.clock ?? createSystemClock();
  const rng = deps.rng ?? systemRandom();
  const log = deps.log ?? (() => undefined);
  const history = createQuestionHistory();
  const net = deps.fetch === undefined ? {} : { fetch: deps.fetch };

  // The preselected model comes first because the room falls back to the first listed option.
  const options = aiModelOptions(settings);
  const preferred = defaultAiModelId(settings);
  const models = [
    ...options.filter((option) => option.id === preferred),
    ...options.filter((option) => option.id !== preferred),
  ];

  const services: RuntimeServices = {
    brainFactory: createBrainFactory(settings, rng, log, { clock, ...net }),
    personas: personaSource,
  };
  if (settings.moderator !== 'mock') {
    services.moderator = createModerator(settings, { clock, log, ...net });
    services.screeningTimeoutMs = settings.moderatorTimeoutMs;
  }
  const questions = createIcebreakers(settings, { clock, rng, history, log, ...net });
  if (questions !== undefined) {
    services.questions = questions;
    services.bindModelCapacity = (slots) => questions.useCapacity(slots);
    services.dispose = () => {
      questions.close();
    };
  }
  return { clock, gameRandom: rng, llmMode: settings.llmMode, models, services, history, log };
}
