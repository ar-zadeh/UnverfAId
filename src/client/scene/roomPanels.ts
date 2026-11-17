// Everything in the bunker that is not photographed is painted on a canvas at start-up (build/08
// sections 3.16 and 3.17): rack faces, tape machines, signs, keypads, lockers, the table plate, the
// terminal screen, stencils, and the glow sprites. A `Painter` keeps three canvases in step: the
// colour picture, a height map that becomes the normal map, and an emissive glow map. When a canvas
// is not available (a test DOM, a blocked context) every call is a harmless no-op, so the room still
// builds with plain materials.

export const GREEN = '#4dff96';
export const AMBER = '#ffb648';
export const RED = '#ff4d3a';
/** Height-map level of a flat face. */
export const REST = 0.5;

/** Text painted into the scene, kept in one place. These are the reference game's signs, word for word. */
export const SIGNS = {
  controlRoom: 'SWITCH ROOM',
  backStencil: ['SECTOR G', 'COUNCIL CHAMBER'],
  backStencilSmall: ['B4'],
  frontStencil: ['SILENCE PROTOCOL', 'IN EFFECT'],
  sideDoor: 'NO RE-ENTRY',
  tapePlate: 'WARDEN',
  tapePlateSub: 'COUNCIL MAINFRAME',
  tapeBay: 'MAGNETIC TAPE UNIT',
  seatScreen: ['COUNCIL TERMINAL', 'LINK ........ SEALED', 'SILENCE PROTOCOL ON', 'MEMORY ...... NONE', '', '> AWAITING TURN'],
  keypad: 'LOCKED',
  breaker: ['MAIN BUS  480V', 'DANGER', 'HIGH VOLTAGE'],
  trolley: 'SOUND MONITOR',
  rackLabels: ['BUS A', 'BUS B', 'SYNC', 'CLOCK', 'RELAY', 'CORE 1', 'CORE 2', 'LINE', 'GATE', 'PHASE', 'CARRIER', 'STORE', 'SENSE', 'DRIVE'],
} as const;

type Ctx = CanvasRenderingContext2D;
type Random = () => number;

const noop = (): void => undefined;
const NULL_CONTEXT: Ctx = new Proxy(noop, {
  get: (_target, prop) => (prop === 'canvas' ? undefined : NULL_CONTEXT),
  set: () => true,
  apply: () => NULL_CONTEXT,
}) as unknown as Ctx;

export interface Surface {
  canvas: HTMLCanvasElement;
  ctx: Ctx;
  /** False when no 2D context exists and drawing is skipped. */
  real: boolean;
}

export function createSurface(width: number, height: number, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): Surface {
  const canvas = (doc ?? ({ createElement: () => ({}) } as unknown as Document)).createElement('canvas') as HTMLCanvasElement;
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  let ctx: Ctx | null = null;
  try {
    ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  } catch {
    ctx = null;
  }
  return { canvas, ctx: ctx ?? NULL_CONTEXT, real: ctx !== null };
}

function grey(level: number): string {
  const v = Math.round(Math.min(1, Math.max(0, level)) * 255);
  return `rgb(${v},${v},${v})`;
}

export class Painter {
  readonly colour: Surface;
  readonly relief: Surface;
  readonly glow: Surface;
  readonly width: number;
  readonly height: number;
  readonly glowScale: number;

  constructor(width: number, height: number, base: string, glowScale = 0.5) {
    this.width = width;
    this.height = height;
    this.glowScale = glowScale;
    this.colour = createSurface(width, height);
    this.relief = createSurface(width, height);
    this.glow = createSurface(width * glowScale, height * glowScale);
    this.colour.ctx.fillStyle = base;
    this.colour.ctx.fillRect(0, 0, width, height);
    this.relief.ctx.fillStyle = grey(REST);
    this.relief.ctx.fillRect(0, 0, width, height);
    this.glow.ctx.fillStyle = '#000';
    this.glow.ctx.fillRect(0, 0, this.glow.canvas.width, this.glow.canvas.height);
    this.glow.ctx.setTransform?.(glowScale, 0, 0, glowScale, 0, 0);
  }

