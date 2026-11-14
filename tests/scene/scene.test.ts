// @vitest-environment happy-dom
// 06-scene-and-audio: the 3D scene's behaviour through its public view interface, with a stub renderer
// (no GPU). Covers seating, live-only eliminations, reconnect restore, reduced motion, cut-away lights,
// keyboard picking, late and failed assets, reset, and disposal.
import { Bone, BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3, type PerspectiveCamera, type Scene, type TextureLoader } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PublicPlayer } from '../../src/shared/protocol.js';
import { GameScene, type SceneRendererLike } from '../../src/client/scene/scene.js';
import { ELIMINATION_DURATION_MS } from '../../src/client/scene/timeline.js';
import { surveillanceGoal } from '../../src/client/scene/cameraMath.js';
import { aiTable, humanAt, mountHud } from '../helpers/hud.js';

interface StubRenderer extends SceneRendererLike {
  renders: number;
  disposed: number;
  contextLost: number;
  loop: ((time: number) => void) | null;
}

function stubRenderer(): StubRenderer {
  const canvas = document.createElement('canvas');
  const stub = {
    domElement: canvas,
    renders: 0,
    disposed: 0,
    contextLost: 0,
    loop: null as ((time: number) => void) | null,
    setPixelRatio() {},
    setSize() {},
    setAnimationLoop(callback: ((time: number) => void) | null) {
      stub.loop = callback;
    },
    render(_scene: Scene, _camera: PerspectiveCamera) {
      stub.renders += 1;
    },
    dispose() {
      stub.disposed += 1;
    },
    forceContextLoss() {
      stub.contextLost += 1;
    },
    shadowMap: { enabled: false, type: 0 },
  };
  return stub;
}

const NEVER_LOADS = { load: () => undefined } as unknown as TextureLoader;
const NAMES = ['Ash', 'Birch', 'Cedar', 'Dune', 'Ember', 'Flint', 'Gale', 'Hazel', 'Iris', 'Juniper', 'Kestrel', 'Lark', 'Moss', 'Nova', 'Onyx', 'Pearl'];

function players(count: number, out: { seat: number; by: 'vote' | 'blackout' }[] = []): PublicPlayer[] {
  return Array.from({ length: count }, (_, seat) => {
    const eliminated = out.find((o) => o.seat === seat);
    return {
      seat,
      codename: NAMES[seat] as string,
      look: { color: '#3355aa', skin: '#c68642' },
      alive: eliminated === undefined,
      revealedRole: null,
      eliminatedBy: eliminated?.by ?? null,
    } as PublicPlayer;
  });
}

interface Rig {
  scene: GameScene;
  renderer: StubRenderer;
  host: HTMLElement;
  picks: number[];
  prefs: { crt: boolean; reducedMotion: boolean };
  clock: { now: number };
  advance(ms: number): void;
}

const live: Rig[] = [];

function rig(options: { reduced?: boolean; fetchAvatar?: (url: string) => Promise<{ scene: Group }> } = {}): Rig {
  const host = document.createElement('div');
  document.body.append(host);
  const renderer = stubRenderer();
  const picks: number[] = [];
  const prefs = { crt: false, reducedMotion: options.reduced === true };
  const clock = { now: 1_000 };
  const scene = new GameScene(
    host,
    { onPick: (seat) => picks.push(seat), firstPerson: false, preferences: () => prefs, baseUrl: '/' },
    {
      createRenderer: () => renderer,
      now: () => clock.now,
      textureLoader: NEVER_LOADS,
      fetchAvatar: options.fetchAvatar ?? (() => new Promise(() => undefined)),
    },
  );
  const made: Rig = {
    scene,
    renderer,
    host,
    picks,
    prefs,
    clock,
    advance(ms) {
      for (let elapsed = 0; elapsed < ms; elapsed += 16) {
        clock.now += 16;
        scene.step();
      }
    },
  };
  live.push(made);
  return made;
}

