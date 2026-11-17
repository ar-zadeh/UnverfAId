// Lesson card placement (build/12 section 6).
import { describe, expect, it } from 'vitest';
import { overlapArea, placeTutorialCallout, type TutorialRect } from '../../src/client/tutorialLayout.js';

/** A desktop room below a 56 px top bar. */
const ROOM: TutorialRect = { left: 0, top: 56, width: 1280, height: 744 };
const CARD = { width: 372, height: 300 };

const inside = (rect: TutorialRect, box: TutorialRect): boolean =>
  rect.left >= box.left && rect.top >= box.top && rect.left + rect.width <= box.left + box.width && rect.top + rect.height <= box.top + box.height;

describe('lesson card placement', () => {
  it('moves from beside the role card to above the message box', () => {
    const roleCard = { left: 12, top: 70, width: 300, height: 260 };
    const beside = placeTutorialCallout(roleCard, CARD, ROOM);
    expect(beside.arrow).toBe('left');
    expect(beside.left).toBeGreaterThanOrEqual(roleCard.left + roleCard.width);
    expect(overlapArea(beside, roleCard)).toBe(0);

    const compose = { left: 390, top: 640, width: 500, height: 140 };
    const above = placeTutorialCallout(compose, CARD, ROOM, [], compose, beside.key);
    expect(above.arrow).toBe('bottom');
    expect(above.top + above.height).toBeLessThanOrEqual(compose.top);
    expect(overlapArea(above, compose)).toBe(0);
  });

  it('picks a clear side rather than covering other controls', () => {
    const target = { left: 500, top: 300, width: 120, height: 80 };
    const control = { left: 640, top: 150, width: 400, height: 400 };
    const free = placeTutorialCallout(target, CARD, ROOM);
    expect(free.arrow).toBe('left');
    const placed = placeTutorialCallout(target, CARD, ROOM, [control]);
    expect(placed.arrow).toBe('right');
    expect(overlapArea(placed, control)).toBe(0);
    expect(overlapArea(placed, target)).toBe(0);
  });

  it('shortens itself above the mobile controls and respects an offset viewport', () => {
    const viewport = { left: 0, top: 40, width: 390, height: 600 };
    const compose = { left: 8, top: 470, width: 374, height: 160 };
    const placed = placeTutorialCallout(compose, { width: 366, height: 420 }, viewport);
    expect(placed.arrow).toBe('bottom');
    expect(placed.height).toBeLessThan(420);
    expect(placed.height).toBeGreaterThanOrEqual(150);
    expect(placed.top).toBeGreaterThanOrEqual(viewport.top + 12);
    expect(placed.top + placed.height).toBeLessThanOrEqual(compose.top - 18);
    expect(inside(placed, { left: 12, top: 52, width: 366, height: 576 })).toBe(true);
  });

  it('points into a panel from outside it', () => {
    const panel = { left: 900, top: 70, width: 360, height: 400 };
    const button = { left: 920, top: 200, width: 100, height: 30 };
    const placed = placeTutorialCallout(panel, { width: 372, height: 260 }, ROOM, [], button);
    expect(placed.arrow).toBe('right');
    expect(overlapArea(placed, panel)).toBe(0);
    // The arrow sits level with the button, not the panel's centre.
    expect(placed.top + placed.arrowY).toBe(button.top + button.height / 2);
  });

  it('slides beside a speaking character rather than hide the turn banner', () => {
    const character = { left: 600, top: 150, width: 80, height: 200 };
    const banner = { left: 440, top: 60, width: 400, height: 40, weight: 6 };
    const compose = { left: 390, top: 620, width: 500, height: 150 };
    const placed = placeTutorialCallout(character, { width: 372, height: 420 }, ROOM, [banner, compose]);
    expect(['left', 'right']).toContain(placed.arrow);
    expect(overlapArea(placed, banner)).toBe(0);
    expect(overlapArea(placed, character)).toBe(0);
    // It slid down below the banner: the centred spot beside the character would have covered it.
    expect(placed.top).toBeGreaterThanOrEqual(banner.top + banner.height);
    expect(placed.key).not.toBe(`${placed.arrow}@210`);
  });

  it('holds its spot through a near-tie while a character sways', () => {
    const card = { width: 372, height: 500 };
    const character = { left: 554, top: 300, width: 172, height: 120 };
    const sides = [
      { left: 1100, top: 300, width: 100, height: 100 },
      { left: 80, top: 300, width: 100, height: 100 },
    ];
    const first = placeTutorialCallout(character, card, ROOM, sides);
    expect(first.arrow).toBe('left');
    let key = first.key;
    for (const dx of [3, -3, 6, 2, 5]) {
      const swayed = { ...character, left: character.left + dx };
      const next = placeTutorialCallout(swayed, card, ROOM, sides, swayed, key);
      expect(next.key, `sway ${dx}`).toBe(first.key);
      key = next.key;
    }
    // Without the memory of the last spot the same sway flips the card to the other side.
    const swayed = { ...character, left: character.left + 3 };
    expect(placeTutorialCallout(swayed, card, ROOM, sides).arrow).toBe('right');
  });

  it('on a short screen steps along the message box rather than hide the turn banner', () => {
    const room = { left: 0, top: 50, width: 1100, height: 370 };
    const compose = { left: 200, top: 300, width: 500, height: 110 };
    const banner = { left: 380, top: 60, width: 200, height: 36, weight: 6 };
    const placed = placeTutorialCallout(compose, { width: 372, height: 200 }, room, [banner]);
    expect(placed.arrow).toBe('bottom');
    expect(overlapArea(placed, banner)).toBe(0);
    // The arrow still lands on the message box.
    const tip = placed.left + placed.arrowX;
    expect(tip).toBeGreaterThan(compose.left);
    expect(tip).toBeLessThan(compose.left + compose.width);
  });

  it('is centred only when there is no target', () => {
    const centred = placeTutorialCallout(null, CARD, ROOM);
    expect(centred).toMatchObject({ arrow: 'none', key: 'centre', left: (1280 - 372) / 2, top: 56 + (744 - 300) / 2 });
    const target = { left: 600, top: 400, width: 80, height: 80 };
    const placed = placeTutorialCallout(target, CARD, ROOM);
    expect(placed.key).not.toBe('centre');
    expect(placed.arrow).not.toBe('none');
  });
});