  private layers(colour: string | null, level: number | null, glow: string | null): [Ctx, string][] {
    const list: [Ctx, string][] = [];
    if (colour !== null) list.push([this.colour.ctx, colour]);
    if (level !== null) list.push([this.relief.ctx, grey(level)]);
    if (glow !== null) list.push([this.glow.ctx, glow]);
    return list;
  }

  rect(x: number, y: number, w: number, h: number, colour: string | null, level: number | null = null, glow: string | null = null): void {
    for (const [ctx, style] of this.layers(colour, level, glow)) {
      ctx.fillStyle = style;
      ctx.fillRect(x, y, w, h);
    }
  }

  disc(x: number, y: number, r: number, colour: string | null, level: number | null = null, glow: string | null = null): void {
    for (const [ctx, style] of this.layers(colour, level, glow)) {
      ctx.fillStyle = style;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  line(x1: number, y1: number, x2: number, y2: number, width: number, colour: string | null, level: number | null = null, glow: string | null = null): void {
    for (const [ctx, style] of this.layers(colour, level, glow)) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  ring(x: number, y: number, r: number, width: number, colour: string | null, level: number | null = null, glow: string | null = null): void {
    for (const [ctx, style] of this.layers(colour, level, glow)) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  outline(x: number, y: number, w: number, h: number, width: number, colour: string | null, level: number | null = null, glow: string | null = null): void {
    for (const [ctx, style] of this.layers(colour, level, glow)) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.strokeRect(x, y, w, h);
    }
  }

  text(text: string, x: number, y: number, size: number, colour: string | null, glow: string | null = null, align: CanvasTextAlign = 'left', level: number | null = null): void {
    for (const [ctx, style] of this.layers(colour, level, glow)) {
      ctx.font = `bold ${size}px "Courier New", monospace`;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = style;
      ctx.fillText(text, x, y);
    }
  }

  /** A dark border, the inner plate inset 2 px, and a screw in each corner. */
  plate(x: number, y: number, w: number, h: number, colour: string, level = 0.62): void {
    this.rect(x, y, w, h, '#0a0b0c', 0.3);
    this.rect(x + 2, y + 2, w - 4, h - 4, colour, level);
    for (const [sx, sy] of [
      [x + 11, y + 11],
      [x + w - 11, y + 11],
      [x + 11, y + h - 11],
      [x + w - 11, y + h - 11],
    ] as const) {
      this.screw(sx, sy);
    }
  }

  screw(x: number, y: number, r = 4): void {
    this.disc(x, y, r, '#8f9498', 0.8);
    this.line(x - r * 0.7, y - r * 0.3, x + r * 0.7, y + r * 0.3, 1.4, '#2a2d30', 0.45);
  }

  lamp(x: number, y: number, r: number, colour: string, lit: boolean): void {
    this.disc(x, y, r + 2, '#0c0d0e', 0.72);
    this.disc(x, y, r, lit ? colour : '#2a2f2c', 0.85, lit ? colour : null);
  }

  /** Repaints only the glow of a lamp, so blinking never touches the picture. */
  setLamp(x: number, y: number, r: number, colour: string | null): void {
    const ctx = this.glow.ctx;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(x, y, r + 1.5, 0, Math.PI * 2);
    ctx.fill();
    if (colour !== null) {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Per-pixel noise and radial dark smudges. */
  wear(random: Random, grain = 14, smears = 10): void {
    const { ctx, canvas, real } = this.colour;
    if (real) {
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = image.data;
      for (let i = 0; i < data.length; i += 4) {
        const n = (random() - 0.5) * grain;
        data[i] = Math.min(255, Math.max(0, (data[i] as number) + n));
        data[i + 1] = Math.min(255, Math.max(0, (data[i + 1] as number) + n));
        data[i + 2] = Math.min(255, Math.max(0, (data[i + 2] as number) + n));
      }
      ctx.putImageData(image, 0, 0);
    }
    for (let i = 0; i < smears; i += 1) {
      const x = random() * this.width;
      const y = random() * this.height;
      const radius = this.width * (0.08 + random() * 0.22);
      const alpha = 0.08 + random() * 0.14;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, `rgba(0,0,0,${alpha})`);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
  }
}

// ---------------------------------------------------------------------------
// Instruments
// ---------------------------------------------------------------------------

function knob(p: Painter, x: number, y: number, r: number, random: Random): void {
  p.disc(x, y, r + 3, '#0a0b0c', 0.4);
  p.disc(x, y, r, '#3c4044', 0.8);
  p.disc(x, y, r * 0.62, '#5a5f64', 0.86);
  const angle = random() * Math.PI * 2;
  p.line(x, y, x + Math.cos(angle) * r * 0.85, y + Math.sin(angle) * r * 0.85, 2.4, '#e8e3cc', 0.95);
}

function trace(p: Painter, x: number, y: number, w: number, h: number, random: Random, cycles: number): void {
  p.rect(x, y, w, h, '#04130b', 0.35, '#06281a');
  for (let i = 1; i < 5; i += 1) p.line(x + (w * i) / 5, y, x + (w * i) / 5, y + h, 1, '#0f3b27', null, '#0f3b27');
  for (let i = 1; i < 3; i += 1) p.line(x, y + (h * i) / 3, x + w, y + (h * i) / 3, 1, '#0f3b27', null, '#0f3b27');
  const phase = random() * Math.PI * 2;
  for (let i = 0; i < 60; i += 1) {
    const t0 = i / 60;
    const t1 = (i + 1) / 60;
    const f = (t: number): number =>
      (Math.sin(Math.PI * 2 * cycles * t + phase) * 0.55 + Math.sin(Math.PI * 2 * cycles * 3.7 * t + phase) * 0.25 + (random() - 0.5) * 0.35) *
      Math.pow(Math.sin(Math.PI * t), 0.6);
    p.line(x + w * t0, y + h / 2 - f(t0) * h * 0.4, x + w * t1, y + h / 2 - f(t1) * h * 0.4, 2.6, '#7dffb0', null, '#7dffb0');
  }
}

function meter(p: Painter, x: number, y: number, w: number, h: number, unit: string, random: Random): void {
  p.rect(x, y, w, h, '#d9cfa4', 0.4, '#4f3a14');
  p.outline(x, y, w, h, 3, '#0a0b0c', 0.3);
  const cx = x + w / 2;
  const cy = y + h * 0.9;
  const r = h * 0.72;
  const arc = (from: number, to: number, colour: string): void => {
    for (let a = from; a < to; a += 0.03) {
      p.line(cx + Math.cos(a) * r, cy + Math.sin(a) * r, cx + Math.cos(a + 0.03) * r, cy + Math.sin(a + 0.03) * r, 3, colour);
    }
  };
  arc(1.22 * Math.PI, 1.66 * Math.PI, '#2b2316');
  arc(1.66 * Math.PI, 1.78 * Math.PI, '#a02a1c');
  const needle = (1.25 + random() * 0.5) * Math.PI;
  p.line(cx, cy, cx + Math.cos(needle) * r * 0.95, cy + Math.sin(needle) * r * 0.95, 2.2, '#111', 0.7);
  p.text(unit, cx, y + h * 0.42, 12, '#2b2316');
}

export type ModuleKind = 'lamps' | 'switches' | 'meters' | 'scope' | 'patch' | 'vent' | 'blank' | 'readout';
const MODULE_UNITS: Record<ModuleKind, number> = { lamps: 3, switches: 2, meters: 3, scope: 4, patch: 3, vent: 2, blank: 1, readout: 2 };
const MODULE_WEIGHT: [ModuleKind, number][] = [
  ['lamps', 5],
  ['switches', 4],
  ['meters', 3],
  ['scope', 3],
  ['patch', 4],
  ['vent', 2],
  ['blank', 2],
  ['readout', 2],
];

export interface RackLamp {
  x: number;
  y: number;
  r: number;
  colour: string;
}

export interface RackModule {
  kind: ModuleKind;
  /** Top and height as fractions of the face. */
  top: number;
  height: number;
  /** Jack positions as fractions of the face, for patch modules. */
  jacks: { fx: number; fy: number }[];
}

export interface RackPanel {
  painter: Painter;
  modules: RackModule[];
  lamps: RackLamp[];
}

const UNIT = 64;
const RACK_UNITS = 20;

/** One 512 x 1280 rack face. */
export function rackPanel(random: Random): RackPanel {
  const painter = new Painter(512, 1280, '#141516');
  const modules: RackModule[] = [];
  const lamps: RackLamp[] = [];
  let used = 0;
  let previous: ModuleKind | null = null;
  let labelIndex = Math.floor(random() * SIGNS.rackLabels.length);
  while (used < RACK_UNITS) {
    const left = RACK_UNITS - used;
    let kind: ModuleKind = 'blank';
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const total = MODULE_WEIGHT.reduce((s, [, w]) => s + w, 0);
      let pick = random() * total;
      let chosen: ModuleKind = 'blank';
      for (const [k, w] of MODULE_WEIGHT) {
        pick -= w;
        if (pick <= 0) {
          chosen = k;
          break;
        }
      }
      if (MODULE_UNITS[chosen] <= left && chosen !== previous) {
        kind = chosen;
        break;
      }
    }
    if (MODULE_UNITS[kind] > left) kind = 'blank';
    const units = MODULE_UNITS[kind];
    const y = used * UNIT;
    const module: RackModule = { kind, top: y / 1280, height: (units * UNIT) / 1280, jacks: [] };
    const label = SIGNS.rackLabels[labelIndex % SIGNS.rackLabels.length] as string;
    labelIndex += 1;
    paintModule(painter, module, y, units * UNIT, label, random, lamps);
    modules.push(module);
    used += units;
    previous = kind;
  }
  for (const x of [0, 494]) {
    painter.rect(x, 0, 18, 1280, '#3b3f43', 0.58);
    for (let y = 16; y < 1280; y += 32) painter.disc(x + 9, y, 3, '#08090a', 0.3);
  }
  painter.wear(random, 12, 8);
  return { painter, modules, lamps };
}

function paintModule(p: Painter, module: RackModule, y: number, h: number, label: string, random: Random, lamps: RackLamp[]): void {
  const x = 22;
  const w = 468;
  switch (module.kind) {
    case 'lamps': {
      p.plate(x, y + 2, w, h - 4, '#16181a');
      p.text(`${label} REGISTER`, x + 16, y + 20, 14, '#cfd2cc');
      for (let r = 0; r < 4; r += 1) {
        p.text(String(r * 4).padStart(2, '0'), 34, y + 44 + 36 * r + 18, 11, '#9a9d98');
        for (let c = 0; c < 16; c += 1) {
          const roll = random();
          const colour = roll < 0.72 ? GREEN : random() < 0.75 ? AMBER : RED;
          const lit = random() < 0.5;
          const lx = 54 + 27 * c;
          const ly = y + 44 + 36 * r + 18;
          p.lamp(lx, ly, 5, colour, lit);
          lamps.push({ x: lx, y: ly, r: 5, colour });
        }
      }
      break;
    }
    case 'switches': {
      const light = random() < 0.4;
      p.plate(x, y + 2, w, h - 4, light ? '#8a8774' : '#2a2e32');
      p.text(label, x + 16, y + 16, 13, '#101010');
      for (let i = 0; i < 12; i += 1) {
        const sx = 64 + 35 * i;
        p.lamp(sx, y + 40, 4, i % 5 === 4 ? RED : AMBER, random() < 0.45);
        p.disc(sx, y + 78, 9, '#1c1e20', 0.75);
        const up = random() < 0.5;
        p.line(sx, y + 78, sx, y + 78 + (up ? -13 : 13), 5.5, '#cfd2d4', 0.98);
        p.text(String(i + 1).padStart(2, '0'), sx, y + 110, 10, light ? '#101010' : '#cfd2cc');
      }
      break;
    }
    case 'meters': {
      p.plate(x, y + 2, w, h - 4, '#2f3338');
      for (let i = 0; i < 3; i += 1) meter(p, 50 + 146 * i, y + 22, 124, 96, ['dB', 'mA', 'kV', 'VU'][Math.floor(random() * 4)] as string, random);
      for (let i = 0; i < 6; i += 1) knob(p, 70 + 72 * i, y + 156, 14, random);
      break;
    }
    case 'scope': {
      p.plate(x, y + 2, w, h - 4, '#24272a');
      trace(p, 40, y + 20, 240, 176, random, 2);
      p.text(`SCOPE ${1 + Math.floor(random() * 8)}`, 300, y + 34, 15, '#cfd2cc');
      for (let r = 0; r < 2; r += 1) for (let c = 0; c < 3; c += 1) knob(p, 322 + c * 54, y + 80 + r * 62, 17, random);
      for (let i = 0; i < 3; i += 1) p.lamp(320 + i * 36, y + 220, 6, i === 2 ? RED : GREEN, random() < 0.7);
      break;
    }
    case 'patch': {
      p.plate(x, y + 2, w, h - 4, '#1d1f21');
      p.text('PATCH FIELD', x + 16, y + 18, 14, '#cfd2cc');
      for (let r = 0; r < 4; r += 1) {
        for (let c = 0; c < 14; c += 1) {
          const jx = 60 + 30.5 * c;
          const jy = y + 46 + 38 * r;
          p.disc(jx, jy, 8, '#3b3f43', 0.75);
          p.disc(jx, jy, 4.5, '#050606', 0.2);
          module.jacks.push({ fx: jx / 512, fy: jy / 1280 });
        }
      }
      break;
    }
    case 'vent': {
      p.plate(x, y + 2, w, h - 4, '#292c2f');
      for (let col = 0; col < 3; col += 1) {
        for (let s = 0; s < Math.floor((h - 24) / 11); s += 1) p.rect(48 + col * 142, y + 14 + s * 11, 120, 5, '#050606', 0.25);
      }
      break;
    }
    case 'readout': {
      p.plate(x, y + 2, w, h - 4, '#191a1c');
      p.text('8888.88', 60, y + 50, 40, '#2e1a06');
      const value = `${String(Math.floor(random() * 10000)).padStart(4, '0')}.${String(Math.floor(random() * 100)).padStart(2, '0')}`;
      p.text(value, 60, y + 50, 40, AMBER, AMBER);
      knob(p, 360, y + 54, 18, random);
      knob(p, 420, y + 54, 18, random);
      p.text(['CYCLE COUNT', 'ELAPSED', 'LOAD kW'][Math.floor(random() * 3)] as string, 40, y + 102, 13, '#cfd2cc');
      break;
    }
    default: {
      p.plate(x, y + 2, w, h - 4, '#33373b');
      p.rect(150, y + 18, 160, 28, '#a9a48c', 0.6);
      p.text(`UNIT ${10 + Math.floor(random() * 80)}-${['A', 'B', 'C', 'D'][Math.floor(random() * 4)]}`, 230, y + 32, 14, '#1c1b17', null, 'center');
    }
  }
}

export function tapeDeckPanel(random: Random): Painter {
  const p = new Painter(720, 560, '#757d72');
  p.plate(14, 14, 692, 532, '#7b8478');
  p.rect(176 - 13, 240, 26, 200, '#3d423c', 0.35);
  p.rect(544 - 13, 240, 26, 200, '#3d423c', 0.35);
  p.rect(310, 420, 100, 60, '#24272a', 0.7);
  for (let i = 0; i < 5; i += 1) p.rect(322 + i * 18, 424, 12, 50, '#c9ccce', 0.9);
  p.rect(250, 40, 220, 36, '#1b1c1d', 0.55);
  p.text(SIGNS.tapeBay, 360, 58, 17, '#d8d2b8', null, 'center');
  for (const x of [176, 544]) {
    p.disc(x, 200, 150, '#2b2f2a', 0.28);
    p.disc(x, 200, 26, '#9aa097', 0.8);
  }
  p.wear(random, 14, 9);
  return p;
}

export function tapeControlPanel(random: Random): Painter {
  const p = new Painter(720, 400, '#1c1e20');
  p.plate(10, 10, 700, 380, '#2b2f33');
  meter(p, 60, 40, 180, 112, 'VU', random);
  meter(p, 260, 40, 180, 112, 'VU', random);
  p.rect(480, 40, 190, 112, '#a9a48c', 0.6);
  p.text(SIGNS.tapePlate, 575, 76, 34, '#1c1b17', null, 'center');
  p.text(SIGNS.tapePlateSub, 575, 120, 14, '#1c1b17', null, 'center');
  const buttons: [string, boolean][] = [
    [GREEN, true],
    ['#d8d2b8', false],
    ['#d8d2b8', true],
    [AMBER, false],
    [AMBER, true],
    ['#d8d2b8', false],
    [RED, false],
    [RED, true],
  ];
  buttons.forEach(([colour, lit], i) => {
    const bx = 60 + i * 76;
    p.rect(bx, 200, 46, 46, '#101112', 0.4);
    p.rect(bx + 4, 204, 38, 38, lit ? colour : '#3a3d40', 0.7, lit ? colour : null);
  });
  for (let i = 0; i < 4; i += 1) for (let s = 0; s < 6; s += 1) p.rect(70 + i * 160, 290 + s * 11, 120, 5, '#050606', 0.25);
  p.wear(random, 12, 7);
  return p;
}

export function instrumentPanel(random: Random): Painter {
  const p = new Painter(368, 304, '#2a2d30');
  p.plate(8, 8, 352, 288, '#8d8a78');
  trace(p, 24, 24, 216, 180, random, 2);
  for (let i = 0; i < 3; i += 1) knob(p, 280, 60 + i * 56, 20, random);
  p.text(SIGNS.trolley, 24, 232, 15, '#1c1b17');
  for (let i = 0; i < 4; i += 1) p.lamp(40 + i * 28, 266, 5, i === 3 ? RED : GREEN, i !== 2);
  return p;
}

export function breakerPanel(random: Random): Painter {
  const p = new Painter(440, 600, '#4e5646');
  p.plate(10, 10, 420, 580, '#566050');
  p.outline(16, 16, 408, 568, 2, '#2a3026');
  p.rect(40, 30, 360, 40, '#a9a48c', 0.6);
  p.text(SIGNS.breaker[0], 220, 50, 18, '#1c1b17', null, 'center');
  for (let i = 0; i < 3; i += 1) {
    const cx = 100 + i * 120;
    p.disc(cx, 130, 37, '#d9cfa4', 0.45, '#3d2c10');
    p.line(cx, 150, cx + (random() - 0.5) * 50, 108, 2.4, '#111', 0.7);
  }
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 6; c += 1) {
      const bx = 50 + c * 60;
      const by = 210 + r * 80;
      p.rect(bx, by, 40, 56, '#1c1e20', 0.4);
      p.rect(bx + 8, by + (random() < 0.8 ? 6 : 28), 24, 22, '#cfd2d4', 0.9);
      p.lamp(bx + 20, by + 70, 5, random() < 0.8 ? GREEN : RED, true);
    }
  }
  p.rect(60, 400, 320, 150, '#d8a81e', 0.55);
  p.text(SIGNS.breaker[1], 220, 440, 22, '#101010', null, 'center');
  p.text(SIGNS.breaker[2], 220, 520, 13, '#101010', null, 'center');
  p.wear(random, 16, 12);
  return p;
}

export function keypadPanel(): Painter {
  const p = new Painter(144, 208, '#2a2d30');
  p.plate(4, 4, 136, 200, '#33373b');
  p.rect(16, 18, 112, 38, '#3a0a04', 0.35, '#3a0a04');
  p.text(SIGNS.keypad, 72, 37, 15, RED, RED, 'center');
  for (let r = 0; r < 4; r += 1) for (let c = 0; c < 3; c += 1) p.rect(22 + c * 36, 70 + r * 22, 28, 16, '#b7b3a2', 0.8);
  p.lamp(34, 180, 5, RED, true);
  p.lamp(60, 180, 5, GREEN, false);
  p.rect(84, 174, 40, 8, '#050606', 0.2);
  return p;
}

export function lockerPanel(random: Random, n: number): Painter {
  const p = new Painter(180, 760, '#46534b');
  p.rect(6, 6, 168, 748, '#4a5850', 0.6);
  for (let g = 0; g < 2; g += 1) for (let s = 0; s < 8; s += 1) p.rect(40, 40 + g * 480 + s * 14, 100, 6, '#050606', 0.25);
  p.rect(150, 380, 14, 70, '#22262a', 0.35);
  p.rect(146, 384, 8, 62, '#c9ccce', 0.9);
  p.text(String(n), 90, 200, 50, '#c9c7b4');
  p.wear(random, 18, 9);
  return p;
}

export function keyboardPanel(): Painter {
  const p = new Painter(256, 96, '#17181a');
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 14; c += 1) {
      if (r === 3 && c >= 4 && c < 10) continue;
      p.rect(9 + 17 * c + 4 * (r % 2), 8 + 21 * r, 13, 16, (7 * c + r) % 11 === 0 ? '#8c3a2e' : '#4a4d50', 0.95);
    }
  }
  p.rect(9 + 17 * 4 + 12, 8 + 63, 98, 16, '#4a4d50', 0.95);
  return p;
}

