// Test-only Chrome DevTools Protocol driver for the opt-in browser release suite (tests/e2e). It
// launches the locally installed Chrome or Edge headless (WebGL on the graphics card when there is one,
// SwiftShader otherwise; AAH_E2E_GL=gpu|software forces either), with no npm dependency, and offers
// real mouse, keyboard, viewport, media-preference and request-interception control. Nothing under
// src/ imports this file. The browser suite is skipped unless AAH_E2E=1 and a browser is found.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

/** The browser binary named by AAH_CHROME, or the first standard install, or null. */
export function findBrowser(): string | null {
  const configured = process.env.AAH_CHROME;
  if (configured !== undefined && configured !== '' && fs.existsSync(configured)) return configured;
  return CANDIDATES.find((candidate) => fs.existsSync(candidate)) ?? null;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  method: string;
}

type Listener = (params: Record<string, unknown>, sessionId: string | undefined) => void;

/** One DevTools connection to the browser. Sessions are multiplexed by `sessionId`. */
class Connection {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(private readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const message = JSON.parse(String(data)) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
        result?: unknown;
        error?: { message: string };
        sessionId?: string;
      };
      if (message.id !== undefined) {
        const entry = this.pending.get(message.id);
        if (entry === undefined) return;
        this.pending.delete(message.id);
        if (message.error !== undefined) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
        else entry.resolve(message.result);
      } else if (message.method !== undefined) {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {}, message.sessionId);
      }
    });
    ws.on('close', () => {
      for (const entry of this.pending.values()) entry.reject(new Error(`${entry.method}: connection closed`));
      this.pending.clear();
    });
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      // A closed target never answers; fail the call instead of hanging the test.
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`: no answer in 60 s`));
      }, 60_000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
        method,
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    });
  }

  on(method: string, listener: Listener): void {
    let set = this.listeners.get(method);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(listener);
  }

  close(): void {
    this.ws.terminate();
  }
}

export interface RouteResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

/** Returns a response to fulfil the request, 'fail' to refuse it, or undefined to let it through. */
export type RouteHandler = (request: { url: string; method: string }) => RouteResponse | 'fail' | undefined;

export interface FrameRecord {
  dir: 'in' | 'out';
  data: string;
}

export interface KeyOptions {
  code?: string;
  keyCode?: number;
  text?: string;
  shift?: boolean;
}

const KEYS: Record<string, KeyOptions> = {
  Tab: { code: 'Tab', keyCode: 9 },
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Escape: { code: 'Escape', keyCode: 27 },
  ' ': { code: 'Space', keyCode: 32, text: ' ' },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  v: { code: 'KeyV', keyCode: 86, text: 'v' },
  c: { code: 'KeyC', keyCode: 67, text: 'c' },
};

/** A page (tab) with its own DevTools session. */
export class Page {
  readonly consoleErrors: string[] = [];
  readonly pageErrors: string[] = [];
  readonly frames: FrameRecord[] = [];
  readonly failedRequests: string[] = [];
  private readonly routes: { pattern: string; handler: RouteHandler }[] = [];

  constructor(
    private readonly conn: Connection,
    readonly sessionId: string,
    readonly targetId: string,
  ) {
    const mine = (session: string | undefined): boolean => session === sessionId;
    conn.on('Runtime.consoleAPICalled', (params, session) => {
      if (!mine(session) || params.type !== 'error') return;
      const args = (params.args as { value?: unknown; description?: string }[]) ?? [];
      this.consoleErrors.push(args.map((arg) => String(arg.value ?? arg.description ?? '')).join(' '));
    });
    conn.on('Runtime.exceptionThrown', (params, session) => {
      if (!mine(session)) return;
      const details = params.exceptionDetails as { text?: string; exception?: { description?: string } };
      this.pageErrors.push(details.exception?.description ?? details.text ?? 'exception');
    });
    conn.on('Network.webSocketFrameReceived', (params, session) => {
      if (mine(session)) this.frames.push({ dir: 'in', data: String((params.response as { payloadData: string }).payloadData) });
    });
    conn.on('Network.webSocketFrameSent', (params, session) => {
      if (mine(session)) this.frames.push({ dir: 'out', data: String((params.response as { payloadData: string }).payloadData) });
    });
    conn.on('Network.loadingFailed', (params, session) => {
      if (mine(session) && params.canceled !== true) this.failedRequests.push(String(params.errorText));
    });
    conn.on('Fetch.requestPaused', (params, session) => {
      if (mine(session)) void this.onPaused(params);
    });
  }

  async init(): Promise<void> {
    await Promise.all([
      this.send('Page.enable'),
      this.send('Runtime.enable'),
      this.send('Network.enable'),
    ]);
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.conn.send<T>(method, params, this.sessionId);
  }

  /** Serves matching requests from the handler. Patterns use the DevTools wildcard syntax. */
  async route(pattern: string, handler: RouteHandler): Promise<void> {
    this.routes.push({ pattern, handler });
    await this.send('Fetch.enable', { patterns: this.routes.map((route) => ({ urlPattern: route.pattern })) });
  }

