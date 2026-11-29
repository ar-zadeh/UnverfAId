// 06-scene-and-audio: light presets, transitions, the tube flicker, the spotlight, and the ground fog.
import { MeshStandardMaterial, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PHASES, type InfiltratorSide } from '../../src/shared/protocol.js';
import { FOG_MAX_COVER, GroundFog, installGroundFog, mistClearing, mistCover } from '../../src/client/scene/fog.js';
import { LEVELS, TONES, lightingFor, tubeFlicker } from '../../src/client/scene/lightPresets.js';
import { accusationArrows, accusationLines, litSeat } from '../../src/client/scene/lighting.js';
import { PhaseLighting, VOTE_TARGET_SPOT } from '../../src/client/scene/phaseLighting.js';

function rig(): { lighting: PhaseLighting; tube: MeshStandardMaterial; glass: MeshStandardMaterial; scene: Scene } {
  const scene = new Scene();
  const lighting = new PhaseLighting(scene);
  const tube = new MeshStandardMaterial();
  const glass = new MeshStandardMaterial();
  lighting.setFixture(tube);
  lighting.setEmergencyFixture(glass);
  return { lighting, tube, glass, scene };
}

function settle(lighting: PhaseLighting, seconds: number, startMs: number, spot: Vector3 | null = null): number {
  let now = startMs;
  for (let t = 0; t < seconds; t += 1 / 60) {
    now += 1000 / 60;
    lighting.update(1 / 60, now, spot, false);
  }
  return now;
}

describe('light presets', () => {
  it('stops an already-started lights-on flicker when reduced motion is enabled', () => {
    const { lighting } = rig();
    lighting.setPhase('blackout', 'ai', 0, false);
    lighting.setPhase('lights_on', 'ai', 100, false);
    lighting.update(0.016, 200, null, false);
    expect(lighting.flickering).toBe(true);
    lighting.update(0.016, 216, null, true);
    expect(lighting.flickering).toBe(false);
    expect(lighting.tubeLevel).toBe(1);
    expect(lighting.lamp.intensity).toBe(1.5);
  });

  it('give both modes the same brightness for every phase and differ only in colour', () => {
    for (const phase of PHASES) {
      const ai = lightingFor(phase, 'ai');
      const humans = lightingFor(phase, 'humans');
      for (const key of ['background', 'ambient', 'sun', 'lamp', 'emergency', 'spot', 'mist', 'haze'] as const) expect(ai[key]).toBe(humans[key]);
      expect(LEVELS[phase]).toBeDefined();
    }
    expect(TONES.ai.lamp).not.toBe(TONES.humans.lamp);
    expect(lightingFor('day_discussion', 'ai').lampColor.getHex()).not.toBe(lightingFor('day_discussion', 'humans').lampColor.getHex());
  });

  it('shows the documented moods: blackout is red murk, the trial is a hard light on a dim room', () => {
    expect(LEVELS.blackout).toMatchObject({ sun: 0, lamp: 0, emergency: 16, spot: 0 });
    expect(LEVELS.day_trial).toEqual(LEVELS.day_vote);
    expect(LEVELS.day_trial.spot).toBe(46);
    expect(LEVELS.day_status_vote).toEqual(LEVELS.lights_on);
    for (const side of ['ai', 'humans'] as InfiltratorSide[]) {
      const blackout = lightingFor('blackout', side);
      expect(blackout.ambientColor.getHex()).toBe(0xff4a38);
      expect(blackout.fogColor.r).toBeGreaterThan(blackout.fogColor.b);
    }
  });

  it('flickers twice before the tube catches, well under three flashes a second', () => {
    expect(tubeFlicker(0)).toBe(0.04);
    expect(tubeFlicker(350)).toBe(0.8);
    expect(tubeFlicker(600)).toBe(0.04);
    expect(tubeFlicker(1_000)).toBe(0.8);
    expect(tubeFlicker(1_600)).toBe(1);
    let flashes = 0;
    let lit = false;
    for (let ms = 0; ms < 1_600; ms += 5) {
      const on = tubeFlicker(ms) > 0.5;
      if (on && !lit) flashes += 1;
      lit = on;
    }
    expect(flashes).toBe(2);
  });
});