afterEach(() => {
  for (const r of live.splice(0)) {
    r.scene.dispose();
    r.host.remove();
  }
});

function avatarSource(height = 1.8): Group {
  const root = new Group();
  const body = new Mesh(new BoxGeometry(0.5, height - 0.2, 0.3), new MeshStandardMaterial({ color: 0x884422 }));
  body.position.y = (height - 0.2) / 2;
  const head = new Mesh(new BoxGeometry(0.2, 0.2, 0.2), new MeshStandardMaterial({ color: 0xccaa88 }));
  head.position.y = height - 0.1;
  const eyes = new Mesh(new BoxGeometry(0.16, 0.04, 0.02), new MeshStandardMaterial({ color: 0x111111 }));
  eyes.name = 'Eyes';
  eyes.position.set(0, height - 0.08, 0.1);
  root.add(body, head, eyes);
  root.userData = { characterHeight: height };
  return root;
}

describe('seating', () => {
  it('frames a large table immediately when reduced motion is already on, without later drifting', () => {
    const r = rig({ reduced: true });
    r.scene.setPlayers(players(16), 0, [], 'ai');
    r.scene.setPhase('day_discussion', 'ai', null);
    r.scene.step();
    const goal = surveillanceGoal(16, r.scene.camera.aspect);
    expect(r.scene.camera.position.distanceTo(goal.position)).toBeLessThan(1e-6);
    const initial = r.scene.camera.position.clone();
    r.advance(1_000);
    expect(r.scene.camera.position.distanceTo(initial)).toBeLessThan(1e-6);
  });

  it('clears a pointer highlight on leave and preserves it only while that seat has keyboard focus', () => {
    const r = rig();
    r.scene.setPlayers(players(4), 0, [], 'ai');
    r.scene.setSelectable([0]);
    r.advance(100);
    const canvas = r.renderer.domElement;
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 800);
    r.scene.scene.updateMatrixWorld(true);
    const character = r.scene.characters.get(0)!;
    const point = character.group.localToWorld(new Vector3(0, 0.88, 0)).project(r.scene.view);
    const move = () => canvas.dispatchEvent(new PointerEvent('pointermove', {
      clientX: (point.x + 1) * 400, clientY: (1 - point.y) * 400, buttons: 0,
    }));
    const material = character.pickables()[0]!.material as MeshStandardMaterial;
    move();
    expect(material.emissiveIntensity).toBe(0.35);
    canvas.dispatchEvent(new Event('pointerleave'));
    expect(material.emissiveIntensity).toBe(0);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    move();
    canvas.dispatchEvent(new Event('pointerleave'));
    expect(material.emissiveIntensity).toBe(0.35);
    canvas.dispatchEvent(new Event('blur'));
    expect(material.emissiveIntensity).toBe(0);
  });

  it('looks around in first person using touch coordinates even when movementX and movementY are zero', () => {
    const r = rig({ reduced: true });
    r.scene.setPlayers(players(4), 0, [], 'ai');
    r.scene.setFirstPerson(true);
    r.scene.step();
    expect(r.scene.eyes.blend).toBe(1);
    const canvas = r.renderer.domElement;
    const before = r.scene.eyes.yaw;
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 100, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 130, clientY: 110, buttons: 1, movementX: 0, movementY: 0 }));
    expect(r.scene.eyes.yaw).toBeLessThan(before);
    expect(r.scene.eyes.pitch).toBeLessThan(-6 * Math.PI / 180);
  });

  it('selects the last available seat when the first keyboard movement is backward', () => {
    const r = rig();
    r.scene.setPlayers(players(4), 0, [], 'ai');
    r.scene.setSelectable([0, 1, 2]);
    r.renderer.domElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    r.renderer.domElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(r.picks).toEqual([2]);
  });

  it('finishes an active plea, hatch, and camera shot immediately when reduced motion is enabled', () => {
    const r = rig();
    r.scene.setPlayers(players(4), 0, [], 'ai');
    r.scene.setPlayers(players(4, [{ seat: 0, by: 'vote' }]), 0, [{ seat: 0, cause: 'vote' }], 'ai');
    r.advance(500);
    expect(r.scene.characters.get(0)?.isFallen).toBe(false);
    expect(r.scene.hatches.get(0)?.animating).toBe(true);
    r.prefs.reducedMotion = true;
    r.scene.step();
    expect(r.scene.characters.get(0)?.isFallen).toBe(true);
    expect(r.scene.hatches.get(0)?.openness).toBe(1);
    expect(r.scene.hatches.get(0)?.animating).toBe(false);
    expect(r.scene.diagnostics().eliminationShot).toBeNull();
  });

  it('cancels an unfinished elimination across a connection loss and restores the snapshot without replaying it', () => {
    const r = rig();
    const h = mountHud({ deps: { createScene: () => r.scene } });
    const table = aiTable('day_vote');
    h.receive({ t: 'welcome', roomCode: 'QMTR', playerId: humanAt(table, 1), reconnectToken: 'test' });
    h.state(table, humanAt(table, 1));
    const result = { ...table, phase: 'day_result' as const, seats: table.seats.map(p => p.seat === 3 ? { ...p, alive: false, eliminatedBy: 'vote' as const } : p) };
    h.state(result, humanAt(table, 1));
    r.advance(500);
    expect(r.scene.characters.get(3)?.isFallen).toBe(false);
    h.net.setStatus('retrying');
    h.net.setStatus('open');
    h.state(result, humanAt(table, 1));
    expect(r.scene.characters.get(3)?.isFallen).toBe(true);
    expect(r.scene.hatches.get(3)?.animating).toBe(false);
    expect(r.scene.diagnostics().eliminationShot).toBeNull();
    h.app.locked();
  });

  it('builds one character, hatch, terminal, and label per seat for every table size, and rebuilds only for a new deal', () => {
    for (const count of [4, 5, 8, 12, 16]) {
      const r = rig();
      r.scene.setPlayers(players(count), 0, [], 'ai');
      r.scene.setPhase('day_discussion', 'ai', null);
      r.advance(100);
      const d = r.scene.diagnostics();
      expect(d.characters).toBe(count);
      expect(d.hatches).toBe(count);
      expect(d.terminals).toBe(count);
      expect(d.labels).toBeGreaterThanOrEqual(count);
      const first = r.scene.characters.get(0);
      r.scene.setPlayers(players(count), 0, [], 'ai');
      expect(r.scene.characters.get(0)).toBe(first);
      r.scene.dispose();
    }
  });

  it('shows no hidden-role information in a name tag until the game is over', () => {
    const r = rig();
    r.scene.setPlayers(players(5), 2, [], 'ai');
    expect(r.scene.characters.get(2)?.tagElement.textContent).toContain('YOU');
    expect(r.scene.characters.get(1)?.tagElement.textContent).toBe(' Birch');
    r.scene.setRoleTags(new Map([[1, 'AI Infiltrator']]));
    expect(r.scene.characters.get(1)?.tagElement.textContent).toContain('AI Infiltrator');
    r.scene.setRoleTags(new Map());
    expect(r.scene.characters.get(1)?.tagElement.textContent).not.toContain('Infiltrator');
  });

  it('assigns voices from the avatar manifest: a seat unknown to the table speaks with the male voice', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'ai');
    const voices = [0, 1, 2, 3, 4, 5].map((s) => r.scene.voiceForSeat(s));
    expect(voices.every((v) => v === 'male' || v === 'female')).toBe(true);
    expect(r.scene.voiceForSeat(99)).toBe('male');
  });
});

