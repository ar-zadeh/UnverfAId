// The real AI seats (build/05 sections 1 to 5, 12). `StructuredBrain` turns each game decision
// into one strict-JSON model request and validates the answer; `ChatBrain` (xAI, OpenRouter) and
// `ClaudeBrain` (Anthropic) supply the transport. `createBrainFactory` picks the transport for the
// lobby model each seat was given. Every method resolves; a late, refused, malformed or failed
// answer becomes the documented fallback (silence, abstention, no pick). The capacity wrapper
// (src/server/capacity.ts) adds the shared request limit around these brains.

import { mulberry32 } from '../../shared/random.js';
import { normaliseTyping, type GameConfig } from '../../shared/protocol.js';
import { AnthropicClient } from '../anthropic-client.js';
import { ChatClient, type FetchLike, type ReasoningStyle } from '../chat-client.js';
import { createSystemClock } from '../clock.js';
import {
  OPENROUTER_MODELS,
  aiModelOptions,
  defaultAiModelId,
  type LlmSettings,
} from '../config.js';
import { mentions } from '../logic.js';
import type { Clock } from '../services.js';
import {
  DECISION_JSON_SCHEMAS,
  DECISION_SCHEMAS,
  matchCandidateName,
  type BlackoutSignalContext,
  type Brain,
  type BrainFactory,
  type BrainIdentity,
  type CandidatesContext,
  type ChallengeContext,
  type ChooseContext,
  type DecisionName,
  type GrantContext,
  type ReactContext,
  type SpeakContext,
  type StatusVoteContext,
  type TableInfo,
} from './contract.js';
import { createMockBrainFactory } from './mock-brain.js';
import {
  accusePrompt,
  blackoutPrompt,
  challengePrompt,
  choosePrompt,
  grantPrompt,
  pickJob,
  reactPrompt,
  speakPrompt,
  statusVotePrompt,
  votePrompt,
  buildSystemPrompt,
  type PromptSeat,
  type TurnKind,
} from './prompts.js';
import { fitLength, typeOut } from './typing.js';
import type { z } from 'zod';

type Rng = () => number;

/** Output tokens for the quick decisions on every provider (build/05 section 2.3). */
export const QUICK_TOKENS = 400;
/** Most notes kept before the oldest are dropped, and the number kept after dropping. */
export const NOTES_KEEP = 12;
export const NOTES_LIMIT = 24;
/** A note is cut to this many characters so a model cannot grow its own prompt without bound. */
export const NOTE_MAX_CHARS = 600;
/**
 * An ice breaker answer fits its budget when it is at most this many code points shorter than the budget, so the
 * letters a typo can add (build/05 section 11) never push it over and make fitLength cut it mid-phrase.
 */
export const ICEBREAKER_FIT_MARGIN = 2;

/** One model request, independent of the provider. */
export interface DecisionRequest {
  system: string;
  prompt: string;
  schemaName: DecisionName;
  schema: Readonly<Record<string, unknown>>;
  maxTokens: number;
  /** Hard deadline for this request. The transport must give up by then. */
  budgetMs: number;
  signal: AbortSignal;
}

type Decision<N extends DecisionName> = z.infer<(typeof DECISION_SCHEMAS)[N]>;

/**
 * A Brain over any provider. Subclasses implement `ask` and return the parsed JSON object the
 * model wrote, or null when there is no usable answer. This class owns prompts, validation,
 * private notes, name matching, typing variation and the fallbacks.
 */
export abstract class StructuredBrain implements Brain {
  private readonly system: string;
  private readonly seat: PromptSeat;
  private readonly notes: string[] = [];

  constructor(
    protected readonly identity: BrainIdentity,
    protected readonly config: GameConfig,
    table: TableInfo,
    protected readonly rng: Rng,
    private readonly log: (line: string) => void = () => undefined,
    /** Output tokens for the full decisions (speech, accusations, blackout picks). */
    private readonly fullTokens = 1200,
  ) {
    this.system = buildSystemPrompt(identity, config, table);
    const notes = this.notes;
    this.seat = {
      codename: identity.codename,
      side: table.infiltratorSide,
      config,
      get notes(): readonly string[] {
        return notes;
      },
    };
  }

