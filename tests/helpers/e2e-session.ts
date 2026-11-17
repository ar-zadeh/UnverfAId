// Test-only glue for the browser release suite: one stack and one browser per test file, with
// helpers that open a signed-in player page for a fresh dummy identity.

import { Browser, findBrowser, Page, type RouteHandler } from './browser.js';
import { haveOpenssl, startStack, type E2eIdentity, type E2eStack } from './e2e-stack.js';
import { PlayerBot, type BotOptions, type TableKnowledge } from './player-bot.js';

/** Default runs opt out; an explicitly requested gate must fail if its tools are missing. */
export const E2E_ENABLED = process.env.AAH_E2E === '1';
if (E2E_ENABLED && findBrowser() === null) throw new Error('Browser gate requested: install Chrome or Edge, or set AAH_CHROME.');
if (E2E_ENABLED && !haveOpenssl()) throw new Error('Browser gate requested: openssl is required for the local TLS proxy.');

export interface OpenedPlayer {
  bot: PlayerBot;
  page: Page;
  identity: E2eIdentity;
  context: string;
}

export interface PlayerOptions extends BotOptions {
  viewport?: { width: number; height: number; dpr?: number; mobile?: boolean };
  reducedMotion?: boolean;
  /** Reuse this storage context (a second tab of the same browser profile). */
  context?: string;
  /** Extra network routes installed before the first load. */
  routes?: { pattern: string; handler: RouteHandler }[];
  /** Skip opening the page. */
  noOpen?: boolean;
  /** Reuse an identity (a second tab of the same account). */
  identity?: E2eIdentity;
}

export class Session {
  readonly players: OpenedPlayer[] = [];

  private constructor(
    readonly stack: E2eStack,
    readonly browser: Browser,
  ) {}

  static async start(extraEnv: Record<string, string> = {}): Promise<Session> {
    const stack = await startStack(extraEnv);
    try {
      const browser = await Browser.launch({ resolverRules: stack.resolverRules });
      // Say which renderer drew the room, so a slow run on a machine without a graphics card is explained.
      console.log(`e2e browser WebGL (${browser.gl}): ${browser.renderer === '' ? 'none' : browser.renderer}`);
      return new Session(stack, browser);
    } catch (error) {
      await stack.close();
      throw error;
    }
  }

  async player(label: string, table: TableKnowledge, options: PlayerOptions = {}): Promise<OpenedPlayer> {
    const identity = options.identity ?? this.stack.addUser(label);
    const { page, context } = await this.browser.newPage(options.context === undefined ? {} : { context: options.context });
    await page.route(`https://clerk.aah.test/*`, this.stack.clerkRoute(identity));
    for (const route of options.routes ?? []) await page.route(route.pattern, route.handler);
    // Records when the identity card shows and hides, so a missed card can be explained.
    await page.addInitScript(`(() => { window.__idLog = []; const tick = () => { const el = document.getElementById('identity'); const vis = !!el && !el.hidden; const last = window.__idLog[window.__idLog.length - 1]; if (!last || last.vis !== vis) window.__idLog.push({ vis, t: Math.round(performance.now()), phase: (document.getElementById('phase') || {}).textContent }); requestAnimationFrame(tick); }; requestAnimationFrame(tick); })();`);
    const view = options.viewport ?? { width: 1280, height: 800 };
    await page.setViewport(view.width, view.height, view.dpr ?? 1, view.mobile ?? false);
    if (options.reducedMotion !== undefined) await page.setReducedMotion(options.reducedMotion);
    const bot = new PlayerBot(page, label, table, options);
    const opened: OpenedPlayer = { bot, page, identity, context };
    this.players.push(opened);
    if (options.noOpen !== true) await bot.open(`${this.stack.publicUrl}/`);
    const visibility = await page.eval<string>('document.visibilityState');
    if (visibility !== 'visible') throw new Error(`${label} page is ${visibility}; animation frames would pause`);
    return opened;
  }

  /** Closes every player page so a finished test stops rendering and cannot slow the next one. */
  async closePlayers(): Promise<void> {
    const pages = this.players.splice(0);
    await Promise.all(pages.map((player) => player.page.close()));
  }

  async close(): Promise<void> {
    const errors: unknown[] = [];
    for (const [name, close] of [['browser', () => this.browser.close()], ['stack', () => this.stack.close()]] as const) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          close(),
          new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`${name} cleanup timed out after 20 s`)), 20_000); }),
        ]);
      } catch (error) {
        errors.push(error);
      } finally {
        clearTimeout(timer);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'Browser release session cleanup failed');
  }
}

export function table(expectedHumans: number): TableKnowledge {
  return { humanCodenames: new Set<string>(), expectedHumans };
}

export const FAST_RULES = { turnSeconds: 5, accuseSeconds: 5, voteSeconds: 5, blackoutRoundSeconds: 3, blackoutRounds: 1 } as const;