/** The terminal screen: one canvas used as colour and as glow, so only the green text shines. */
export function terminalScreen(): Surface {
  const s = createSurface(256, 176);
  const ctx = s.ctx;
  ctx.fillStyle = '#10301d';
  ctx.fillRect(0, 0, 256, 176);
  ctx.fillStyle = '#eaffef';
  ctx.fillRect(10, 10, 236, 20);
  ctx.font = 'bold 15px "Courier New", monospace';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#10301d';
  ctx.fillText(SIGNS.seatScreen[0], 18, 21);
  ctx.fillStyle = '#eaffef';
  SIGNS.seatScreen.slice(1).forEach((line, i) => ctx.fillText(line, 12, 50 + 22 * i));
  ctx.fillRect(162, 130, 11, 17);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  for (let y = 0; y < 176; y += 3) ctx.fillRect(0, y, 256, 1);
  return s;
}

export function tablePlate(random: Random): Painter {
  const p = new Painter(1024, 1024, '#7d8387');
  const ctx = p.colour.ctx;
  for (let i = 0; i < 520; i += 1) {
    const r = random() * 512 * 1.02;
    const start = random() * Math.PI * 2;
    const length = 0.4 + random() * 2.6;
    ctx.strokeStyle = random() < 0.5 ? `rgba(255,255,255,${0.03 + random() * 0.07})` : `rgba(0,0,0,${0.04 + random() * 0.09})`;
    ctx.lineWidth = 0.6 + random() * 1.6;
    ctx.beginPath();
    ctx.arc(512, 512, r, start, start + length);
    ctx.stroke();
  }
  for (let i = 0; i < 70; i += 1) {
    const x = random() * 1024;
    const y = random() * 1024;
    const a = random() * Math.PI * 2;
    const l = 10 + random() * 60;
    p.line(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, 0.8, 'rgba(255,255,255,0.08)', 0.42);
  }
  for (const r of [150, 352, 472]) p.ring(512, 512, r, 3, '#4a4f53', 0.3);
  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * Math.PI * 2;
    p.disc(512 + Math.cos(a) * 412, 512 + Math.sin(a) * 412, 9, '#9aa0a4', 0.85);
  }
  p.disc(512, 512, 60, '#5f656a', 0.6);
  p.disc(512, 512, 52, '#7d8387', 0.7);
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    p.rect(512 + Math.cos(a) * 36 - 4, 512 + Math.sin(a) * 36 - 4, 8, 8, '#1c1e20', 0.25);
  }
  p.wear(random, 10, 16);
  return p;
}