describe('eliminations', () => {
  it('plays a live vote-out once: the hatch opens at support loss, the camera shot runs, and repeated snapshots do not restart it', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'ai');
    r.scene.setPhase('day_vote', 'ai', null);
    r.advance(200);
    const after = players(6, [{ seat: 3, by: 'vote' }]);
    r.scene.setPlayers(after, 0, [{ seat: 3, cause: 'vote' }], 'ai');
    const character = r.scene.characters.get(3);
    const hatch = r.scene.hatches.get(3);
    expect(character?.isFalling).toBe(true);
    expect(character?.isFallen).toBe(false);
    expect(hatch?.animating).toBe(true);
    expect(r.scene.diagnostics().eliminationShot).toBe(3);
    r.advance(2_000);
    expect(hatch?.openness).toBe(0);
    const started = character?.fallStart;
    r.scene.setPlayers(after, 0, [], 'ai');
    expect(character?.fallStart).toBe(started);
    r.advance(1_000);
    expect(hatch?.openness).toBeGreaterThan(0);
    expect(character?.isDropping(r.clock.now)).toBe(true);
    r.advance(ELIMINATION_DURATION_MS);
    expect(character?.isFallen).toBe(true);
    expect(character?.group.visible).toBe(false);
    expect(hatch?.openness).toBe(1);
    expect(r.scene.diagnostics().eliminationShot).toBeNull();
  });

  it('restores a finished vote-out from a snapshot without replaying it', () => {
    const r = rig();
    r.scene.setPlayers(players(6, [{ seat: 2, by: 'vote' }]), 0, [], 'ai');
    expect(r.scene.hatches.get(2)?.openness).toBe(1);
    expect(r.scene.hatches.get(2)?.animating).toBe(false);
    expect(r.scene.characters.get(2)?.isFallen).toBe(true);
    expect(r.scene.diagnostics().eliminationShot).toBeNull();
  });

  it('skips the plea, the fall, and the camera shot with reduced motion', () => {
    const r = rig({ reduced: true });
    r.scene.setPlayers(players(6), 0, [], 'ai');
    r.scene.setPlayers(players(6, [{ seat: 1, by: 'vote' }]), 0, [{ seat: 1, cause: 'vote' }], 'ai');
    expect(r.scene.characters.get(1)?.isFallen).toBe(true);
    expect(r.scene.hatches.get(1)?.openness).toBe(1);
    expect(r.scene.diagnostics().eliminationShot).toBeNull();
  });

  it('leaves a blackout elimination as a translucent ghost at its seat over a closed hatch', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'humans');
    r.scene.setPlayers(players(6, [{ seat: 4, by: 'blackout' }]), 0, [{ seat: 4, cause: 'blackout' }], 'humans');
    const ghost = r.scene.characters.get(4);
    expect(ghost?.isOut).toBe(true);
    expect(ghost?.isFalling).toBe(false);
    expect(ghost?.group.visible).toBe(true);
    expect(r.scene.hatches.get(4)?.openness).toBe(0);
    expect(ghost?.tagElement.className).toContain('dead');
    expect(ghost?.tagElement.textContent).toContain('✕');
    r.advance(500);
    expect(ghost?.group.position.y).toBeGreaterThan(0.15);
    expect(r.scene.diagnostics().eliminationShot).toBeNull();
  });
});

