// In-game guide engine (build/07 section 8.1). A ring spotlights the real element while the
// rest of the screen dims, without blocking clicks; only the card takes input. One tour runs at a
// time with at most one pending tour. A `once` tour is marked seen when it starts.

import type { SafeStorage } from './platform.js';
import type { Rect } from './scene/types.js';

export const COACH_PREFIX = 'aah.coach.';
export const COACH_OFF_KEY = 'aah.coach.off';

export interface CoachStep {
  /** CSS selector, getter, or null for a centred card. */
  target: string | (() => Element | Rect | null) | null;
  title: string;
  /** Trusted HTML authored in tours.ts. */
  html: string;
  doneWhen?: () => boolean;
  cta?: string;
}

export interface Tour {
  id: string;
  steps: CoachStep[];
  once?: boolean;
  valid?: () => boolean;
}

export class Coach {
  private current: Tour | null = null;
  private pending: Tour | null = null;
  private index = 0;
  private readonly ring: HTMLElement;
  private readonly card: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly storage: SafeStorage,
  ) {
    root.innerHTML =
      '<div class="coach-ring"></div>' +
      '<div class="coach-card" role="dialog" aria-live="polite" aria-labelledby="coach-title">' +
      '<div class="coach-head"><span class="coach-counter"></span><b class="coach-title" id="coach-title"></b></div>' +
      '<div class="coach-body"></div>' +
      '<div class="coach-wait" hidden>◉ Waiting for you to do it (or press Next)</div>' +
      '<div class="coach-nav"><button type="button" class="link coach-off" title="Turn off in-game guidance">No more hints</button>' +
      '<div class="spacer"></div><button type="button" class="small coach-skip">Skip</button>' +
      '<button type="button" class="small primary coach-next">Next</button></div></div>';
    this.ring = root.querySelector('.coach-ring') as HTMLElement;
    this.card = root.querySelector('.coach-card') as HTMLElement;
    root.hidden = true;
    root.querySelector('.coach-off')?.addEventListener('click', () => {
      this.storage.set(COACH_OFF_KEY, '1');
      this.stop();
    });
    root.querySelector('.coach-skip')?.addEventListener('click', () => this.finish());
    root.querySelector('.coach-next')?.addEventListener('click', () => this.next());
  }

  /** True when the tour was seen, guidance is off, or storage cannot record marks. */
  seen(id: string): boolean {
    if (!this.storage.usable()) return true;
    return this.storage.get(COACH_OFF_KEY) === '1' || this.storage.get(`${COACH_PREFIX}${id}`) === '1';
  }

  isOff(): boolean {
    return this.storage.get(COACH_OFF_KEY) === '1';
  }

  runningId(): string | null {
    return this.current?.id ?? null;
  }

  pendingId(): string | null {
    return this.pending?.id ?? null;
  }

  run(tour: Tour): void {
    if (tour.steps.length === 0 || (tour.once === true && this.seen(tour.id))) return;
    if (this.current !== null) {
      if (this.current.valid !== undefined && !this.current.valid()) {
        this.end();
        this.begin(tour);
      } else {
        this.pending = tour;
      }
      return;
    }
    this.begin(tour);
  }

  cancelPending(): void {
    this.pending = null;
  }

  stop(): void {
    this.pending = null;
    this.end();
  }

  private begin(tour: Tour): void {
    if (tour.once === true) this.storage.set(`${COACH_PREFIX}${tour.id}`, '1');
    this.current = tour;
    this.index = 0;
    this.root.hidden = false;
    this.renderStep();
  }

  private end(): void {
    this.current = null;
    this.index = 0;
    this.root.hidden = true;
  }

  private finish(): void {
    this.end();
    const next = this.pending;
    this.pending = null;
    if (next !== null && (next.valid === undefined || next.valid()) && !(next.once === true && this.seen(next.id))) {
      this.begin(next);
    }
  }

  private next(): void {
    if (this.current === null) return;
    if (this.index >= this.current.steps.length - 1) {
      this.finish();
      return;
    }
    this.index += 1;
    this.renderStep();
  }

  private renderStep(): void {
    const tour = this.current;
    const step = tour?.steps[this.index];
    if (tour === null || step === undefined) return;
    const last = this.index === tour.steps.length - 1;
    (this.card.querySelector('.coach-counter') as HTMLElement).textContent = `${this.index + 1}/${tour.steps.length}`;
    (this.card.querySelector('.coach-title') as HTMLElement).textContent = step.title;
    (this.card.querySelector('.coach-body') as HTMLElement).innerHTML = step.html;
    (this.card.querySelector('.coach-wait') as HTMLElement).hidden = step.doneWhen === undefined;
    (this.card.querySelector('.coach-next') as HTMLElement).textContent = step.cta ?? (last ? 'Done' : 'Next');
    (this.card.querySelector('.coach-skip') as HTMLElement).hidden = last;
    this.layout();
  }

  /** Every animation frame while a tour runs. */
  tick(): void {
    const step = this.current?.steps[this.index];
    if (step === undefined) return;
    if (step.doneWhen?.() === true) {
      this.next();
      return;
    }
    this.layout();
  }

  private resolve(step: CoachStep): Rect | null {
    const target = step.target;
    if (target === null) return null;
    const found = typeof target === 'string' ? this.root.ownerDocument.querySelector(target) : target();
    if (found === null) return null;
    const box: Rect = 'getBoundingClientRect' in found ? found.getBoundingClientRect() : found;
    const view = this.root.ownerDocument.defaultView;
    const width = view?.innerWidth ?? 0;
    const height = view?.innerHeight ?? 0;
    if (box.width < 2 || box.height < 2) return null;
    if (box.left + box.width < 0 || box.top + box.height < 0 || box.left > width || box.top > height) return null;
    return box;
  }

  private layout(): void {
    const step = this.current?.steps[this.index];
    if (step === undefined) return;
    const view = this.root.ownerDocument.defaultView;
    const vw = view?.innerWidth ?? 1024;
    const vh = view?.innerHeight ?? 768;
    const card = this.card.getBoundingClientRect();
    const cw = card.width || 320;
    const ch = card.height || 160;
    const box = this.resolve(step);
    if (box === null) {
      this.ring.hidden = true;
      this.card.removeAttribute('data-arrow');
      this.card.style.left = `${Math.round((vw - cw) / 2)}px`;
      this.card.style.top = `${Math.round(vh * 0.6 - ch / 2)}px`;
      return;
    }
    this.ring.hidden = false;
    this.ring.style.left = `${box.left - 8}px`;
    this.ring.style.top = `${box.top - 8}px`;
    this.ring.style.width = `${box.width + 16}px`;
    this.ring.style.height = `${box.height + 16}px`;
    const gap = 16;
    const edge = 12;
    const places: { arrow: string; left: number; top: number; fits: boolean }[] = [
      { arrow: 'top', left: box.left + box.width / 2 - cw / 2, top: box.top + box.height + 8 + gap, fits: box.top + box.height + 8 + gap + ch + edge <= vh },
      { arrow: 'bottom', left: box.left + box.width / 2 - cw / 2, top: box.top - 8 - gap - ch, fits: box.top - 8 - gap - ch >= edge },
      { arrow: 'left', left: box.left + box.width + 8 + gap, top: box.top + box.height / 2 - ch / 2, fits: box.left + box.width + 8 + gap + cw + edge <= vw },
      { arrow: 'right', left: box.left - 8 - gap - cw, top: box.top + box.height / 2 - ch / 2, fits: box.left - 8 - gap - cw >= edge },
    ];
    const place = places.find((p) => p.fits) ?? places[0];
    if (place === undefined) return;
    const left = Math.min(Math.max(edge, place.left), Math.max(edge, vw - cw - edge));
    const top = Math.min(Math.max(edge, place.top), Math.max(edge, vh - ch - edge));
    this.card.style.left = `${Math.round(left)}px`;
    this.card.style.top = `${Math.round(top)}px`;
    this.card.dataset.arrow = place.arrow;
    const cx = box.left + box.width / 2 - left;
    const cy = box.top + box.height / 2 - top;
    this.card.style.setProperty('--ax', `${Math.round(Math.min(Math.max(18, cx), cw - 18))}px`);
    this.card.style.setProperty('--ay', `${Math.round(Math.min(Math.max(18, cy), ch - 18))}px`);
  }
}

/** Removes every guide mark, including the off switch (section 9.3, page 16). */
export function resetCoachMarks(storage: SafeStorage): void {
  for (const key of storage.keys(COACH_PREFIX)) storage.remove(key);
}