  private matches(pattern: string, url: string): boolean {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`).test(url);
  }

  private async onPaused(params: Record<string, unknown>): Promise<void> {
    const requestId = String(params.requestId);
    const request = params.request as { url: string; method: string };
    try {
      for (const route of [...this.routes].reverse()) {
        if (!this.matches(route.pattern, request.url)) continue;
        const result = route.handler(request);
        if (result === undefined) continue;
        if (result === 'fail') {
          await this.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' });
          return;
        }
        const body = Buffer.from(result.body ?? '');
        await this.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: result.status ?? 200,
          responseHeaders: Object.entries({ 'access-control-allow-origin': '*', ...(result.headers ?? {}) }).map(([name, value]) => ({ name, value })),
          body: body.toString('base64'),
        });
        return;
      }
      await this.send('Fetch.continueRequest', { requestId });
    } catch {
      // The page may have navigated or closed.
    }
  }

  async goto(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
    await this.waitFor('document.readyState !== "loading" && location.href !== "about:blank"', { label: `load ${url}`, timeoutMs: 30_000 });
  }

  /** Evaluates a JavaScript expression in the page and returns its JSON value. */
  async eval<T = unknown>(expression: string): Promise<T> {
    const result = await this.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
    );
    if (result.exceptionDetails !== undefined) {
      throw new Error(`eval failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}\n${expression}`);
    }
    return result.result.value as T;
  }

  async waitFor(expression: string, options: { label?: string; timeoutMs?: number; intervalMs?: number } = {}): Promise<void> {
    const timeoutMs = options.timeoutMs ?? 15_000;
    const started = Date.now();
    let last = '';
    for (;;) {
      try {
        if ((await this.eval<boolean>(`Boolean(${expression})`)) === true) return;
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error(`timed out waiting for ${options.label ?? expression}${last === '' ? '' : ` (${last})`}`);
      }
      await new Promise((resolve) => setTimeout(resolve, options.intervalMs ?? 100));
    }
  }

  /** Center of a visible element, or an error naming what covers it. */
  private async point(selector: string): Promise<{ x: number; y: number }> {
    const info = await this.eval<{ x: number; y: number; ok: boolean; covered: string } | null>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y);
      const ok = !!top && (top === el || el.contains(top));
      return { x, y, ok, covered: ok || !top ? '' : (top.id || top.className || top.tagName) + '' };
    })()`);
    if (info === null) throw new Error(`no element for ${selector}`);
    if (!info.ok) throw new Error(`${selector} is covered by ${info.covered}`);
    return { x: info.x, y: info.y };
  }

  /** A real mouse click at the element's center. Waits up to 3 s for animations to clear before failing on a covering element. */
  async click(selector: string): Promise<void> {
    let point: { x: number; y: number } | undefined;
    const started = Date.now();
    for (;;) {
      try {
        point = await this.point(selector);
        break;
      } catch (error) {
        if (Date.now() - started > 3_000) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    const { x, y } = point;
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async focus(selector: string): Promise<void> {
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  }

  /** Focuses the field, selects its content, and inserts the text as typed input. */
  async type(selector: string, text: string, options: { replace?: boolean } = {}): Promise<void> {
    await this.focus(selector);
    if (options.replace !== false) await this.eval(`document.querySelector(${JSON.stringify(selector)}).select?.()`);
    await this.send('Input.insertText', { text });
  }

  async press(key: string, options: { shift?: boolean } = {}): Promise<void> {
    const spec = KEYS[key] ?? { code: key.length === 1 ? `Key${key.toUpperCase()}` : key, keyCode: key.toUpperCase().charCodeAt(0), text: key.length === 1 ? key : undefined };
    const modifiers = options.shift === true ? 8 : 0;
    const base = { key, code: spec.code, windowsVirtualKeyCode: spec.keyCode, nativeVirtualKeyCode: spec.keyCode, modifiers };
    await this.send('Input.dispatchKeyEvent', { type: spec.text === undefined ? 'rawKeyDown' : 'keyDown', ...base, ...(spec.text === undefined ? {} : { text: spec.text }) });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  async setViewport(width: number, height: number, deviceScaleFactor = 1, mobile = false): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile });
  }

  /** Runs a script in every new document before the page's own scripts. */
  async addInitScript(source: string): Promise<void> {
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source });
  }

  async setReducedMotion(reduce: boolean): Promise<void> {
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
  }

  async screenshot(file: string): Promise<void> {
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async reload(): Promise<void> {
    await this.send('Page.reload');
    await this.waitFor('document.readyState === "complete"', { label: 'reload', timeoutMs: 30_000 });
  }

  /** Parsed server frames received on the game socket, in order. */
  serverMessages(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const frame of this.frames) {
      if (frame.dir !== 'in') continue;
      try {
        out.push(JSON.parse(frame.data) as Record<string, unknown>);
      } catch {
        // Not JSON.
      }
    }
    return out;
  }

  async close(): Promise<void> {
    try {
      await this.conn.send('Target.closeTarget', { targetId: this.targetId });
    } catch {
      // Already closed.
    }
  }
}

/** Which WebGL the suite draws the 3D room with. */
export type GlMode = 'gpu' | 'software';

