// Records the practice tutorial's read-aloud clips with ElevenLabs (build/12 sections 8.2 and 13.9).
// Run with `npm run voice:tutorial` after changing lesson copy; `--force` re-records every clip, and
// `--dry-run` lists what would be recorded (and the characters it would use) without calling ElevenLabs.
// Each clip is recorded with word timings, so the beacon can wait for the word that names its
// control. A clip whose words, voice and model are unchanged, whose timings are present and whose
// file exists is kept, so a quota or network failure can resume without paying twice. Afterwards,
// every mp3 the manifest no longer names is deleted. The API key comes from .env and is never printed.

import 'dotenv/config';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { voiceLines } from '../src/client/tutorialLessons.js';

const VOICE = 'JBFqnCBsd6RMkjVDRZzb'; // "George"
const MODEL = 'eleven_multilingual_v2';
const FORMAT = 'mp3_44100_64';
const VOICE_SETTINGS = { stability: 0.55, similarity_boost: 0.75, style: 0.15, use_speaker_boost: true, speed: 1 };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'src', 'client', 'assets', 'tutorial-voice');
const MANIFEST = path.join(DIR, 'manifest.json');

interface Clip {
  text: string;
  file: string;
  words?: number[];
}

interface Manifest {
  voice: string;
  model: string;
  clips: Record<string, Clip>;
}

interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
}

interface TimedSpeech {
  audio_base64: string;
  alignment?: Alignment | null;
  normalized_alignment?: Alignment | null;
}

function readManifest(): Manifest | null {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) as Manifest;
  } catch {
    return null;
  }
}

function writeManifest(clips: Manifest['clips']): void {
  const manifest: Manifest = { voice: VOICE, model: MODEL, clips };
  fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * The start time of each space-separated word of `text`, rounded to 0.01 s, or null when the
 * alignment does not spell out exactly that text.
 */
function wordStarts(text: string, alignment: Alignment | null | undefined): number[] | null {
  if (alignment === null || alignment === undefined) return null;
  const { characters, character_start_times_seconds: times } = alignment;
  if (characters.join('') !== text || times.length !== characters.length) return null;
  const starts: number[] = [];
  characters.forEach((ch, i) => {
    if (ch !== ' ' && (i === 0 || characters[i - 1] === ' ')) starts.push(Math.round((times[i] ?? 0) * 100) / 100);
  });
  return starts.length === text.split(' ').length ? starts : null;
}

/** The clip's file name: its key with `@` (a theme variant, `speaker@crimson`) written as `.`, then a hash of what was recorded. */
function fileFor(clip: string, text: string): string {
  const hash = createHash('sha1').update(`${VOICE}|${MODEL}|timed|${text}`).digest('hex').slice(0, 8);
  return `${clip.replace('@', '.')}-${hash}.mp3`;
}

/** True when the clip can be kept as recorded: same words, voice and model, timings present, file on disk. */
function upToDate(old: Manifest | null, clip: string, text: string): boolean {
  const previous = old?.clips[clip];
  return (
    old !== null &&
    old.voice === VOICE &&
    old.model === MODEL &&
    previous?.text === text &&
    previous.file === fileFor(clip, text) &&
    previous.words !== undefined &&
    fs.existsSync(path.join(DIR, previous.file))
  );
}

/** Lists what a real run would record and drop, and the characters it would use. Calls nothing. */
function dryRun(force: boolean): void {
  const old = readManifest();
  const lines = voiceLines();
  const todo = Object.entries(lines).filter(([clip, text]) => force || !upToDate(old, clip, text));
  for (const [clip, text] of todo) {
    const why = old?.clips[clip] === undefined ? 'new' : old.clips[clip]?.text === text ? 'missing file or timings' : 'words changed';
    console.log(`record ${clip} (${why}, ${text.length} characters): ${text}`);
  }
  for (const clip of Object.keys(old?.clips ?? {})) if (!(clip in lines)) console.log(`drop ${clip}`);
  const characters = todo.reduce((sum, [, text]) => sum + text.length, 0);
  console.log(`Would record ${todo.length} clip${todo.length === 1 ? '' : 's'} using ${characters} characters.`);
}

async function main(): Promise<void> {
  const force = process.argv.includes('--force');
  if (process.argv.includes('--dry-run')) {
    dryRun(force);
    return;
  }
  const key = process.env.eleven_labs_api_key ?? process.env.ELEVENLABS_API_KEY;
  if (key === undefined || key === '') {
    console.error('Set eleven_labs_api_key in .env first.');
    process.exit(1);
  }
  const old = readManifest();
  const sameVoice = old !== null && old.voice === VOICE && old.model === MODEL;
  fs.mkdirSync(DIR, { recursive: true });

  const clips: Manifest['clips'] = {};
  /** On a failure, keep the earlier entries not reached yet, so the next run skips everything already paid for. */
  const saveSoFar = (): void => writeManifest({ ...(sameVoice ? old.clips : {}), ...clips });
  let recorded = 0;
  let characters = 0;
  for (const [clip, text] of Object.entries(voiceLines())) {
    const file = fileFor(clip, text);
    const kept = old?.clips[clip]?.words;
    if (!force && kept !== undefined && upToDate(old, clip, text)) {
      clips[clip] = { text, file, words: kept };
      continue;
    }
    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE}/with-timestamps?output_format=${FORMAT}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ text, model_id: MODEL, voice_settings: VOICE_SETTINGS }),
    });
    if (!response.ok) {
      saveSoFar();
      const body = await response.text().catch(() => '');
      console.error(`Recording ${clip} failed: ${response.status} ${body.slice(0, 300)}`);
      process.exit(1);
    }
    const speech = (await response.json()) as TimedSpeech;
    const words = wordStarts(text, speech.alignment) ?? wordStarts(text, speech.normalized_alignment);
    if (words === null) {
      saveSoFar();
      console.error(`Recording ${clip} failed: the word timings do not line up with its text.`);
      process.exit(1);
    }
    fs.writeFileSync(path.join(DIR, file), Buffer.from(speech.audio_base64, 'base64'));
    clips[clip] = { text, file, words };
    recorded += 1;
    characters += text.length;
    console.log(`Recorded ${clip}`);
  }
  writeManifest(clips);
  const named = new Set(Object.values(clips).map((c) => c.file));
  for (const entry of fs.readdirSync(DIR)) {
    if (entry.endsWith('.mp3') && !named.has(entry)) fs.rmSync(path.join(DIR, entry));
  }
  console.log(`Recorded ${recorded} clip${recorded === 1 ? '' : 's'} using ${characters} characters.`);
}

void main();
