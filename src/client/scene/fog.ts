// Ground fog (build/08 section 2.8): a mist that lies on the floor, thins with height, stays mostly
// clear around the table, and drifts in slow clouds. It replaces three's four fog shader chunks once,
// so every material compiled afterwards gets the new fog without being touched. three only uploads the
// uniforms of its own `Fog`, so the scene's fog is a plain `Fog(color, near, far)` whose numbers are
// reused: `near` carries the mist thickness (optical depth per metre at floor level) and `far` carries
// the cloud clock in seconds. Materials created with `fog: false` are unaffected.

import { Color, Fog, ShaderChunk } from 'three';

export const FOG_FALLOFF = 1.8;
export const FOG_CLEAR_INNER = 3.2;
export const FOG_CLEAR_OUTER = 9.5;
export const FOG_CLEAR_AMOUNT = 0.22;
export const FOG_CLOUD_SCALE = 0.24;
export const FOG_MAX_COVER = 0.93;
export const FOG_CLOCK_WRAP = 30_000;

function literal(value: number): string {
  return value.toFixed(4);
}

const VERTEX_PARS = `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorld;
#endif
`;

const VERTEX = `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogWorld = cameraPosition + transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
#endif
`;

const FRAGMENT_PARS = `
#ifdef USE_FOG
	uniform vec3 fogColor;
	uniform float fogNear;
	uniform float fogFar;
	varying float vFogDepth;
	varying vec3 vFogWorld;
	float groundHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
	float groundNoise( vec2 p ) {
		vec2 i = floor( p ); vec2 q = fract( p ); q = q * q * ( 3.0 - 2.0 * q );
		float a = groundHash( i ), b = groundHash( i + vec2( 1.0, 0.0 ) ), c = groundHash( i + vec2( 0.0, 1.0 ) ), d = groundHash( i + vec2( 1.0, 1.0 ) );
		return mix( mix( a, b, q.x ), mix( c, d, q.x ), q.y );
	}
	float groundCloud( vec2 p ) { return 0.55 * groundNoise( p ) + 0.3 * groundNoise( p * 2.1 + 7.3 ) + 0.15 * groundNoise( p * 4.3 + 1.7 ); }
#endif
`;

const FRAGMENT = `
#ifdef USE_FOG
	vec3 groundRay = vFogWorld - cameraPosition;
	float groundDist = length( groundRay );
	float groundY0 = max( cameraPosition.y, 0.0 );
	float groundY1 = max( vFogWorld.y, 0.0 );
	float groundDy = groundY1 - groundY0;
	float groundK = ${literal(FOG_FALLOFF)};
	float groundThrough = abs( groundDy ) > 0.002
		? ( exp( - groundK * groundY0 ) - exp( - groundK * groundY1 ) ) / ( groundK * groundDy )
		: exp( - groundK * groundY0 );
	float groundEdge = smoothstep( ${literal(FOG_CLEAR_INNER)}, ${literal(FOG_CLEAR_OUTER)}, length( vFogWorld.xz ) );
	float groundClear = mix( ${literal(FOG_CLEAR_AMOUNT)}, 1.0, groundEdge );
	vec2 groundDrift = vec2( fogFar * 0.035, fogFar * 0.02 );
	float groundPatch = groundCloud( vFogWorld.xz * ${literal(FOG_CLOUD_SCALE)} + groundDrift );
	float groundCloudy = mix( 0.3, 1.8, smoothstep( 0.25, 0.75, groundPatch ) );
	float groundTau = fogNear * groundThrough * groundDist * groundClear * groundCloudy;
	float fogFactor = min( 1.0 - exp( - groundTau ), ${literal(FOG_MAX_COVER)} );
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;

let installed = false;

/** Overwrites the four fog chunks. Safe to call repeatedly: it only acts the first time. */
export function installGroundFog(): void {
  if (installed) return;
  installed = true;
  const chunks = ShaderChunk as unknown as Record<string, string>;
  chunks.fog_pars_vertex = VERTEX_PARS;
  chunks.fog_vertex = VERTEX;
  chunks.fog_pars_fragment = FRAGMENT_PARS;
  chunks.fog_fragment = FRAGMENT;
}

export function groundFogInstalled(): boolean {
  return installed;
}

export class GroundFog {
  readonly fog: Fog;

  constructor(color = 0x000000, thickness = 0.5) {
    installGroundFog();
    this.fog = new Fog(color, thickness, 0);
  }

  /** `still` stops the cloud clock (reduced motion), so the mist stands still. */
  update(color: Color, thickness: number, dt: number, still: boolean): void {
    this.fog.color.copy(color);
    this.fog.near = thickness;
    if (!still) this.fog.far = (this.fog.far + dt) % FOG_CLOCK_WRAP;
  }
}

/** The fraction of a surface the mist covers for a given optical depth: bounded by `FOG_MAX_COVER`. */
export function mistCover(opticalDepth: number): number {
  return Math.min(1 - Math.exp(-Math.max(0, opticalDepth)), FOG_MAX_COVER);
}

/** Mist strength multiplier at a floor position: mostly clear around the table, full at the walls. */
export function mistClearing(distanceFromCentre: number): number {
  const t = Math.min(1, Math.max(0, (distanceFromCentre - FOG_CLEAR_INNER) / (FOG_CLEAR_OUTER - FOG_CLEAR_INNER)));
  const edge = t * t * (3 - 2 * t);
  return FOG_CLEAR_AMOUNT + (1 - FOG_CLEAR_AMOUNT) * edge;
}