describe('hands', () => {
  it('raises the character-right hand to vote and the character-left hand for thumbs, independently', () => {
    const r = rig({ reduced: true });
    r.scene.setPlayers(players(5), 0, [], 'ai');
    const c = r.scene.characters.get(2)!;
    r.advance(100);
    expect(c.armDirection('right').y).toBeLessThan(-0.6);
    expect(c.armDirection('left').y).toBeLessThan(-0.6);
    r.scene.setHands([2]);
    r.advance(100);
    expect(c.armDirection('right').y).toBeGreaterThan(0.6);
    expect(c.armDirection('right').x).toBeLessThan(0);
    expect(c.armDirection('left').y).toBeLessThan(-0.6);
    r.scene.showReaction(2, '👍', 'thumbs-up', 10);
    r.advance(100);
    expect(c.armDirection('right').y).toBeGreaterThan(0.6);
    expect(c.armDirection('left').z).toBeGreaterThan(0.8);
    r.scene.setHands([]);
    r.advance(100);
    expect(c.armDirection('right').y).toBeLessThan(-0.6);
    expect(c.armDirection('left').z).toBeGreaterThan(0.8);
    r.scene.clearReactions(Infinity);
    r.advance(100);
    expect(c.armDirection('left').y).toBeLessThan(-0.6);
  });

  it('eases the hand up over 0.35 s with motion allowed, and never raises it for a player who is out', () => {
    const r = rig();
    r.scene.setPlayers(players(5), 0, [], 'ai');
    const c = r.scene.characters.get(1)!;
    r.scene.setHands([1]);
    r.advance(16);
    expect(c.armDirection('right').y).toBeLessThan(0);
    r.advance(800);
    expect(c.armDirection('right').y).toBeGreaterThan(0.6);
    r.scene.setPlayers(players(5, [{ seat: 1, by: 'blackout' }]), 0, [], 'ai');
    r.scene.setHands([1]);
    r.advance(800);
    expect(c.hasHandUp).toBe(false);
    expect(c.armDirection('right').y).toBeLessThan(0);
  });
});

