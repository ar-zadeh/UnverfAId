// The CRT effect (build/08 section 2.7): the 3D picture is rendered at 720 lines, graded like a surveillance
// monitor, and enlarged with linear filtering so edges and colour gradients stay smooth. The size is 720
// pixels on the short side measured in real render-target pixels, whatever the display's pixel density, so
// a high-DPI screen never doubles the internal resolution. The target is multisampled, so the edges of the
// 3D picture are antialiased before grading. Labels and the HUD are DOM layers outside this pipeline, so
// their text stays sharp. The scanline overlay is separate (`#crt-overlay`, styles).

import {
  HalfFloatType,
  LinearFilter,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const SCAN_LINES = 720;

/** Multisampling for the internal target, so geometry edges are antialiased before the picture is graded. */
const MSAA_SAMPLES = 4;

/** 720 pixels on the short side; a screen already smaller than that is never enlarged. */
export function internalSize(width: number, height: number): { width: number; height: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const scale = Math.min(1, SCAN_LINES / Math.min(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export const CRT_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

export const CRT_FRAGMENT = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 texel;
varying vec2 vUv;

// Top level of the palette: 0 to 63 is 64 values per channel (6 bits), dithered so gradients stay smooth.
const float COLOR_LEVELS = 63.0;
// Colour fringe at the middle of each screen edge, in texels: about 1.5 screen pixels on a 1080-line screen.
const float FRINGE_TEXELS = 1.0;
const float GLOW_THRESHOLD = 0.72;
const float GLOW_STRENGTH = 0.3;
// Glow ring radii in texels: 4.5 and about 11 screen pixels on a 1080-line screen.
const float GLOW_NEAR = 3.0;
const float GLOW_FAR = 7.5;
const int BAYER[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);

vec3 glowAt(float radius) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float angle = float(i) * 0.7853982;
    vec3 color = texture2D(tDiffuse, vUv + vec2(cos(angle), sin(angle)) * texel * radius).rgb;
    sum += max(color - GLOW_THRESHOLD, 0.0);
  }
  return sum / 8.0;
}

void main() {
  vec2 fromCentre = (vUv - 0.5) * 2.0;
  vec2 fringe = fromCentre * dot(fromCentre, fromCentre) * FRINGE_TEXELS * texel;
  vec3 color = vec3(
    texture2D(tDiffuse, vUv + fringe).r,
    texture2D(tDiffuse, vUv).g,
    texture2D(tDiffuse, vUv - fringe).b
  );
  color += (glowAt(GLOW_NEAR) + glowAt(GLOW_FAR)) * GLOW_STRENGTH;
  ivec2 cell = ivec2(gl_FragCoord.xy) % 4;
  float dither = (float(BAYER[cell.x + cell.y * 4]) + 0.5) / 16.0 - 0.5;
  color = floor(clamp(color, 0.0, 1.0) * COLOR_LEVELS + dither + 0.5) / COLOR_LEVELS;
  gl_FragColor = vec4(color, 1.0);
}
`;

export function createCrtShader(): { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string } {
  return {
    uniforms: { tDiffuse: { value: null }, texel: { value: new Vector2(1 / SCAN_LINES, 1 / SCAN_LINES) } },
    vertexShader: CRT_VERTEX,
    fragmentShader: CRT_FRAGMENT,
  };
}

export class CrtPipeline {
  private readonly composer: EffectComposer;
  private readonly target: WebGLRenderTarget;
  private readonly crtPass: ShaderPass;
  private readonly passes: { dispose?: () => void }[] = [];
  private disposed = false;

  constructor(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    // The composer clones this target for its second buffer, so both get the same filtering and samples.
    this.target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, samples: MSAA_SAMPLES });
    this.composer = new EffectComposer(renderer, this.target);
    // The composer defaults to the display's pixel ratio; the internal size is absolute.
    this.composer.setPixelRatio(1);
    const render = new RenderPass(scene, camera);
    const output = new OutputPass();
    this.crtPass = new ShaderPass(createCrtShader() as never);
    const copy = new ShaderPass(CopyShader);
    this.composer.addPass(render);
    this.composer.addPass(output);
    this.composer.addPass(this.crtPass);
    this.composer.addPass(copy);
    this.passes.push(render, output, this.crtPass, copy);
  }

  /** Resizes the internal target to 720 pixels on the short side and sets the shader's texel size from it. */
  setSize(width: number, height: number): void {
    const size = internalSize(width, height);
    this.composer.setSize(size.width, size.height);
    const target = this.composer.renderTarget1;
    (this.crtPass.uniforms.texel?.value as Vector2).set(1 / target.width, 1 / target.height);
  }

  /** The real dimensions of the internal render target. */
  get targetSize(): { width: number; height: number } {
    return { width: this.composer.renderTarget1.width, height: this.composer.renderTarget1.height };
  }

  get texel(): { x: number; y: number } {
    const value = this.crtPass.uniforms.texel?.value as Vector2;
    return { x: value.x, y: value.y };
  }

  render(dt: number): void {
    if (!this.disposed) this.composer.render(dt);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const pass of this.passes) pass.dispose?.();
    this.composer.dispose();
    this.target.dispose();
  }
}