describe('PhaseLighting', () => {
  it('uses public inputs only: the same phase and mode always gives the same light', () => {
    const a = rig();
    const b = rig();
    a.lighting.setPhase('day_accuse', 'ai', 0, false);
    b.lighting.setPhase('day_accuse', 'ai', 0, false);
    settle(a.lighting, 3, 0);
    settle(b.lighting, 3, 0);
    expect(a.lighting.lamp.intensity).toBeCloseTo(b.lighting.lamp.intensity, 9);
    expect(a.lighting.sun.intensity).toBeCloseTo(0.5, 2);
  });

  it('tints the spotlight red for the accused in the final vote, and drops the tint again (08 section 14.1)', () => {
    const { lighting } = rig();
    lighting.setPhase('day_vote', 'ai', 0, false);
    const normal = lightingFor('day_vote', 'ai').spotColor.getHex();
    expect(normal).not.toBe(VOTE_TARGET_SPOT);
    lighting.setSpotTint(VOTE_TARGET_SPOT);
    lighting.update(1 / 60, 16, new Vector3(0, 1, 0), true);
    expect(lighting.spot.color.getHex()).toBe(VOTE_TARGET_SPOT);
    expect(lighting.live.spotColor.getHex()).toBe(VOTE_TARGET_SPOT);
    lighting.setSpotTint(null);
    lighting.update(1 / 60, 32, new Vector3(0, 1, 0), true);
    expect(lighting.spot.color.getHex()).toBe(normal);
    // Without reduced motion the tint eases in faster than the phase colours (factor dt * 5).
    lighting.setSpotTint(VOTE_TARGET_SPOT);
    lighting.update(0.1, 132, new Vector3(0, 1, 0), false);
    const halfway = lighting.live.spotColor.clone();
    expect(halfway.getHex()).not.toBe(normal);
    expect(halfway.getHex()).not.toBe(VOTE_TARGET_SPOT);
    lighting.update(0.2, 332, new Vector3(0, 1, 0), false);
    expect(lighting.spot.color.getHex()).toBe(VOTE_TARGET_SPOT);
  });

  it('snaps to the preset on the first phase after a reset or reconnect, with no flicker', () => {
    const { lighting } = rig();
    lighting.setPhase('lights_on', 'ai', 0, false);
    expect(lighting.flickering).toBe(false);
    lighting.update(1 / 60, 16, null, false);
    expect(lighting.lamp.intensity).toBeCloseTo(1.5, 6);
    expect(lighting.sun.intensity).toBeCloseTo(1.5, 6);
  });

  it('flickers only for a real blackout to lights-on change, never for a reconnect', () => {
    const { lighting } = rig();
    lighting.setPhase('blackout', 'humans', 0, false);
    settle(lighting, 2, 0);
    expect(lighting.lamp.intensity).toBeLessThan(0.01);
    expect(lighting.emergency[0]?.intensity).toBeGreaterThan(15);
    lighting.setPhase('lights_on', 'humans', 10_000, false);
    expect(lighting.flickering).toBe(true);
    lighting.update(1 / 60, 10_350, null, false);
    const mid = lighting.tubeLevel;
    expect(mid).toBeGreaterThanOrEqual(0);
    settle(lighting, 3, 10_350);
    expect(lighting.flickering).toBe(false);
    expect(lighting.tubeLevel).toBe(1);
    // Reduced motion never flickers and changes at once.
    const calm = rig();
    calm.lighting.setPhase('blackout', 'ai', 0, true);
    calm.lighting.update(1 / 60, 16, null, true);
    calm.lighting.setPhase('lights_on', 'ai', 100, true);
    expect(calm.lighting.flickering).toBe(false);
    calm.lighting.update(1 / 60, 116, null, true);
    expect(calm.lighting.lamp.intensity).toBeCloseTo(1.5, 6);
    expect(calm.lighting.emergency[0]?.intensity).toBe(0);
  });

  it('dims the reflections and the tube glass with the tube and glows the emergency glass with its lamps', () => {
    const { lighting, tube, glass } = rig();
    lighting.setPhase('lights_on', 'ai', 0, true);
    lighting.update(1 / 60, 16, null, true);
    expect(lighting.tubeLevel).toBe(1);
    expect(tube.emissiveIntensity).toBeCloseTo(1.6, 6);
    lighting.setPhase('blackout', 'ai', 100, true);
    lighting.update(1 / 60, 116, null, true);
    expect(lighting.tubeLevel).toBe(0);
    expect(glass.emissiveIntensity).toBeCloseTo(16 / 6, 6);
  });

  it('lets the spotlight follow the speaker and fade out when nobody holds the floor', () => {
    const { lighting } = rig();
    lighting.setPhase('day_discussion', 'ai', 0, false);
    const target = new Vector3(2, 1.1, -3);
    const now = settle(lighting, 1.5, 0, target);
    expect(lighting.spot.intensity).toBeGreaterThan(20);
    expect(lighting.spot.target.position.distanceTo(target)).toBeLessThan(0.05);
    settle(lighting, 2, now, null);
    expect(lighting.spot.intensity).toBeLessThan(0.1);
    // Reduced motion: immediate both ways.
    lighting.update(1 / 60, now + 5_000, target, true);
    expect(lighting.spot.intensity).toBeCloseTo(26, 6);
    lighting.update(1 / 60, now + 5_016, null, true);
    expect(lighting.spot.intensity).toBe(0);
  });

  it('removes every light and the fog when disposed', () => {
    const { lighting, scene } = rig();
    expect(scene.fog).not.toBeNull();
    lighting.dispose();
    let lights = 0;
    scene.traverse((o) => {
      if ((o as { isLight?: boolean }).isLight === true) lights += 1;
    });
    expect(lights).toBe(0);
    expect(scene.fog).toBeNull();
  });
});