/** A WebGL renderer string that means drawing on the CPU, not a graphics card. */
export function isSoftwareRenderer(renderer: string): boolean {
  return /swiftshader|llvmpipe|softpipe|basic render|software/i.test(renderer);
}

/**
 * The renderer the suite asks for: AAH_E2E_GL=gpu or software forces one; anything else means
 * "the graphics card if this machine has one". Players draw the room on a graphics card. On the CPU
 * (SwiftShader) the room renders at about one frame a second per tab, and rebuilding it after a reload
 * blocks the tab for minutes, which no player ever sees.
 */
export function requestedGl(): GlMode | 'auto' {
  const value = process.env.AAH_E2E_GL;
  return value === 'gpu' || value === 'software' ? value : 'auto';
}

/** A headless browser process. */
export class Browser {
  private contexts: string[] = [];
  /** The WebGL renderer the pages get, as the browser reports it. */
  renderer = '';

  private constructor(
    private readonly conn: Connection,
    private readonly child: ChildProcess,
    private readonly userDataDir: string,
    readonly gl: GlMode,
  ) {}

  /**
   * Launches headless Chrome or Edge. By default the 3D room is drawn on the machine's graphics card;
   * when there is none (no WebGL, or only a software renderer), the browser is relaunched on SwiftShader
   * so the 3D scene is still exercised.
   */
  static async launch(options: { resolverRules?: string; extraArgs?: string[]; gl?: GlMode } = {}): Promise<Browser> {
    const wanted = options.gl ?? requestedGl();
    if (wanted !== 'auto') {
      const browser = await Browser.start(options, wanted);
      browser.renderer = await browser.webglRenderer();
      return browser;
    }
    const gpu = await Browser.start(options, 'gpu');
    gpu.renderer = await gpu.webglRenderer();
    if (gpu.renderer !== '' && !isSoftwareRenderer(gpu.renderer)) return gpu;
    await gpu.close();
    const software = await Browser.start(options, 'software');
    software.renderer = await software.webglRenderer();
    return software;
  }

  private static async start(options: { resolverRules?: string; extraArgs?: string[] }, gl: GlMode): Promise<Browser> {
    const binary = findBrowser();
    if (binary === null) throw new Error('No Chrome or Edge found; set AAH_CHROME.');
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aah-chrome-'));
    const args = [
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--ignore-certificate-errors',
      ...(gl === 'software' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      ...(options.resolverRules === undefined ? [] : [`--host-resolver-rules=${options.resolverRules}`]),
      ...(options.extraArgs ?? []),
      'about:blank',
    ];
    const child = spawn(binary, args, { stdio: 'ignore', windowsHide: true });
    const portFile = path.join(userDataDir, 'DevToolsActivePort');
    const started = Date.now();
    while (!fs.existsSync(portFile)) {
      if (Date.now() - started > 30_000 || child.exitCode !== null) throw new Error('Browser did not start.');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const [port, endpoint] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}${String(endpoint)}`, { perMessageDeflate: false });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => {
        resolve();
      });
      ws.once('error', reject);
    });
    return new Browser(new Connection(ws), child, userDataDir, gl);
  }

  /** The unmasked WebGL renderer string of a throwaway page, or '' when the page has no WebGL. */
  private async webglRenderer(): Promise<string> {
    const target = await this.conn.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    try {
      const { sessionId } = await this.conn.send<{ sessionId: string }>('Target.attachToTarget', { targetId: target.targetId, flatten: true });
      const result = await this.conn.send<{ result: { value?: string } }>(
        'Runtime.evaluate',
        {
          expression: `(() => { const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl'); if (!gl) return ''; const info = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); })()`,
          returnByValue: true,
        },
        sessionId,
      );
      return result.result.value ?? '';
    } finally {
      await this.conn.send('Target.closeTarget', { targetId: target.targetId }).catch(() => undefined);
    }
  }

  /** A page in its own storage context, so two identities never share local storage. */
  async newPage(options: { isolated?: boolean; context?: string } = {}): Promise<{ page: Page; context: string }> {
    let context = options.context;
    if (context === undefined) {
      const created = await this.conn.send<{ browserContextId: string }>('Target.createBrowserContext', { disposeOnDetach: false });
      context = created.browserContextId;
      this.contexts.push(context);
    }
    const target = await this.conn.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank', browserContextId: context, newWindow: true });
    const attached = await this.conn.send<{ sessionId: string }>('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const page = new Page(this.conn, attached.sessionId, target.targetId);
    await page.init();
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.send('Page.bringToFront');
    return { page, context };
  }

  async version(): Promise<string> {
    return (await this.conn.send<{ product: string }>('Browser.getVersion')).product;
  }

  async close(): Promise<void> {
    try {
      await this.conn.send('Browser.close');
    } catch {
      // Closing the browser ends the connection.
    }
    this.conn.close();
    if (this.child.pid !== undefined && this.child.exitCode === null) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(this.child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else this.child.kill('SIGKILL');
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    try {
      fs.rmSync(this.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // A profile left in the temp folder is harmless.
    }
  }
}