  protected abstract ask(request: DecisionRequest): Promise<Record<string, unknown> | null>;

  /** The last notes this seat kept, for tests and diagnostics. */
  recentNotes(): readonly string[] {
    return this.notes.slice(-NOTES_KEEP);
  }

  private remember(notes: string): void {
    const note = notes.trim().slice(0, NOTE_MAX_CHARS);
    if (note === '') {
      return;
    }
    this.notes.push(note);
    if (this.notes.length > NOTES_LIMIT) {
      this.notes.splice(0, this.notes.length - NOTES_KEEP);
    }
  }

  /**
   * Asks the model and validates the reply. Returns null for no answer: no time left, cancelled,
   * a transport failure, or a reply that does not match the schema. Notes are kept only for a
   * valid reply that arrived while the game was still waiting for it.
   */
  private async decide<N extends DecisionName>(
    name: N,
    prompt: string,
    maxTokens: number,
    budgetMs: number,
    signal: AbortSignal,
  ): Promise<Decision<N> | null> {
    if (signal.aborted || !(budgetMs > 0)) {
      return null;
    }
    let raw: Record<string, unknown> | null;
    try {
      raw = await this.ask({
        system: this.system,
        prompt,
        schemaName: name,
        schema: DECISION_JSON_SCHEMAS[name],
        maxTokens,
        budgetMs,
        signal,
      });
    } catch {
      this.log(`${this.identity.codename}: ${name} request failed`);
      return null;
    }
    if (raw === null || signal.aborted) {
      return null;
    }
    const parsed = DECISION_SCHEMAS[name].safeParse(raw);
    if (!parsed.success) {
      this.log(`${this.identity.codename}: ${name} reply did not match its schema`);
      return null;
    }
    const decision = parsed.data as Decision<N>;
    this.remember((decision as { notes: string }).notes);
    return decision;
  }

  // -------------------------------------------------------------------------

  async speak(ctx: SpeakContext, budgetMs: number): Promise<{ text: string | null }> {
    const kind: TurnKind =
      ctx.challenge !== undefined
        ? 'challenge'
        : ctx.icebreaker !== undefined
          ? 'icebreaker'
          : ctx.defending === true
            ? 'defence'
            : 'discussion';
    // Silence is rolled before any model call, and only on a normal turn (never a defence,
    // an ice breaker answer or a challenge answer).
    if (kind === 'discussion' && this.rng() < this.identity.persona.typing.silence) {
      return { text: null };
    }
    if (kind === 'icebreaker') {
      return this.answerIcebreaker(ctx, budgetMs);
    }
    const afterIcebreaker = kind === 'discussion' && ctx.day === 1 && this.config.icebreaker;
    const job = pickJob(kind, this.seat.side, afterIcebreaker, this.rng);
    const decision = await this.decide(
      'speak_turn',
      speakPrompt(this.seat, ctx, job),
      this.fullTokens,
      budgetMs,
      ctx.signal,
    );
    if (decision === null || decision.message.trim() === '') {
      return { text: null };
    }
    const names = [...ctx.living, this.identity.codename];
    const typed = typeOut(decision.message, this.identity.persona.typing, names, this.rng);
    const text = job.maxChars === undefined ? typed : fitLength(typed, Math.min(job.maxChars, ctx.maxChars));
    return { text: text === '' ? null : text };
  }