export function signPlate(text: string, w = 512, h = 112): Painter {
  const p = new Painter(w, h, '#c9c1a2');
  p.rect(0, 0, w, h, '#c9c1a2', REST, '#c9c1a2');
  p.outline(8, 8, w - 16, h - 16, 6, '#1b1b18', 0.4, '#000');
  p.text(text, w / 2, h / 2 + 2, 0.56 * h, '#1b1b18', '#000', 'center', 0.46);
  p.screw(22, h / 2);
  p.screw(w - 22, h / 2);
  return p;
}

export function hazardStripes(random: Random): Surface {
  const s = createSurface(512, 96);
  const ctx = s.ctx;
  ctx.fillStyle = '#b08a24';
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = '#17171a';
  for (let x = -96; x < 512 + 96; x += 96) {
    ctx.beginPath();
    ctx.moveTo(x, 96);
    ctx.lineTo(x + 48, 96);
    ctx.lineTo(x + 48 + 96, 0);
    ctx.lineTo(x + 96, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 900; i += 1) {
    ctx.fillStyle = `rgba(0,0,0,${0.3 + random() * 0.6})`;
    ctx.fillRect(random() * 512, random() * 96, 1 + random() * 3, 1 + random() * 2);
  }
  ctx.globalCompositeOperation = 'source-over';
  return s;
}

export function stencil(lines: readonly string[], random: Random, colour = '#d9d4bf'): Surface {
  const s = createSurface(1024, 128 * lines.length + 32);
  const ctx = s.ctx;
  ctx.fillStyle = colour;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => {
    let size = 118;
    ctx.font = `900 ${size}px "Arial Narrow", "Arial", sans-serif`;
    while (s.real && size > 20 && ctx.measureText(line).width > 980) {
      size -= 6;
      ctx.font = `900 ${size}px "Arial Narrow", "Arial", sans-serif`;
    }
    ctx.fillText(line, 512, 80 + 128 * i);
  });
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < lines.length; i += 1) ctx.fillRect(0, 80 + 128 * i - 2, 1024, 5);
  for (let i = 0; i < 2600; i += 1) ctx.fillRect(random() * 1024, random() * (128 * lines.length + 32), 1 + random() * 2, 1 + random() * 2);
  ctx.globalCompositeOperation = 'source-over';
  return s;
}

