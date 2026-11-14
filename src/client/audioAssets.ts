/// <reference types="vite/client" />
// The recordings the game plays (build/07 section 11.6). They live in `src/client/assets/` (restored by
// `npm run assets:restore`) and Vite hashes and bundles only the files listed here. A missing file is not
// a build error: the matching sound is simply silent.

export interface AudioUrls {
  gunshot?: string;
  electrocution?: string;
  pleadMale?: string;
  pleadFemale?: string;
  hatch?: string;
  screamMale?: string;
  screamFemale?: string;
  music?: string;
}

const found = import.meta.glob(
  './assets/{night-gunshot,night-electrocution,plead-male,plead-female,hatch-opening,freesound_community-male-voice-screaming-loudly-6147,freesound_community-girl_scream-6465,menu-horror-thriller}.{mp3,wav}',
  { query: '?url', import: 'default', eager: true },
) as Record<string, string>;

function pick(file: string): string | undefined {
  return found[`./assets/${file}`];
}

export const AUDIO_URLS: AudioUrls = {
  gunshot: pick('night-gunshot.mp3'),
  electrocution: pick('night-electrocution.mp3'),
  pleadMale: pick('plead-male.mp3'),
  pleadFemale: pick('plead-female.mp3'),
  hatch: pick('hatch-opening.wav'),
  screamMale: pick('freesound_community-male-voice-screaming-loudly-6147.mp3'),
  screamFemale: pick('freesound_community-girl_scream-6465.mp3'),
  music: pick('menu-horror-thriller.mp3'),
};