  /**
   * The ice breaker answer (build/19 section 4d). The first idea a model has is the one every AI gives, so the model
   * offers several answers and this seat picks one uniformly with its own rng. The first usable answer is still the
   * model's obvious one, so with 3 or more usable answers it is left out of the pick; with 1 or 2 every answer can be
   * picked. From that pool it prefers the answers that fit the budget (`ICEBREAKER_FIT_MARGIN`), because a model
   * sometimes writes an option longer than it was asked for and fitLength would cut it mid-phrase; with none that
   * fits it takes the shortest, the earliest on a tie. During the ice breaker every line in
   * `othersLines` is an earlier answer, so the length budget can follow them. The picked answer is typed out, fitted
   * to the budget and added to the notes. No usable answer is silence.
   */
  private async answerIcebreaker(ctx: SpeakContext, budgetMs: number): Promise<{ text: string | null }> {
    const earlier = (ctx.othersLines ?? []).map((line) => line.text);
    const job = pickJob('icebreaker', this.seat.side, false, this.rng, earlier, ctx.maxChars);
    const decision = await this.decide(
      'icebreaker_answers',
      speakPrompt(this.seat, ctx, job),
      this.fullTokens,
      budgetMs,
      ctx.signal,
    );
    if (decision === null) {
      return { text: null };
    }
    const answers = decision.answers.filter((answer) => answer.trim() !== '');
    if (answers.length === 0) {
      return { text: null };
    }
    const pool = answers.length >= 3 ? answers.slice(1) : answers;
    const budget = Math.min(job.maxChars ?? ctx.maxChars, ctx.maxChars);
    const answer = pickFitting(pool, budget, this.rng);
    const names = [...ctx.living, this.identity.codename];
    const typed = typeOut(answer, this.identity.persona.typing, names, this.rng);
    const text = fitLength(typed, budget);
    if (text === '') {
      return { text: null };
    }
    this.remember(`ice breaker: i answered ${text}`);
    return { text };
  }

  async accuse(ctx: CandidatesContext, budgetMs: number): Promise<string[]> {
    const options = this.others(ctx.candidates);
    if (options.length === 0) {
      return [];
    }
    const decision = await this.decide(
      'accusations',
      accusePrompt(this.seat, ctx, options),
      this.fullTokens,
      budgetMs,
      ctx.signal,
    );
    if (decision === null) {
      return [];
    }
    const marked = new Set<string>();
    for (const name of decision.accuse) {
      const match = matchCandidateName(name, options);
      if (match !== null) {
        marked.add(match);
      }
    }
    return [...marked];
  }

  async vote(ctx: CandidatesContext, budgetMs: number): Promise<string | null> {
    const options = this.others(ctx.candidates);
    if (options.length === 0) {
      return null;
    }
    const decision = await this.decide(
      'vote',
      votePrompt(this.seat, ctx, ctx.candidates, options),
      this.fullTokens,
      budgetMs,
      ctx.signal,
    );
    return decision === null ? null : matchCandidateName(decision.vote, options);
  }

  async statusVote(ctx: StatusVoteContext, budgetMs: number): Promise<boolean> {
    const decision = await this.decide(
      'status_vote',
      statusVotePrompt(this.seat, ctx),
      QUICK_TOKENS,
      budgetMs,
      ctx.signal,
    );
    return decision?.raise === true;
  }

  async blackoutSignal(ctx: BlackoutSignalContext, budgetMs: number): Promise<{ target: string | null }> {
    const options = this.others(ctx.candidates);
    if (options.length === 0) {
      return { target: null };
    }
    const decision = await this.decide(
      'blackout_target',
      blackoutPrompt(this.seat, ctx, options),
      this.fullTokens,
      budgetMs,
      ctx.signal,
    );
    return { target: decision === null ? null : matchCandidateName(decision.target, options) };
  }

  async choose(ctx: ChooseContext, budgetMs: number): Promise<string | null> {
    if (ctx.candidates.length === 0) {
      return null;
    }
    const decision = await this.decide(
      'blackout_target',
      choosePrompt(this.seat, ctx),
      this.fullTokens,
      budgetMs,
      ctx.signal,
    );
    // A Guardian may shield itself, so its own name is a valid choice here.
    return decision === null ? null : matchCandidateName(decision.target, ctx.candidates);
  }