export function streaks(random: Random): Surface {
  const s = createSurface(256, 512);
  const ctx = s.ctx;
  ctx.filter = 'blur(3px)';
  for (let i = 0; i < 16; i += 1) {
    const x = random() * 256;
    const w = 3 + random() * 8;
    const gradient = ctx.createLinearGradient(0, 0, 0, 512);
    gradient.addColorStop(0, `rgba(40,28,18,${0.35 + random() * 0.4})`);
    gradient.addColorStop(1, 'rgba(40,28,18,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x, 0, w, 120 + random() * 392);
  }
  ctx.filter = 'none';
  return s;
}

export function shade(): Surface {
  const s = createSurface(4, 128);
  const gradient = s.ctx.createLinearGradient(0, 128, 0, 0);
  gradient.addColorStop(0, 'rgba(0,0,0,0.85)');
  gradient.addColorStop(0.25, 'rgba(0,0,0,0.42)');
  gradient.addColorStop(0.6, 'rgba(0,0,0,0.12)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  s.ctx.fillStyle = gradient;
  s.ctx.fillRect(0, 0, 4, 128);
  return s;
}

export function halo(): Surface {
  const s = createSurface(128, 128);
  const gradient = s.ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  s.ctx.fillStyle = gradient;
  s.ctx.fillRect(0, 0, 128, 128);
  return s;
}

export function lightShaft(): Surface {
  const s = createSurface(256, 256);
  if (!s.real) return s;
  const image = s.ctx.createImageData(256, 256);
  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      const across = x / 255;
      const down = y / 255;
      const alpha = Math.pow(Math.max(0, 1 - Math.abs(across - 0.5) / (0.2 + 0.3 * down)), 1.6) * Math.pow(1 - down, 1.3);
      const i = (y * 256 + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
      image.data[i + 3] = Math.round(alpha * 255);
    }
  }
  s.ctx.putImageData(image, 0, 0);
  return s;
}