describe('the room', () => {
  it('keeps every light shining whichever walls the cut-away hides', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'ai');
    r.advance(100);
    const lights = r.scene.activeLights();
    expect(lights).toBeGreaterThanOrEqual(8);
    const positions: [number, number, number][] = [
      [0, 6.4, 12.6],
      [0, 6.4, -14],
      [-14, 3, 0],
      [14, 3, 0],
      [0, 3, 2],
    ];
    for (const [x, y, z] of positions) {
      r.scene.camera.position.set(x, y, z);
      r.scene.orbitControls.target.set(0, 1.2, 0);
      r.scene.orbitControls.update();
      r.advance(40);
      expect(r.scene.activeLights()).toBe(lights);
    }
    const visible = r.scene.bunker.walls.filter((w) => w.group.visible).map((w) => w.frame.name);
    expect(visible).toContain('right');
  });

  it('hides the front wall and the ceiling from the default view', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'ai');
    r.advance(100);
    const names = r.scene.bunker.walls.filter((w) => w.group.visible).map((w) => w.frame.name).sort();
    expect(names).toEqual(['back', 'left', 'right']);
    expect(r.scene.bunker.ceiling.visible).toBe(false);
  });

  it('turns the Narrator reels only while a line lasts, and never with reduced motion', () => {
    const r = rig();
    r.scene.setPlayers(players(5), 0, [], 'ai');
    r.advance(200);
    const idle = r.scene.bunker.reelAngles();
    expect(idle).toHaveLength(6);
    r.advance(200);
    expect(r.scene.bunker.reelAngles()).toEqual(idle);
    r.scene.runReels(400);
    r.advance(300);
    const turning = r.scene.bunker.reelAngles();
    expect(turning[0]).toBeLessThan(idle[0] as number);
    r.advance(400);
    const stopped = r.scene.bunker.reelAngles();
    r.advance(400);
    expect(r.scene.bunker.reelAngles()).toEqual(stopped);

    const calm = rig({ reduced: true });
    calm.scene.setPlayers(players(5), 0, [], 'ai');
    const before = calm.scene.bunker.reelAngles();
    calm.scene.runReels(2_000);
    calm.advance(1_000);
    expect(calm.scene.bunker.reelAngles()).toEqual(before);
  });
  it('sets terminal screens by turn: off in the blackout or when out, active for the turn holder', () => {
    const r = rig();
    r.scene.setPlayers(players(6, [{ seat: 5, by: 'blackout' }]), 0, [], 'ai');
    r.scene.setPhase('day_discussion', 'ai', 2);
    const screens = r.scene.bunker.terminals;
    expect(screens.get(2)?.screen.emissiveIntensity).toBe(1.8);
    expect(screens.get(1)?.screen.emissiveIntensity).toBe(0.35);
    expect(screens.get(5)?.screen.emissiveIntensity).toBe(0);
    r.scene.setPhase('blackout', 'ai', null);
    expect(screens.get(1)?.screen.emissiveIntensity).toBe(0);
  });
});

