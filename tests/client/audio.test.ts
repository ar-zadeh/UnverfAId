// 06-scene-and-audio: the Web Audio implementation against a recording fake graph. Covers the shared
// elimination timeline, cancellation, late cues, mute and visibility rules, menu-only music, and disposal.
import { describe, expect, it } from 'vitest';
import { WebAudio, masterGain, menuMusicShouldPlay, musicVolume, type AudioEnvironment, type AudioPrefs } from '../../src/client/audio.js';
import { DROP_DELAY_MS } from '../../src/client/scene/timeline.js';

type Call = [string, ...number[]];

class FakeParam {
  calls: Call[] = [];
  value = 0;
  setValueAtTime(v: number, t: number): void {
    this.calls.push(['set', v, t]);
  }
  linearRampToValueAtTime(v: number, t: number): void {
    this.calls.push(['linear', v, t]);
  }
  exponentialRampToValueAtTime(v: number, t: number): void {
    this.calls.push(['exp', v, t]);
  }
  setTargetAtTime(v: number, t: number, c: number): void {
    this.calls.push(['target', v, t, c]);
  }
}

class FakeNode {
  out: FakeNode[] = [];
  disconnected = false;
  listeners: Record<string, (() => void)[]> = {};
  connect(node: FakeNode): FakeNode {
    this.out.push(node);
    return node;
  }
  disconnect(): void {
    this.disconnected = true;
  }
  addEventListener(type: string, fn: () => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  fire(type: string): void {
    for (const fn of this.listeners[type] ?? []) fn();
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeSource extends FakeNode {
  buffer: { duration: number; id: string } | null = null;
  startedAt: { when: number; offset: number; duration: number | undefined } | null = null;
  stopped = false;
  frequency = new FakeParam();
  start(when: number, offset = 0, duration?: number): void {
    this.startedAt = { when, offset, duration };
  }
  stop(): void {
    this.stopped = true;
  }
}

class FakeFilter extends FakeNode {
  type = '';
  frequency = new FakeParam();
}

class FakeDelay extends FakeNode {
  delayTime = { value: 0 };
}

class FakeCompressor extends FakeNode {
  threshold = { value: 0 };
  ratio = { value: 0 };
}

class FakeContext {
  currentTime = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new FakeNode();
  gains: FakeGain[] = [];
  sources: FakeSource[] = [];
  filters: FakeFilter[] = [];
  delays: FakeDelay[] = [];
  compressors: FakeCompressor[] = [];
  closed = false;
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    this.closed = true;
    return Promise.resolve();
  }
  decodeAudioData(bytes: ArrayBuffer): Promise<{ duration: number; id: string }> {
    if (bytes.byteLength === 1) return Promise.reject(new Error('bad data'));
    return Promise.resolve({ duration: bytes.byteLength / 1000, id: String(bytes.byteLength) });
  }
  createGain(): FakeGain {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }
  createBufferSource(): FakeSource {
    const node = new FakeSource();
    this.sources.push(node);
    return node;
  }
  createOscillator(): FakeSource {
    const node = new FakeSource();
    this.sources.push(node);
    return node;
  }
  createBiquadFilter(): FakeFilter {
    const node = new FakeFilter();
    this.filters.push(node);
    return node;
  }
  createDelay(): FakeDelay {
    const node = new FakeDelay();
    this.delays.push(node);
    return node;
  }
  createDynamicsCompressor(): FakeCompressor {
    const node = new FakeCompressor();
    this.compressors.push(node);
    return node;
  }
}

class FakeMusic {
  paused = true;
  volume = 1;
  plays = 0;
  blocked = false;
  src = '';
  play(): Promise<void> {
    this.plays += 1;
    if (this.blocked) return Promise.reject(new Error('NotAllowedError'));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  removeAttribute(): void {
    this.src = '';
  }
  load(): void {}
}

interface PrefsState {
  sound: boolean;
  volume: number;
  reducedMotion: boolean;
}

function setup(initial: Partial<PrefsState> = {}, options: { failKey?: string } = {}) {
  const state: PrefsState = { sound: true, volume: 0.65, reducedMotion: false, ...initial };
  const listeners = new Set<() => void>();
  const prefs: AudioPrefs = {
    get: () => state,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const contexts: FakeContext[] = [];
  const music: FakeMusic[] = [];
  const urls = {
    gunshot: 'gunshot.mp3',
    electrocution: 'shock.mp3',
    pleadMale: 'plead-male.mp3',
    pleadFemale: 'plead-female.mp3',
    hatch: 'hatch.wav',
    screamMale: 'scream-male.mp3',
    screamFemale: 'scream-female.mp3',
    music: 'menu.mp3',
  };
  // The byte length of each fake recording is its duration in milliseconds.
  const lengths: Record<string, number> = {
    'gunshot.mp3': 1920,
    'shock.mp3': 2970,
    'plead-male.mp3': 1920,
    'plead-female.mp3': 2250,
    'hatch.wav': 500,
    'scream-male.mp3': 2080,
    'scream-female.mp3': 2080,
  };
  const env: AudioEnvironment = {
    createContext: () => {
      const context = new FakeContext();
      contexts.push(context);
      return context as unknown as AudioContext;
    },
    fetchBytes: (url) => (url === options.failKey ? Promise.reject(new Error('404')) : Promise.resolve(new ArrayBuffer(lengths[url] ?? 1))),
    createMusic: () => {
      const element = new FakeMusic();
      music.push(element);
      return element as unknown as HTMLAudioElement;
    },
    urls,
  };
  const audio = new WebAudio(prefs, env);
  return {
    audio,
    state,
    contexts,
    music,
    change(patch: Partial<PrefsState>) {
      Object.assign(state, patch);
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
    get ctx(): FakeContext {
      return contexts[0] as FakeContext;
    },
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function ready(options: Parameters<typeof setup>[0] = {}, env: Parameters<typeof setup>[1] = {}) {
  const rig = setup(options, env);
  rig.audio.unlock();
  await flush();
  rig.ctx.currentTime = 10;
  return rig;
}

const sourcesWith = (ctx: FakeContext, duration: number): FakeSource[] => ctx.sources.filter((s) => s.buffer !== null && Math.abs(s.buffer.duration - duration) < 1e-6);

describe('audio policy', () => {
  it('cancels scheduled plea and fall recordings when reduced motion is enabled during a vote-out', async () => {
    const rig = await ready();
    rig.audio.hatch('male');
    await flush();
    expect(rig.audio.activeSounds).toBe(3);
    rig.change({ reducedMotion: true });
    expect(rig.audio.activeSounds).toBe(0);
    expect(rig.ctx.sources.every(source => source.stopped)).toBe(true);
    rig.audio.hatch('male');
    await flush();
    expect(rig.audio.activeSounds).toBe(2);
  });

  it('derives the master gain and the music volume from the preferences', () => {
    expect(masterGain({ sound: true, volume: 0.65 })).toBeCloseTo(0.455, 9);
    expect(masterGain({ sound: false, volume: 0.65 })).toBe(0);
    expect(musicVolume({ volume: 0.65 })).toBeCloseTo(0.2275, 9);
    expect(menuMusicShouldPlay({ sound: true, volume: 0.5 }, true, true)).toBe(true);
    const blocked: Parameters<typeof menuMusicShouldPlay>[] = [
      [{ sound: false, volume: 0.5 }, true, true],
      [{ sound: true, volume: 0 }, true, true],
      [{ sound: true, volume: 0.5 }, false, true],
      [{ sound: true, volume: 0.5 }, true, false],
    ];
    for (const args of blocked) {
      expect(menuMusicShouldPlay(...args)).toBe(false);
    }
  });

  it('creates nothing until a real interaction, then builds master gain and limiter and resumes', async () => {
    const rig = setup();
    expect(rig.contexts).toHaveLength(0);
    rig.audio.unlock();
    await flush();
    expect(rig.contexts).toHaveLength(1);
    expect(rig.ctx.state).toBe('running');
    expect(rig.ctx.compressors[0]?.threshold.value).toBe(-12);
    expect(rig.ctx.compressors[0]?.ratio.value).toBe(8);
    expect(rig.ctx.gains[0]?.gain.calls[0]).toEqual(['target', expect.closeTo(0.455, 9), 0, 0.025]);
    rig.change({ volume: 0.5 });
    expect(rig.ctx.gains[0]?.gain.calls.at(-1)).toEqual(['target', 0.35, 0, 0.025]);
    rig.audio.unlock();
    expect(rig.contexts).toHaveLength(1);
  });

  it('does nothing while sound is off', () => {
    const rig = setup({ sound: false });
    rig.audio.unlock();
    rig.audio.setLandingActive(true);
    expect(rig.contexts).toHaveLength(0);
    expect(rig.music).toHaveLength(0);
  });
});

describe('the vote-out cue timeline', () => {
  it('ends the plea just before the hatch releases, then the hatch cue, then the scream 100 ms later', async () => {
    const rig = await ready();
    const d = DROP_DELAY_MS / 1000;
    rig.audio.hatch('male');
    await flush();
    const [plea] = sourcesWith(rig.ctx, 1.92);
    const [hatch] = sourcesWith(rig.ctx, 0.5);
    const [scream] = sourcesWith(rig.ctx, 2.08);
    expect(plea?.startedAt?.when).toBeCloseTo(10 + (d - 0.06 - 1.92), 6);
    expect((plea?.startedAt?.when ?? 0) + 1.92).toBeCloseTo(10 + d - 0.06, 6);
    expect(hatch?.startedAt?.when).toBeCloseTo(10 + d, 6);
    expect(scream?.startedAt?.when).toBeCloseTo(10 + d + 0.1, 6);
    // The scream falls away down the shaft: a low-pass sweep and one 0.12 s echo tap at 0.16.
    expect(rig.ctx.filters[0]?.frequency.calls).toEqual([
      ['set', 6500, 12.9],
      ['exp', 850, 12.9 + 1.3],
    ]);
    expect(rig.ctx.delays[0]?.delayTime.value).toBe(0.12);
    expect(rig.ctx.gains.some((g) => g.gain.value === 0.16)).toBe(true);
  });

  it('starts the longer female plea about 0.49 s in, so it too ends just before the hatch', async () => {
    const rig = await ready();
    rig.audio.hatch('female');
    await flush();
    const [plea] = sourcesWith(rig.ctx, 2.25);
    expect(plea?.startedAt?.when).toBeCloseTo(10 + 2.8 - 0.06 - 2.25, 6);
    expect(sourcesWith(rig.ctx, 2.08)).toHaveLength(1);
  });

  it('skips the plea and the wait with reduced motion: the hatch and the scream start at once', async () => {
    const rig = await ready({ reducedMotion: true });
    rig.audio.hatch('male');
    await flush();
    expect(sourcesWith(rig.ctx, 1.92)).toHaveLength(0);
    expect(sourcesWith(rig.ctx, 0.5)[0]?.startedAt?.when).toBeCloseTo(10, 6);
    expect(sourcesWith(rig.ctx, 2.08)[0]?.startedAt?.when).toBeCloseTo(10.1, 6);
  });

  it('uses the recorded envelopes: a fast attack and a short release', async () => {
    const rig = await ready();
    rig.audio.gunshot();
    await flush();
    const gain = rig.ctx.gains.find((g) => g.gain.calls.some((c) => c[0] === 'linear' && c[1] === 0.9));
    expect(gain?.gain.calls[0]).toEqual(['set', 0, 10]);
    expect(gain?.gain.calls[1]?.[2]).toBeCloseTo(10.002, 6);
    expect(gain?.gain.calls.at(-1)).toEqual(['linear', 0, expect.closeTo(11.92, 6)]);
    expect(gain?.gain.calls.at(-2)?.[2]).toBeCloseTo(11.92 - 0.025, 6);
    rig.audio.electrocution();
    await flush();
    expect(sourcesWith(rig.ctx, 2.97)).toHaveLength(1);
  });
});

describe('cancellation and late cues', () => {
  it('stops every queued and playing elimination sound when the game view resets', async () => {
    const rig = await ready();
    rig.audio.hatch('male');
    rig.audio.gunshot();
    await flush();
    expect(rig.audio.activeSounds).toBeGreaterThan(3);
    rig.audio.stopFallSounds();
    expect(rig.audio.activeSounds).toBe(0);
    for (const source of rig.ctx.sources) expect(source.stopped).toBe(true);
  });

  it('never revives a cancelled sound when its recording finishes decoding later', async () => {
    const rig = setup();
    rig.audio.unlock();
    // Decoding has not finished: the buffers are still pending.
    rig.ctx.currentTime = 5;
    rig.audio.hatch('male');
    rig.audio.stopFallSounds();
    await flush();
    expect(rig.ctx.sources).toHaveLength(0);
    rig.audio.hatch('male');
    await flush();
    expect(rig.ctx.sources.length).toBeGreaterThan(0);
  });

  it('skips a cue more than 120 ms late and starts a slightly late one at the matching clip offset', async () => {
    const rig = setup();
    rig.audio.unlock();
    rig.ctx.currentTime = 20;
    // The hatch cue is due at t0 + 2.8 = 22.8. Decoding finishes at 22.85, 50 ms late.
    rig.audio.hatch('male');
    rig.ctx.currentTime = 22.85;
    await flush();
    const slight = sourcesWith(rig.ctx, 0.5)[0];
    expect(slight?.startedAt?.offset).toBeCloseTo(0.05, 6);
    expect(slight?.startedAt?.when).toBeCloseTo(22.85, 6);
    // The plea is long past by then and is skipped.
    expect(sourcesWith(rig.ctx, 1.92)).toHaveLength(0);

    const late = setup();
    late.audio.unlock();
    late.ctx.currentTime = 30;
    late.audio.hatch('male');
    late.ctx.currentTime = 33.5;
    await flush();
    expect(late.ctx.sources).toHaveLength(0);
  });

  it('stops and refuses elimination sounds when muted, at zero volume, or in a hidden tab', async () => {
    const rig = await ready();
    rig.audio.hatch('male');
    await flush();
    rig.change({ sound: false });
    expect(rig.audio.activeSounds).toBe(0);
    const count = rig.ctx.sources.length;
    rig.audio.gunshot();
    await flush();
    expect(rig.ctx.sources).toHaveLength(count);
    rig.change({ sound: true, volume: 0 });
    rig.audio.gunshot();
    await flush();
    expect(rig.ctx.sources).toHaveLength(count);
    rig.change({ volume: 0.5 });
    rig.audio.hatch('female');
    await flush();
    expect(rig.audio.activeSounds).toBeGreaterThan(0);
    rig.audio.setVisible(false);
    expect(rig.audio.activeSounds).toBe(0);
    rig.audio.gunshot();
    await flush();
    expect(rig.audio.activeSounds).toBe(0);
  });

  it('stays silent for a recording that fails, and the other sounds still play', async () => {
    const rig = await ready({}, { failKey: 'gunshot.mp3' });
    rig.audio.gunshot();
    rig.audio.hatch('male');
    await flush();
    expect(sourcesWith(rig.ctx, 1.92)).toHaveLength(1);
    expect(sourcesWith(rig.ctx, 0.5)).toHaveLength(1);
    expect(await rig.audio.testSound()).toBe('unavailable');
  });
});

describe('menu music', () => {
  it('plays only on the landing, pauses in the lobby and the game, in a hidden tab, when muted, and at zero volume', async () => {
    const rig = setup();
    rig.audio.setLandingActive(true);
    expect(rig.music).toHaveLength(0);
    rig.audio.unlock();
    await flush();
    expect(rig.music[0]?.paused).toBe(false);
    expect(rig.music[0]?.volume).toBeCloseTo(0.2275, 9);
    rig.audio.setLandingActive(false);
    expect(rig.music[0]?.paused).toBe(true);
    rig.audio.setLandingActive(true);
    await flush();
    expect(rig.music[0]?.paused).toBe(false);
    rig.audio.setVisible(false);
    expect(rig.music[0]?.paused).toBe(true);
    rig.audio.setVisible(true);
    await flush();
    rig.change({ sound: false });
    expect(rig.music[0]?.paused).toBe(true);
    rig.change({ sound: true });
    await flush();
    rig.change({ volume: 0 });
    expect(rig.music[0]?.paused).toBe(true);
    expect(rig.music).toHaveLength(1);
  });

  it('retries a blocked play on the next interaction without creating a second player or restarting the track', async () => {
    const rig = setup();
    rig.audio.setLandingActive(true);
    rig.audio.unlock();
    await flush();
    rig.music[0]!.paused = true;
    rig.music[0]!.blocked = true;
    rig.change({ volume: 0.6 });
    await flush();
    const attempts = rig.music[0]!.plays;
    rig.change({ volume: 0.7 });
    rig.change({ volume: 0.8 });
    await flush();
    expect(rig.music).toHaveLength(1);
    rig.music[0]!.blocked = false;
    rig.audio.unlock();
    await flush();
    expect(rig.music[0]!.paused).toBe(false);
    const plays = rig.music[0]!.plays;
    rig.change({ volume: 0.5 });
    rig.change({ volume: 0.4 });
    expect(rig.music[0]!.plays).toBe(plays);
    expect(attempts).toBeGreaterThanOrEqual(1);
  });
});

describe('the settings test sound and the click', () => {
  it('reports muted, plays the gunshot on the first press, and drops a superseded request', async () => {
    const muted = setup({ sound: false });
    expect(await muted.audio.testSound()).toBe('muted');
    const zero = setup({ volume: 0 });
    expect(await zero.audio.testSound()).toBe('muted');

    const rig = setup();
    expect(await rig.audio.testSound()).toBe('played');
    expect(rig.ctx.state).toBe('running');
    expect(sourcesWith(rig.ctx, 1.92).length).toBeGreaterThan(0);

    const racing = setup();
    const first = racing.audio.testSound();
    const second = racing.audio.testSound();
    expect(await first).toBe('unavailable');
    expect(await second).toBe('played');
  });

  it('clicks with a short falling blip', async () => {
    const rig = await ready();
    rig.audio.click();
    const osc = rig.ctx.sources.at(-1);
    expect(osc?.frequency.calls).toEqual([
      ['set', 480, 10],
      ['exp', 240, expect.closeTo(10.045, 6)],
    ]);
    const gain = rig.ctx.gains.at(-1);
    expect(gain?.gain.calls[1]).toEqual(['linear', 0.07, expect.closeTo(10.004, 6)]);
    expect(gain?.gain.calls[2]).toEqual(['exp', 0.0001, expect.closeTo(10.045, 6)]);
  });
});

describe('disposal', () => {
  it('closes the context, pauses and releases the music, and stops listening to preferences', async () => {
    const rig = setup();
    rig.audio.setLandingActive(true);
    rig.audio.unlock();
    await flush();
    rig.audio.hatch('male');
    expect(rig.listenerCount()).toBe(1);
    rig.audio.dispose();
    expect(rig.ctx.closed).toBe(true);
    expect(rig.music[0]?.paused).toBe(true);
    expect(rig.listenerCount()).toBe(0);
    expect(rig.audio.activeSounds).toBe(0);
    const count = rig.ctx.sources.length;
    rig.audio.gunshot();
    rig.audio.hatch('female');
    await flush();
    expect(rig.ctx.sources).toHaveLength(count);
    expect(() => rig.audio.dispose()).not.toThrow();
  });
});