  async react(ctx: ReactContext, budgetMs: number): Promise<{ kind: 'thumbs_up' | 'thumbs_down' } | null> {
    const decision = await this.decide('day_reaction', reactPrompt(this.seat, ctx), QUICK_TOKENS, budgetMs, ctx.signal);
    if (decision === null || decision.action === 'none') {
      return null;
    }
    return { kind: decision.action };
  }

  async challenge(ctx: ChallengeContext, budgetMs: number): Promise<boolean> {
    // An AI considers a challenge only when the message names it (cheap and natural).
    if (!this.config.challenges || !mentions(ctx.message, this.identity.codename)) {
      return false;
    }
    const decision = await this.decide(
      'challenge_request',
      challengePrompt(this.seat, ctx),
      QUICK_TOKENS,
      budgetMs,
      ctx.signal,
    );
    return decision?.action === 'challenge';
  }

  async grant(ctx: GrantContext, budgetMs: number): Promise<{ to: string | null } | null> {
    if (ctx.hands.length === 0) {
      return null;
    }
    const decision = await this.decide('challenge_grant', grantPrompt(this.seat, ctx), QUICK_TOKENS, budgetMs, ctx.signal);
    if (decision === null) {
      return null;
    }
    if (decision.give_floor_to.trim() === '') {
      return { to: null };
    }
    const match = matchCandidateName(decision.give_floor_to, ctx.hands);
    // A name that is not a raised hand is no answer, so the default rule applies.
    return match === null ? null : { to: match };
  }

  /** Candidates without this seat itself. */
  private others(candidates: readonly string[]): string[] {
    return candidates.filter((name) => name !== this.identity.codename);
  }
}

/** The length of an answer as the table would see it: code points after normaliseTyping and collapsing whitespace. */
function shownLength(answer: string): number {
  return Array.from(normaliseTyping(answer).replace(/\s+/gu, ' ').trim()).length;
}

/**
 * Picks an ice breaker answer from a non-empty pool (build/19 section 4d): uniformly among the answers that fit
 * `budget` with `ICEBREAKER_FIT_MARGIN` to spare, or, when none fits, the shortest, the earliest on a tie.
 */
