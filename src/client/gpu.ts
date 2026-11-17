// Graphics card detection for the CRT screen (D-12). Without a graphics card the browser draws the 3D
// room in software (SwiftShader, llvmpipe, Microsoft Basic Render Driver) or offers no WebGL at all,
// and the CRT pipeline's extra full-screen passes make a slow picture slower. One throwaway context at
// start-up decides; it is released at once.

/** `hardware`: a graphics card. `software`: WebGL drawn by the CPU. `none`: no WebGL. */
export type GpuSupport = 'hardware' | 'software' | 'none';

const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|basic render|software/i;

/** True for the renderer names of the software rasterizers. */
export function isSoftwareRenderer(name: string): boolean {
  return SOFTWARE_RENDERER.test(name);
}

type GlContext = WebGLRenderingContext | WebGL2RenderingContext;

function context(doc: Document, strict: boolean): GlContext | null {
  const attributes: WebGLContextAttributes = { failIfMajorPerformanceCaveat: strict };
  const canvas = doc.createElement('canvas');
  const gl2 = canvas.getContext('webgl2', attributes) as WebGL2RenderingContext | null;
  if (gl2 !== null) return gl2;
  return doc.createElement('canvas').getContext('webgl', attributes) as WebGLRenderingContext | null;
}

function rendererName(gl: GlContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name: unknown = gl.getParameter(info !== null ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return typeof name === 'string' ? name : '';
}

function release(gl: GlContext): void {
  gl.getExtension('WEBGL_lose_context')?.loseContext();
}

/**
 * Asks the browser what draws WebGL on this device. A context that refuses `failIfMajorPerformanceCaveat`
 * but exists without it is software. An unexpected error counts as `hardware`, so the CRT setting is
 * only taken away when the answer is clear.
 */
export function detectGpu(doc: Document): GpuSupport {
  try {
    const fast = context(doc, true);
    if (fast !== null) {
      const software = isSoftwareRenderer(rendererName(fast));
      release(fast);
      return software ? 'software' : 'hardware';
    }
    const slow = context(doc, false);
    if (slow === null) return 'none';
    release(slow);
    return 'software';
  } catch {
    return 'hardware';
  }
}