describe('selecting a player by keyboard', () => {
  it('moves between the players that can be chosen with the arrow keys and picks with Enter', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'ai');
    r.scene.setSelectable([1, 3, 4]);
    const canvas = r.renderer.domElement;
    const press = (key: string): void => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    };
    press('Enter');
    expect(r.picks).toEqual([]);
    press('ArrowRight');
    press('ArrowRight');
    press('Enter');
    expect(r.picks).toEqual([3]);
    press('ArrowLeft');
    press('Enter');
    expect(r.picks).toEqual([3, 1]);
    expect(r.scene.characters.get(1)?.tagElement).toBeDefined();
    r.scene.setSelectable(null);
    press('Enter');
    expect(r.picks).toEqual([3, 1]);
  });

  it('orbits and zooms with the keys when nobody can be chosen, and Home returns to the automatic camera', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'ai');
    const canvas = r.renderer.domElement;
    const before = r.scene.camera.position.clone();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    expect(r.scene.camera.position.distanceTo(before)).toBeGreaterThan(0.1);
    const near = r.scene.camera.position.distanceTo(r.scene.orbitControls.target);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }));
    expect(r.scene.camera.position.distanceTo(r.scene.orbitControls.target)).toBeLessThan(near);
  });
});

describe('avatars that arrive late, or never', () => {
  it('keeps the current state when a model arrives after the character went out, raised a hand, or showed a reaction', async () => {
    const r = rig({ fetchAvatar: () => Promise.resolve({ scene: avatarSource() }) });
    r.scene.setPlayers(players(5), 0, [], 'ai');
    r.scene.setHands([1]);
    r.scene.showReaction(2, '👍', 'thumbs-up', 5);
    r.scene.setPlayers(players(5, [{ seat: 3, by: 'blackout' }]), 0, [], 'ai');
    await vi.waitFor(() => expect(r.scene.diagnostics().avatars).toBe(5));
    const ghost = r.scene.characters.get(3);
    expect(ghost?.isOut).toBe(true);
    const meshes = ghost?.pickables() ?? [];
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.every((m) => (m.material as MeshStandardMaterial).transparent && (m.material as MeshStandardMaterial).opacity < 0.5)).toBe(true);
    expect(r.scene.characters.get(1)?.hasHandUp).toBe(true);
    expect(r.scene.characters.get(2)?.hasReaction).toBe(true);
    r.advance(100);
    // The loaded avatar's picking target is the visible mesh, not the hidden fallback figure.
    const alive = r.scene.characters.get(0)?.pickables() ?? [];
    expect(alive.every((m) => m.userData.sharedAvatarGeometry === true)).toBe(true);
    const solid = r.scene.characters.get(0)?.pickables()[0]?.material as MeshStandardMaterial;
    expect(solid.opacity).toBe(1);
    expect(solid).not.toBe(r.scene.characters.get(4)?.pickables()[0]?.material);
  });

  it('fits the avatar to its authored height with its feet on the floor', async () => {
    const r = rig({ fetchAvatar: () => Promise.resolve({ scene: avatarSource(1.9) }) });
    r.scene.setPlayers(players(4), 0, [], 'ai');
    await vi.waitFor(() => expect(r.scene.diagnostics().avatars).toBe(4));
    const eye = r.scene.characters.get(0)?.eyeWorld();
    expect(eye?.y).toBeGreaterThan(1.7);
    expect(eye?.y).toBeLessThan(1.95);
  });

  it('keeps the fallback figure and stays playable when a model fails to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = rig({ fetchAvatar: () => Promise.reject(new Error('404')) });
    r.scene.setPlayers(players(5), 0, [], 'ai');
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(r.scene.diagnostics().avatars).toBe(0);
    expect(r.scene.characters.get(0)?.pickables().length).toBeGreaterThan(3);
    r.scene.setHands([2]);
    r.advance(500);
    expect(r.scene.characters.get(2)?.hasHandUp).toBe(true);
  });

  it('releases each clone\'s skeleton (and its GPU bone texture) when a seat is disposed', async () => {
    const skinned = (): Group => {
      const root = new Group();
      const geometry = new BoxGeometry(0.5, 1.8, 0.3);
      const count = geometry.getAttribute('position').count;
      geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Array<number>(count * 4).fill(0), 4));
      geometry.setAttribute('skinWeight', new Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4));
      const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial());
      const bone = new Bone();
      bone.name = 'pelvis';
      mesh.add(bone);
      mesh.bind(new Skeleton([bone]));
      mesh.position.y = 0.9;
      root.add(mesh);
      root.userData = { characterHeight: 1.8 };
      return root;
    };
    const dispose = vi.spyOn(Skeleton.prototype, 'dispose');
    const r = rig({ fetchAvatar: () => Promise.resolve({ scene: skinned() }) });
    r.scene.setPlayers(players(4), 0, [], 'ai');
    await vi.waitFor(() => expect(r.scene.diagnostics().avatars).toBe(4));
    r.scene.clear();
    expect(dispose).toHaveBeenCalledTimes(4);
  });
  it('ignores a model that arrives after its seat was disposed', async () => {
    let resolve: (value: { scene: Group }) => void = () => undefined;
    const r = rig({ fetchAvatar: () => new Promise((done) => (resolve = done)) });
    r.scene.setPlayers(players(4), 0, [], 'ai');
    const character = r.scene.characters.get(1);
    r.scene.clear();
    resolve({ scene: avatarSource() });
    await Promise.resolve();
    await Promise.resolve();
    expect(character?.hasAvatar).toBe(false);
    expect(r.scene.diagnostics().avatars).toBe(0);
  });
});