describe('ground fog', () => {
  it('bounds the cover, stays clear around the table, and stands still with reduced motion', () => {
    installGroundFog();
    expect(mistCover(1000)).toBeLessThanOrEqual(FOG_MAX_COVER);
    expect(mistCover(0)).toBe(0);
    expect(mistClearing(0)).toBeCloseTo(0.22, 9);
    expect(mistClearing(3.2)).toBeCloseTo(0.22, 9);
    expect(mistClearing(9.5)).toBeCloseTo(1, 9);
    expect(mistClearing(6)).toBeGreaterThan(0.22);
    const fog = new GroundFog();
    const colour = lightingFor('lobby', 'ai').fogColor;
    fog.update(colour, 0.54, 0.5, false);
    expect(fog.fog.far).toBeCloseTo(0.5, 9);
    expect(fog.fog.near).toBe(0.54);
    fog.update(colour, 0.54, 0.5, true);
    expect(fog.fog.far).toBeCloseTo(0.5, 9);
    fog.update(colour, 0.54, 40_000, false);
    expect(fog.fog.far).toBeLessThan(30_000);
  });
});

describe('shared presentation helpers', () => {
  it('rests the light on the speaker, else the first suspect in the trial', () => {
    expect(litSeat('day_discussion', 3, [])).toBe(3);
    expect(litSeat('day_trial', null, [5, 2])).toBe(5);
    expect(litSeat('day_discussion', null, [5])).toBeNull();
  });

  it('draws accusation lines only in day_accuse once revealed', () => {
    const result = { tallies: [{ seat: 2, accusers: [0, 1], eligible: 3, onTrial: true }], suspects: [2] };
    expect(accusationLines('day_accuse', true, result)).toEqual([
      { from: 0, to: 2 },
      { from: 1, to: 2 },
    ]);
    expect(accusationLines('day_accuse', false, result)).toEqual([]);
    expect(accusationLines('day_trial', true, result)).toEqual([]);
    expect(accusationLines('day_accuse', true, null)).toEqual([]);
  });

  describe('accusation arrows (playtest 2026-11-18)', () => {
    const sizes = { stop: 1, start: 0.5, head: 1, wing: 0.5, apart: 0.25 };
    const places = new Map([
      [0, { x: 0, y: 0 }],
      [1, { x: 10, y: 0 }],
      [2, { x: 0, y: 10 }],
    ]);
    const placeOf = (seat: number) => places.get(seat);

    it('points from the accuser to the accused: the head is at the accused end, its tip short of their centre', () => {
      const [arrow] = accusationArrows([{ from: 0, to: 1 }], placeOf, sizes);
      expect(arrow?.from).toEqual({ x: 0.5, y: 0 });
      expect(arrow?.to).toEqual({ x: 8, y: 0 });
      expect(arrow?.head[0]).toEqual({ x: 9, y: 0 });
      // The back corners sit behind the tip, on either side of the shaft.
      expect(arrow?.head.slice(1).map((p) => p.x)).toEqual([8, 8]);
      expect(arrow?.head.slice(1).map((p) => Math.abs(p.y))).toEqual([0.5, 0.5]);
      // Reversed, the head moves to the other end.
      const [back] = accusationArrows([{ from: 1, to: 0 }], placeOf, sizes);
      expect(back?.head[0]).toEqual({ x: 1, y: 0 });
    });

    it('two players who accuse each other get two separate parallel arrows, one each way', () => {
      const arrows = accusationArrows([{ from: 0, to: 1 }, { from: 1, to: 0 }, { from: 2, to: 0 }], placeOf, sizes);
      const [ab, ba, single] = arrows;
      expect(ab?.from.y).toBeCloseTo(0.25);
      expect(ba?.from.y).toBeCloseTo(-0.25);
      expect(ab?.head[0].x).toBeCloseTo(9);
      expect(ba?.head[0].x).toBeCloseTo(1);
      // A one-way accusation stays on the centre line.
      expect(single?.from.x).toBeCloseTo(0);
      expect(single?.head[0]).toEqual({ x: 0, y: 1 });
    });

    it('skips seats without a place and pairs too close to draw', () => {
      expect(accusationArrows([{ from: 0, to: 7 }], placeOf, sizes)).toEqual([]);
      expect(accusationArrows([{ from: 0, to: 1 }], (seat) => (seat === 0 ? { x: 0, y: 0 } : { x: 2, y: 0 }), sizes)).toEqual([]);
    });
  });
});