export function pickFitting(pool: readonly string[], budget: number, rng: Rng): string {
  const fitting = pool.filter((answer) => shownLength(answer) <= budget - ICEBREAKER_FIT_MARGIN);
  if (fitting.length > 0) {
    return fitting[Math.min(fitting.length - 1, Math.floor(rng() * fitting.length))] as string;
  }
  let shortest = pool[0] as string;
  for (const answer of pool) {
    if (shownLength(answer) < shownLength(shortest)) {
      shortest = answer;
    }
  }
  return shortest;
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

/** xAI and OpenRouter through an OpenAI-compatible chat-completions client. */
export class ChatBrain extends StructuredBrain {
  constructor(
    identity: BrainIdentity,
    config: GameConfig,
    table: TableInfo,
    rng: Rng,
    private readonly client: ChatClient,
    private readonly model: string,
    maxTokens: number,
    log?: (line: string) => void,
  ) {
    super(identity, config, table, rng, log, maxTokens);
  }

  protected ask(request: DecisionRequest): Promise<Record<string, unknown> | null> {
    return this.client.completeJson({
      model: this.model,
      system: request.system,
      prompt: request.prompt,
      maxTokens: request.maxTokens,
      schemaName: request.schemaName,
      schema: request.schema,
      timeoutMs: request.budgetMs,
      signal: request.signal,
    });
  }
}

/** Claude through the Anthropic Messages API. */
export class ClaudeBrain extends StructuredBrain {
  constructor(
    identity: BrainIdentity,
    config: GameConfig,
    table: TableInfo,
    rng: Rng,
    private readonly client: AnthropicClient,
    private readonly model: string,
    private readonly effort: string,
    log?: (line: string) => void,
  ) {
    super(identity, config, table, rng, log, 6000);
  }

  protected ask(request: DecisionRequest): Promise<Record<string, unknown> | null> {
    return this.client.completeJson({
      model: this.model,
      system: request.system,
      prompt: request.prompt,
      maxTokens: request.maxTokens,
      effort: this.effort,
      schema: request.schema,
      timeoutMs: request.budgetMs,
      signal: request.signal,
    });
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export interface BrainFactoryDeps {
  clock?: Clock;
  fetch?: FetchLike;
}

/** Splits a lobby id such as `openrouter:openai/gpt-6-luna` into its provider and model. */
export function parseModelId(id: string): { provider: 'grok' | 'openrouter' | 'claude'; model: string } | null {
  const colon = id.indexOf(':');
  if (colon <= 0) {
    return null;
  }
  const provider = id.slice(0, colon);
  const model = id.slice(colon + 1);
  if ((provider === 'grok' || provider === 'openrouter' || provider === 'claude') && model !== '') {
    return { provider, model };
  }
  return null;
}

/**
 * Builds the BrainFactory (build/05 section 2.3). Each seat gets the picked lobby option, or the
 * default option, and its own random stream seeded from `rng`. With no options at all it returns
 * the scripted MockBrain. Chat clients are shared per provider, reasoning style and effort, and
 * every Claude seat shares one Anthropic client.
 */
export function createBrainFactory(
  settings: LlmSettings,
  rng: Rng,
  log: (line: string) => void = () => undefined,
  deps: BrainFactoryDeps = {},
): BrainFactory {
  const clock = deps.clock ?? createSystemClock();
  const options = aiModelOptions(settings);
  const fallbackId = defaultAiModelId(settings);
  const chatClients = new Map<string, ChatClient>();
  let anthropic: AnthropicClient | undefined;

  const chatClient = (provider: 'grok' | 'openrouter', style: ReasoningStyle): ChatClient => {
    const key = `${provider}|${style}`;
    let client = chatClients.get(key);
    if (client === undefined) {
      const keyValue = provider === 'grok' ? settings.xaiKey : settings.openrouterKey;
      client = new ChatClient({
        baseUrl: provider === 'grok' ? settings.xaiBaseUrl : settings.openrouterBaseUrl,
        apiKey: keyValue ?? '',
        label: provider === 'grok' ? 'xAI' : 'OpenRouter',
        reasoning: style,
        effort: style === 'none' ? null : 'low',
        requireParameters: provider === 'openrouter',
        clock,
        ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
        log,
      });
      chatClients.set(key, client);
    }
    return client;
  };

  return (identity, config, table, model) => {
    const seatRng = mulberry32(Math.floor(rng() * 4_294_967_296));
    const picked = options.find((option) => option.id === model)?.id ?? fallbackId;
    const parsed = picked === null ? null : parseModelId(picked);
    if (parsed === null) {
      return createMockBrainFactory(seatRng, {
        challenges: true,
        latencyMs: Math.floor(seatRng() * 1501),
        clock,
      })(identity, config, table, model);
    }
    if (parsed.provider === 'grok') {
      return new ChatBrain(identity, config, table, seatRng, chatClient('grok', 'xai'), parsed.model, 1200, log);
    }
    if (parsed.provider === 'openrouter') {
      const builtIn = OPENROUTER_MODELS.some((entry) => entry.model === parsed.model);
      return new ChatBrain(
        identity,
        config,
        table,
        seatRng,
        chatClient('openrouter', builtIn ? 'openrouter' : 'none'),
        parsed.model,
        4000,
        log,
      );
    }
    anthropic ??= new AnthropicClient({
      credential: settings.anthropic ?? { kind: 'api-key', value: '' },
      clock,
      ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
      log,
    });
    return new ClaudeBrain(identity, config, table, seatRng, anthropic, parsed.model, settings.agentEffort, log);
  };
}