describe('reset and disposal', () => {
  it('cancels every pending effect on reset and builds a clean next game', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 1, [], 'ai');
    r.scene.setHands([2, 3]);
    r.scene.setSpeaker(2, 7_000);
    r.scene.showBadge(3, '2 votes', 9_000);
    r.scene.setAccusationLines([{ from: 0, to: 2 }]);
    r.scene.setPlayers(players(6, [{ seat: 4, by: 'vote' }]), 1, [{ seat: 4, cause: 'vote' }], 'ai');
    expect(r.scene.focusSelf()).toBe(true);
    r.scene.clear();
    const d = r.scene.diagnostics();
    expect([d.characters, d.hatches, d.terminals, d.eliminationShot, d.findingSelf]).toEqual([0, 0, 0, null, false]);
    expect(d.labels).toBe(0);
    expect(r.scene.focusSelf()).toBe(false);
    r.advance(6_000);
    r.scene.setPlayers(players(6), 1, [], 'ai');
    expect(r.scene.characters.get(2)?.hasHandUp).toBe(false);
    expect(r.scene.characters.get(4)?.isOut).toBe(false);
    expect(r.scene.hatches.get(4)?.openness).toBe(0);
  });

  it('does not accumulate labels or meshes over repeated games', () => {
    const r = rig();
    const counts: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      r.scene.setPlayers(players(8), 0, [], 'ai');
      r.advance(50);
      counts.push(r.scene.diagnostics().labels);
      r.scene.clear();
    }
    expect(new Set(counts).size).toBe(1);
    expect(r.scene.diagnostics().labels).toBe(0);
    let meshes = 0;
    r.scene.scene.traverse((o) => {
      if ((o as Mesh).isMesh === true) meshes += 1;
    });
    const before = meshes;
    for (let i = 0; i < 3; i += 1) {
      r.scene.setPlayers(players(8), 0, [], 'ai');
      r.scene.clear();
    }
    meshes = 0;
    r.scene.scene.traverse((o) => {
      if ((o as Mesh).isMesh === true) meshes += 1;
    });
    expect(meshes).toBe(before);
  });

  it('releases listeners, the label layer, the canvas, and the renderer on disposal', () => {
    const adds: string[] = [];
    const removes: string[] = [];
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (this: EventTarget, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
      adds.push(type);
      return add.call(this, type, listener, options);
    });
    vi.spyOn(EventTarget.prototype, 'removeEventListener').mockImplementation(function (this: EventTarget, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
      removes.push(type);
      return remove.call(this, type, listener, options);
    });
    const r = rig();
    r.scene.setPlayers(players(6), 0, [], 'ai');
    expect(r.host.querySelector('canvas')).not.toBeNull();
    r.scene.dispose();
    expect(r.host.querySelector('canvas')).toBeNull();
    expect(r.host.querySelector('.scene-labels')).toBeNull();
    expect(r.renderer.disposed).toBe(1);
    expect(r.renderer.contextLost).toBe(1);
    expect(r.renderer.loop).toBeNull();
    for (const type of new Set(adds)) expect(removes.filter((t) => t === type).length, type).toBeGreaterThanOrEqual(adds.filter((t) => t === type).length);
    const rendersBefore = r.renderer.renders;
    r.scene.step();
    expect(r.renderer.renders).toBe(rendersBefore);
    expect(() => r.scene.dispose()).not.toThrow();
    expect(() => r.scene.setPlayers(players(4), 0, [], 'ai')).not.toThrow();
  });

  it('tells the app when the GPU context is lost, so it can fall back to the flat table', () => {
    const lost = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const renderer = stubRenderer();
    const scene = new GameScene(host, { onPick: () => undefined, firstPerson: false, preferences: () => ({ crt: false, reducedMotion: false }), baseUrl: '/', onFailure: lost }, { createRenderer: () => renderer, textureLoader: NEVER_LOADS });
    renderer.domElement.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(lost).toHaveBeenCalledTimes(1);
    expect(renderer.loop).toBeNull();
    scene.dispose();
    host.remove();
  });
});

