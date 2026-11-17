// @vitest-environment happy-dom
// 04-client-hud: without a graphics card the CRT screen stays off (D-12).
import { describe, expect, it } from 'vitest';
import type { SceneOptions } from '../../src/client/app.js';
import { detectGpu, isSoftwareRenderer } from '../../src/client/gpu.js';
import { CRT_UNAVAILABLE_TEXT } from '../../src/client/menu.js';
import { PREFERENCES_KEY } from '../../src/client/preferences.js';
import { TableView } from '../../src/client/scene/table2d.js';
import { MemoryStorage, aiTable, humanAt, lobbyMessage, mountHud, turnFor, HUD_START_MS, type HudHarness } from '../helpers/hud.js';

interface FakeGl {
  /** What getContext answers for a strict (failIfMajorPerformanceCaveat) and a lenient request. */
  strict: boolean;
  lenient: boolean;
  renderer?: string;
  throws?: boolean;
}

const UNMASKED = 0x9246;
const RENDERER = 0x1f01;

/** A document whose canvases answer like a browser with the given WebGL support. */
function fakeDoc(gl: FakeGl): { doc: Document; lost: () => number } {
  let lost = 0;
  const context = {
    RENDERER,
    getExtension: (name: string) =>
      name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: UNMASKED } : name === 'WEBGL_lose_context' ? { loseContext: () => (lost += 1) } : null,
    getParameter: (key: number) => (key === UNMASKED ? (gl.renderer ?? '') : 'WebKit WebGL'),
  };
  const doc = {
    createElement: () => ({
      getContext: (_kind: string, attributes: WebGLContextAttributes) => {
        if (gl.throws === true) throw new Error('blocked');
        return (attributes.failIfMajorPerformanceCaveat === true ? gl.strict : gl.lenient) ? context : null;
      },
    }),
  } as unknown as Document;
  return { doc, lost: () => lost };
}

describe('graphics card detection', () => {
  it('names the software rasterizers and nothing else', () => {
    for (const name of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'Mesa softpipe',
    ]) {
      expect(isSoftwareRenderer(name), name).toBe(true);
    }
    for (const name of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Apple M2', 'Mali-G78', '']) {
      expect(isSoftwareRenderer(name), name).toBe(false);
    }
  });

  it('a graphics card is hardware; a software name, a context only without the performance check, or no WebGL are not', () => {
    const card = fakeDoc({ strict: true, lenient: true, renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)' });
    expect(detectGpu(card.doc)).toBe('hardware');
    expect(card.lost()).toBe(1);
    const named = fakeDoc({ strict: true, lenient: true, renderer: 'llvmpipe (LLVM 15.0.7, 256 bits)' });
    expect(detectGpu(named.doc)).toBe('software');
    expect(named.lost()).toBe(1);
    const caveat = fakeDoc({ strict: false, lenient: true });
    expect(detectGpu(caveat.doc)).toBe('software');
    expect(caveat.lost()).toBe(1);
    expect(detectGpu(fakeDoc({ strict: false, lenient: false }).doc)).toBe('none');
    // An unexpected error keeps the setting: only a clear answer takes it away.
    expect(detectGpu(fakeDoc({ strict: true, lenient: true, throws: true }).doc)).toBe('hardware');
  });
});

/** A harness that records the options the App gives the table view. */
function mounted(gpu: 'hardware' | 'software' | 'none' | undefined, storage = new MemoryStorage()): { h: HudHarness; scene: () => SceneOptions } {
  let options: SceneOptions | null = null;
  const h = mountHud({
    storage,
    deps: {
      ...(gpu === undefined ? {} : { gpu }),
      createScene: (host, sceneOptions) => {
        options = sceneOptions;
        return new TableView(host, sceneOptions);
      },
    },
  });
  return {
    h,
    scene: () => {
      if (options === null) throw new Error('no scene yet');
      return options;
    },
  };
}

function enterGame(h: HudHarness): void {
  const table = aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] });
  h.receive({ t: 'welcome', playerId: humanAt(table, 1), roomCode: 'QMTR', reconnectToken: 'tok' });
  h.receive(lobbyMessage({ phase: 'day_discussion' }));
  h.state(table, humanAt(table, 1), HUD_START_MS);
}

describe('the CRT screen without a graphics card', () => {
  it('with a graphics card (and by default) the setting works as before', () => {
    for (const gpu of [undefined, 'hardware'] as const) {
      const { h, scene } = mounted(gpu);
      const crt = h.$('#settings-crt') as HTMLInputElement;
      expect(crt.disabled).toBe(false);
      expect(crt.checked).toBe(true);
      expect(h.doc.documentElement.classList.contains('crt-on')).toBe(true);
      enterGame(h);
      expect(scene().preferences().crt).toBe(true);
    }
  });

  it('software rendering or no WebGL: the row is off and locked, the overlay and pipeline are off, the saved setting is kept', () => {
    for (const gpu of ['software', 'none'] as const) {
      const storage = new MemoryStorage();
      storage.setItem(PREFERENCES_KEY, JSON.stringify({ crt: true }));
      const { h, scene } = mounted(gpu, storage);
      const crt = h.$('#settings-crt') as HTMLInputElement;
      expect(crt.disabled).toBe(true);
      expect(crt.checked).toBe(false);
      expect(crt.closest('.setting-row')?.classList.contains('unavailable')).toBe(true);
      expect(crt.closest('.setting-row')?.querySelector('small')?.textContent).toBe(CRT_UNAVAILABLE_TEXT);
      expect(h.doc.documentElement.classList.contains('crt-on')).toBe(false);
      expect(h.app.crtAvailable).toBe(false);
      enterGame(h);
      expect(scene().preferences()).toEqual({ crt: false, reducedMotion: false });
      // Another setting changing does not bring it back, and the stored value is untouched.
      h.app.prefs.save({ volume: 0.4 });
      expect(crt.checked).toBe(false);
      expect(h.doc.documentElement.classList.contains('crt-on')).toBe(false);
      expect(h.app.prefs.get().crt).toBe(true);
      expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? '{}').crt).toBe(true);
    }
  });
});