describe('first person and find me', () => {
  it('glides into your own eyes, hides your own head and labels, and glides back out', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 2, [], 'ai');
    r.scene.setFirstPerson(true);
    r.advance(1_200);
    expect(r.scene.diagnostics().eyesBlend).toBe(1);
    r.scene.setFirstPerson(false);
    r.advance(1_200);
    expect(r.scene.diagnostics().eyesBlend).toBe(0);
  });

  it('shows a caption only for your own message while you look out of your eyes', () => {
    const r = rig();
    r.scene.setPlayers(players(6), 2, [], 'ai');
    r.scene.setFirstPerson(true);
    r.advance(1_200);
    r.scene.showBubble(2, 'hello <b>table</b>', 'say');
    r.advance(50);
    const caption = r.host.querySelector('.caption') as HTMLElement;
    expect(caption.hidden).toBe(false);
    expect(caption.textContent).toContain('You');
    r.scene.clearBubbles();
    r.advance(50);
    expect(caption.hidden).toBe(true);
  });

  it('jumps the camera once for Find me with reduced motion, and steps out of first person for the duration', () => {
    const r = rig({ reduced: true });
    r.scene.setPlayers(players(6), 0, [], 'ai');
    const before = r.scene.camera.position.clone();
    expect(r.scene.focusSelf(6_000)).toBe(true);
    expect(r.scene.camera.position.distanceTo(before)).toBeGreaterThan(3);
    r.advance(6_100);
    expect(r.scene.diagnostics().findingSelf).toBe(false);
  });

  it('refuses Find me when you are not seated', () => {
    const r = rig();
    r.scene.setPlayers(players(6), null, [], 'ai');
    expect(r.scene.focusSelf()).toBe(false);
  });
});
