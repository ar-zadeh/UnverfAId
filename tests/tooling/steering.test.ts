import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Checks the steering files in .kiro/steering against FND-STEER-01 .. FND-STEER-08.
// The brief documents under build/ are read only to compare text. Assertions target the
// documents' content and front matter, not application source.

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STEERING_DIR = join(ROOT, '.kiro', 'steering');
const BUILD_DIR = join(ROOT, 'build');
const SPECS_DIR = join(ROOT, '.kiro', 'specs');
const SECTION_4_FILE = '00-kiro-implementation.md';

const MAX_BODY_LINES = 40;
// Four consecutive matching lines are a violation; three are allowed.
const COPY_WINDOW = 4;
const ALWAYS_FILES = ['product.md', 'structure.md', 'tech.md'];
const PROTOCOL_FILE = 'protocol.md';
const PROTOCOL_PATTERNS = ['src/shared/**/*.ts', 'src/server/validation.ts', 'src/client/net.ts'];
const TECH_SCRIPTS = ['dev', 'dev:server', 'dev:client', 'build', 'start', 'typecheck', 'test', 'assets:restore'];

// `build/` paths start at a path boundary: a parent folder in front of `build/` is not a match.
const BUILD_REF = /(?<![\w\/.-])build\/[A-Za-z0-9._\/-]+/g;
const PARENT_BEFORE_BUILD = /\/build\//;
const INCLUSION_SYNTAX = '#[[file:';
// The active-spec line in structure.md names a spec folder by its name, for example `.kiro/specs/01-contracts/`.
const ACTIVE_SPEC_LINE = /Active spec: \.kiro\/specs\/([A-Za-z0-9][A-Za-z0-9._-]*)\//;

type FrontValue = string | string[];

interface ParsedSteering {
  frontMatter: Record<string, FrontValue>;
  body: string[];
}

// ---------- parsing and checks (pure, used on real files and on in-memory fixtures) ----------

function unquote(value: string): string {
  const match = /^(["'])(.*)\1$/.exec(value);
  return match ? match[2] : value;
}

function parseScalar(raw: string): FrontValue {
  if (raw.startsWith('[')) {
    return JSON.parse(raw) as string[];
  }
  return unquote(raw);
}

export function parseSteering(text: string): ParsedSteering | undefined {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') {
    return undefined;
  }
  const close = lines.indexOf('---', 1);
  if (close < 0) {
    return undefined;
  }

  const frontMatter: Record<string, FrontValue> = {};
  let listKey: string | undefined;
  for (const raw of lines.slice(1, close)) {
    const item = /^\s*-\s*(.+?)\s*$/.exec(raw);
    if (item && listKey !== undefined) {
      const current = frontMatter[listKey];
      const list = Array.isArray(current) ? current : [];
      list.push(unquote(item[1]));
      frontMatter[listKey] = list;
      continue;
    }
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*?)\s*$/.exec(raw);
    if (!pair) {
      listKey = undefined;
      continue;
    }
    const [, key, value] = pair;
    if (value === '') {
      // A bare key starts a YAML-style list on the following "- item" lines.
      listKey = key;
      frontMatter[key] = [];
    } else {
      listKey = undefined;
      frontMatter[key] = parseScalar(value);
    }
  }

  const body = lines.slice(close + 1);
  while (body.length > 0 && body[body.length - 1].trim() === '') {
    body.pop();
  }
  return { frontMatter, body };
}

/** Body line count after the closing `---`. A final newline adds no line; trailing blank lines are not counted. */
export function bodyLineCount(text: string): number {
  return parseSteering(text)?.body.length ?? Number.NaN;
}

/** Names of steering files whose front matter declares `inclusion: always`. */
export function alwaysIncluded(files: ReadonlyMap<string, string>): string[] {
  return [...files]
    .filter(([, text]) => parseSteering(text)?.frontMatter.inclusion === 'always')
    .map(([name]) => name)
    .sort();
}

/** Problems with the protocol file's front matter. An empty list means it matches the spec. */
export function protocolProblems(text: string): string[] {
  const parsed = parseSteering(text);
  if (!parsed) {
    return ['front matter missing'];
  }
  const problems: string[] = [];
  if (parsed.frontMatter.inclusion !== 'fileMatch') {
    problems.push(`inclusion is ${JSON.stringify(parsed.frontMatter.inclusion)}, expected "fileMatch"`);
  }
  const patterns = parsed.frontMatter.fileMatchPattern;
  const actual = Array.isArray(patterns) ? [...patterns].sort() : [];
  const expected = [...PROTOCOL_PATTERNS].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    problems.push(`fileMatchPattern is ${JSON.stringify(patterns)}, expected exactly ${JSON.stringify(PROTOCOL_PATTERNS)}`);
  }
  return problems;
}

/** Joins body lines into one string with single spaces, so a phrase wrapped across lines still matches. */
export function flatten(body: readonly string[]): string {
  return body.join(' ').replace(/\s+/g, ' ');
}

export function missingMentions(text: string, required: ReadonlyArray<readonly [string, RegExp]>): string[] {
  return required.filter(([, pattern]) => !pattern.test(text)).map(([label]) => label);
}

/**
 * Problem with the spec folder named by the `Active spec:` line, or null when that folder exists
 * under `specsDir` and contains a requirements.md. Only existence is checked; nothing is written.
 */
export function activeSpecProblem(text: string, specsDir: string = SPECS_DIR): string | null {
  const match = ACTIVE_SPEC_LINE.exec(text);
  if (!match) {
    return 'no "Active spec: .kiro/specs/<name>/" line';
  }
  const name = match[1];
  const folder = join(specsDir, name);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    return `spec folder .kiro/specs/${name}/ does not exist`;
  }
  if (!existsSync(join(folder, 'requirements.md'))) {
    return `spec folder .kiro/specs/${name}/ has no requirements.md`;
  }
  return null;
}

/** Script names listed under the "Scripts in package.json:" heading of tech.md. */
export function scriptsNamedIn(body: readonly string[]): string[] {
  const header = body.findIndex((line) => /^\s*(-\s+)?Scripts in package\.json:/.test(line));
  if (header < 0) {
    return [];
  }
  const names: string[] = [];
  for (const line of body.slice(header + 1)) {
    const item = /^\s*-\s+([a-z][a-z0-9:_-]*):/.exec(line);
    if (!item) {
      break;
    }
    names.push(item[1]);
  }
  return names;
}

export function buildReferences(text: string): string[] {
  const refs: string[] = [];
  for (const match of text.matchAll(BUILD_REF)) {
    refs.push(match[0].replace(/[.,;:)\]]+$/, ''));
  }
  return refs;
}

/** Normalised copy-check line, or undefined for lines too short or made only of punctuation. */
function normaliseLine(line: string): string | undefined {
  const collapsed = line.replace(/\s+/g, ' ').trim();
  if (collapsed.length < 3 || /^[\W_]+$/.test(collapsed)) {
    return undefined;
  }
  return collapsed;
}

/** Every window of COPY_WINDOW consecutive normalised lines, joined with newlines. */
function copyWindows(lines: readonly string[]): string[] {
  const normal = lines.map(normaliseLine).filter((line): line is string => line !== undefined);
  const windows: string[] = [];
  for (let i = 0; i + COPY_WINDOW <= normal.length; i += 1) {
    windows.push(normal.slice(i, i + COPY_WINDOW).join('\n'));
  }
  return windows;
}

/** Section 4 of the implementation brief: from its `## 4.` heading up to the next `## ` heading. */
function withoutSection4(lines: readonly string[]): string[] {
  const start = lines.findIndex((line) => /^## 4\. /.test(line));
  if (start < 0) {
    throw new Error('section 4 heading not found in the brief');
  }
  let end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  if (end < 0) {
    end = lines.length;
  }
  return [...lines.slice(0, start), ...lines.slice(end)];
}

/** Copy windows from every build/ Markdown file, excluding assets and the section 4 templates. */
function buildCorpus(dir: string): Map<string, string> {
  const corpus = new Map<string, string>();
  for (const rel of listMarkdown(dir)) {
    let lines = readFileSync(join(dir, rel), 'utf8').split(/\r?\n/);
    if (rel === SECTION_4_FILE) {
      lines = withoutSection4(lines);
    }
    for (const window of copyWindows(lines)) {
      if (!corpus.has(window)) {
        corpus.set(window, `build/${rel}`);
      }
    }
  }
  return corpus;
}

/** Runs of COPY_WINDOW consecutive body lines that also appear in the brief corpus. */
export function findCopiedRuns(body: readonly string[], corpus: ReadonlyMap<string, string>): string[] {
  const hits: string[] = [];
  for (const window of copyWindows(body)) {
    const source = corpus.get(window);
    if (source !== undefined) {
      hits.push(`${source}: ${window.split('\n').join(' | ')}`);
    }
  }
  return hits;
}

function listMarkdown(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.endsWith('.md') && !path.startsWith('assets/'))
    .sort();
}

function loadSteering(dir: string = STEERING_DIR): Map<string, string> {
  const files = new Map<string, string>();
  for (const rel of listMarkdown(dir)) {
    files.set(rel, readFileSync(join(dir, rel), 'utf8'));
  }
  return files;
}

function requireParsed(files: ReadonlyMap<string, string>, name: string): ParsedSteering {
  const text = files.get(name);
  if (text === undefined) {
    throw new Error(`${name} is missing from .kiro/steering`);
  }
  const parsed = parseSteering(text);
  if (!parsed) {
    throw new Error(`${name} has no front matter`);
  }
  return parsed;
}

function packageScripts(): Record<string, string> {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  return pkg.scripts;
}

// ---------- fixtures ----------

const steering = loadSteering();
const corpus = buildCorpus(BUILD_DIR);

const PRODUCT_MENTIONS: ReadonlyArray<readonly [string, RegExp]> = [
  ['the rulebook owns gameplay', /rulebook owns gameplay/i],
  ['the protocol owns wire fields and visibility', /protocol owns wire fields and visibility/i],
  ['both game modes are preserved', /both (game )?modes/i],
  ['a game has 4 to 16 seats', /4[-–]16 seats/i],
  ['roles stay hidden until game over', /hidden roles until game over/i],
  ['phase timing is fixed', /fixed timing/i],
  ['the human UI shows the latest message only', /latest-message-only human UI/i],
  ['AI transcripts are role-filtered', /role-filtered AI transcripts/i],
  ['facts and winners come from server logic', /facts and winners come from server logic/i],
  ['narration is never the source of facts', /never generated narration/i],
];

const TECH_MENTIONS: ReadonlyArray<readonly [string, RegExp]> = [
  ['Node.js 24.x runtime', /Node\.js 24\.x/],
  ['TypeScript with ESM', /TypeScript with ESM/],
  ['Vite for the browser build', /\bVite\b for the browser build/],
  ['Express with ws for WebSocket transport', /Express with ws for WebSocket transport/],
  ['Three.js marked as planned', /Three\.js is planned/],
  ['Zod schemas at trust boundaries', /\bZod schemas at trust boundaries/],
  ['Vitest with deterministic fixtures', /Vitest with deterministic fixtures/],
  ['Seeded_RNG (mulberry32 in src/shared/random.ts)', /Seeded_RNG \(mulberry32 in src\/shared\/random\.ts\)/],
  ['client never imports from server', /src\/client\/ never imports from src\/server\//],
  ['shared imports neither client nor server code', /src\/shared\/ imports neither client nor server code/],
  ['server imports end in .js', /relative paths that end in \.js/],
];

const STRUCTURE_MENTIONS: ReadonlyArray<readonly [string, RegExp]> = [
  ['src/shared/ responsibility', /src\/shared\/: contracts and pure logic/],
  ['src/server/ responsibility', /src\/server\/: Express and ws server/],
  ['src/client/ responsibility', /src\/client\/: browser app/],
  ['tests/ responsibility', /tests\/: Vitest suites/],
  ['active spec folder', ACTIVE_SPEC_LINE],
  ['protocol owns wire fields and visibility', /build\/04-protocol-and-state\.md owns wire fields and visibility/],
  ['shared holds contracts derived from the protocol', /src\/shared\/ holds the contracts derived from it/],
];

const PROTOCOL_MENTIONS: ReadonlyArray<readonly [string, RegExp]> = [
  ['references build/04-protocol-and-state.md', /build\/04-protocol-and-state\.md/],
  ['rule: schema, sender, receiver, and contract tests change together', /Update schema, sender, receiver, and contract tests together/],
  ['rule: unknown keys fail validation', /Unknown keys fail validation/],
  ['rule: documented reserved fields remain inert', /Documented reserved fields remain inert/],
  ['rule: public and private projections are tested across roles, modes, phases, and reconnects', /public and private projections across roles, modes, phases, and reconnects/],
];

// ---------- tests ----------

describe('FND-STEER-01: product.md', () => {
  const parsed = requireParsed(steering, 'product.md');
  const text = flatten(parsed.body);

  it('FND-STEER-01: front matter declares inclusion always', () => {
    expect(parsed.frontMatter.inclusion).toBe('always');
  });

  it('FND-STEER-01: body states every product invariant', () => {
    expect(missingMentions(text, PRODUCT_MENTIONS)).toEqual([]);
  });

  it('FND-STEER-01: body without the seat range reports the seat invariant as missing', () => {
    const weakened = text.replace(/4-16 seats/, 'seats');
    expect(missingMentions(weakened, PRODUCT_MENTIONS)).toEqual(['a game has 4 to 16 seats']);
  });

  it('FND-STEER-01: body references build/README.md and build/11-decisions-and-release-gates.md', () => {
    const refs = buildReferences(text);
    expect(refs).toContain('build/README.md');
    expect(refs).toContain('build/11-decisions-and-release-gates.md');
  });

  it('FND-STEER-01: a body that drops the build/11 reference fails the reference check', () => {
    const refs = buildReferences(text.replace('build/11-decisions-and-release-gates.md', 'the decisions file'));
    expect(refs).not.toContain('build/11-decisions-and-release-gates.md');
  });
});

describe('FND-STEER-02: tech.md', () => {
  const parsed = requireParsed(steering, 'tech.md');
  const text = flatten(parsed.body);

  it('FND-STEER-02: front matter declares inclusion always', () => {
    expect(parsed.frontMatter.inclusion).toBe('always');
  });

  it('FND-STEER-02: body names the required technologies, Three.js as planned, and dependency boundaries', () => {
    expect(missingMentions(text, TECH_MENTIONS)).toEqual([]);
  });

  it('FND-STEER-02: body without Zod reports the Zod requirement as missing', () => {
    const weakened = text.replace(/\bZod\b/g, 'validation library');
    expect(missingMentions(weakened, TECH_MENTIONS)).toEqual(['Zod schemas at trust boundaries']);
  });

  it('FND-STEER-02: body without the Three.js planned marker reports it as missing', () => {
    const weakened = text.replace('Three.js is planned', 'Three.js is installed');
    expect(missingMentions(weakened, TECH_MENTIONS)).toEqual(['Three.js marked as planned']);
  });

  it('FND-STEER-02: the required scripts are listed, in the file order', () => {
    expect(scriptsNamedIn(parsed.body)).toEqual(TECH_SCRIPTS);
  });

  it('FND-STEER-02: every script named in tech.md exists in package.json scripts', () => {
    const scripts = packageScripts();
    const unknown = scriptsNamedIn(parsed.body).filter((name) => !Object.hasOwn(scripts, name));
    expect(unknown).toEqual([]);
  });

  it('FND-STEER-02: a tech.md that names lint, which package.json lacks, reports it as unknown', () => {
    const withLint = [...parsed.body, '  - lint: ESLint over the project.'];
    const scripts = packageScripts();
    const unknown = scriptsNamedIn(withLint).filter((name) => !Object.hasOwn(scripts, name));
    expect(unknown).toEqual(['lint']);
  });

  it('FND-STEER-02: a tech.md with the Scripts heading removed names no script at all', () => {
    const headingless = parsed.body.filter((line) => !/Scripts in package\.json:/.test(line));
    expect(scriptsNamedIn(headingless)).toEqual([]);
  });
});

describe('FND-STEER-03: structure.md', () => {
  const parsed = requireParsed(steering, 'structure.md');
  const text = flatten(parsed.body);

  it('FND-STEER-03: front matter declares inclusion always', () => {
    expect(parsed.frontMatter.inclusion).toBe('always');
  });

  it('FND-STEER-03: body states the four folder responsibilities, the active spec, and contract ownership', () => {
    expect(missingMentions(text, STRUCTURE_MENTIONS)).toEqual([]);
  });

  it('FND-STEER-03: body without the src/server/ responsibility reports it as missing', () => {
    const weakened = text.replace('src/server/: Express and ws server', 'server notes');
    expect(missingMentions(weakened, STRUCTURE_MENTIONS)).toEqual(['src/server/ responsibility']);
  });

  it('FND-STEER-03: the spec folder named in the active-spec line exists under .kiro/specs with a requirements.md', () => {
    expect(activeSpecProblem(text)).toBeNull();
  });

  it('FND-STEER-03: body without the active-spec line reports it as missing', () => {
    const weakened = text.replace('Active spec: ', 'Spec: ');
    expect(missingMentions(weakened, STRUCTURE_MENTIONS)).toEqual(['active spec folder']);
  });

  it('FND-STEER-03: an active-spec line naming a non-existent spec fails the active-spec check', () => {
    const problem = activeSpecProblem('- Active spec: .kiro/specs/does-not-exist/ (requirements.md, design.md, tasks.md).');
    expect(problem).not.toBeNull();
    expect(problem).toContain('does-not-exist');
  });

  it('FND-STEER-03: a structure text with no active-spec line is reported as missing', () => {
    const problem = activeSpecProblem('- src/shared/: contracts and pure logic used by both sides.');
    expect(problem).not.toBeNull();
    expect(problem).toContain('no "Active spec');
  });

  it('FND-STEER-03: an active-spec line naming an existing spec folder passes', () => {
    expect(activeSpecProblem('- Active spec: .kiro/specs/01-contracts/ (requirements.md, design.md, tasks.md).')).toBeNull();
  });
});

describe('FND-STEER-04: protocol.md', () => {
  const text = steering.get(PROTOCOL_FILE);
  if (text === undefined) {
    throw new Error('protocol.md is missing from .kiro/steering');
  }
  const parsed = requireParsed(steering, PROTOCOL_FILE);

  it('FND-STEER-04: inclusion is fileMatch with exactly the three patterns', () => {
    expect(protocolProblems(text)).toEqual([]);
  });

  it('FND-STEER-04: a front matter with an extra pattern is reported', () => {
    const extra = text.replace('"src/client/net.ts"]', '"src/client/net.ts", "src/client/hud.ts"]');
    expect(protocolProblems(extra).length).toBeGreaterThan(0);
  });

  it('FND-STEER-04: a front matter with a missing pattern is reported', () => {
    const fewer = text.replace(', "src/client/net.ts"]', ']');
    expect(protocolProblems(fewer).length).toBeGreaterThan(0);
  });

  it('FND-STEER-04: the YAML list form of fileMatchPattern is parsed to the same three patterns', () => {
    const yamlList = [
      '---',
      'inclusion: fileMatch',
      'fileMatchPattern:',
      '  - "src/shared/**/*.ts"',
      '  - "src/server/validation.ts"',
      '  - "src/client/net.ts"',
      '---',
      '# Protocol changes',
    ].join('\n');
    expect(protocolProblems(yamlList)).toEqual([]);
  });

  it('FND-STEER-04: the body mentions build/04-protocol-and-state.md and the four rules', () => {
    expect(missingMentions(flatten(parsed.body), PROTOCOL_MENTIONS)).toEqual([]);
  });

  it('FND-STEER-04: a body that drops the unknown-keys rule reports it as missing', () => {
    const weakened = flatten(parsed.body).replace('Unknown keys fail validation.', '');
    expect(missingMentions(weakened, PROTOCOL_MENTIONS)).toEqual([
      'rule: unknown keys fail validation',
    ]);
  });
});

describe('FND-STEER-05: plain paths, no file inclusion, no copied brief text', () => {
  it('FND-STEER-05: no steering file uses file-inclusion syntax', () => {
    const offenders = [...steering].filter(([, text]) => text.includes(INCLUSION_SYNTAX)).map(([name]) => name);
    expect(offenders).toEqual([]);
  });

  it('FND-STEER-05: an in-memory steering file with file-inclusion syntax is flagged', () => {
    const injected = new Map([['bad.md', `---\ninclusion: always\n---\n# Bad\n${INCLUSION_SYNTAX}x.md]]\n`]]);
    const offenders = [...injected].filter(([, text]) => text.includes(INCLUSION_SYNTAX)).map(([name]) => name);
    expect(offenders).toEqual(['bad.md']);
  });

  it('FND-STEER-05: no steering body references build/assets/', () => {
    const refs = [...steering.values()].flatMap((text) => buildReferences(text));
    expect(refs.filter((ref) => ref.startsWith('build/assets/'))).toEqual([]);
  });

  it('FND-STEER-05: an in-memory reference into build/assets/ is flagged', () => {
    const refs = buildReferences('Use build/assets/models/deck.glb for the table.');
    expect(refs.filter((ref) => ref.startsWith('build/assets/'))).toEqual(['build/assets/models/deck.glb']);
  });

  it('FND-STEER-05: no steering file copies 4 consecutive lines from a brief outside section 4', () => {
    const hits = [...steering].flatMap(([name, text]) => {
      const parsed = parseSteering(text);
      return parsed ? findCopiedRuns(parsed.body, corpus).map((hit) => `${name} -> ${hit}`) : [];
    });
    expect(hits).toEqual([]);
  });

  it('FND-STEER-05: a body that copies 4 consecutive lines from a brief is flagged', () => {
    const sample = [...corpus.keys()][0] ?? '';
    expect(sample.split('\n')).toHaveLength(COPY_WINDOW);
    const copied = ['# Copied section', ...sample.split('\n')];
    expect(findCopiedRuns(copied, corpus)).toHaveLength(1);
  });

  it('FND-STEER-05: a run of only 3 consecutive brief lines is allowed', () => {
    const sample = [...corpus.keys()][0] ?? '';
    const threeLines = sample.split('\n').slice(0, COPY_WINDOW - 1);
    expect(threeLines).toHaveLength(COPY_WINDOW - 1);
    expect(findCopiedRuns(threeLines, corpus)).toEqual([]);
  });

  it('FND-STEER-05: section 4 templates are excluded from the copy corpus', () => {
    const section4Lines = readFileSync(join(BUILD_DIR, SECTION_4_FILE), 'utf8').split(/\r?\n/);
    const start = section4Lines.findIndex((line) => /^## 4\. /.test(line));
    const section4Window = copyWindows(section4Lines.slice(start, start + 12))[0] ?? '';
    expect(section4Window).not.toBe('');
    expect(corpus.has(section4Window)).toBe(false);
  });
});

describe('FND-STEER-06: body length', () => {
  const files = ['product.md', 'tech.md', 'structure.md', PROTOCOL_FILE];

  it('FND-STEER-06: each of the four files has at most 40 body lines', () => {
    for (const name of files) {
      expect(bodyLineCount(steering.get(name) ?? ''), name).toBeLessThanOrEqual(MAX_BODY_LINES);
    }
  });

  it('FND-STEER-06: a 41-line body fails the limit', () => {
    const body = Array.from({ length: 41 }, (_, index) => `line ${index + 1}`).join('\n');
    expect(bodyLineCount(`---\ninclusion: always\n---\n${body}\n`)).toBe(41);
    expect(bodyLineCount(`---\ninclusion: always\n---\n${body}\n`)).toBeGreaterThan(MAX_BODY_LINES);
  });

  it('FND-STEER-06: a 40-line body passes and the final newline is not counted', () => {
    const body = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join('\n');
    expect(bodyLineCount(`---\ninclusion: always\n---\n${body}\n`)).toBe(40);
    expect(bodyLineCount(`---\ninclusion: always\n---\n${body}\n\n\n`)).toBe(40);
  });
});

describe('FND-STEER-07: build/ references resolve', () => {
  it('FND-STEER-07: every build/ path in every steering file exists', () => {
    const missing = [...steering].flatMap(([name, text]) =>
      buildReferences(text)
        .filter((ref) => !existsSync(join(ROOT, ref)))
        .map((ref) => `${name} -> ${ref}`),
    );
    expect(missing).toEqual([]);
  });

  it('FND-STEER-07: a fake build/no-such-file.md reference is flagged as missing', () => {
    const refs = buildReferences('See build/no-such-file.md for details.');
    expect(refs.filter((ref) => !existsSync(join(ROOT, ref)))).toEqual(['build/no-such-file.md']);
  });

  it('FND-STEER-07: brief documents are referenced only with the build/ prefix', () => {
    const offenders = [...steering].filter(([, text]) => PARENT_BEFORE_BUILD.test(text)).map(([name]) => name);
    expect(offenders).toEqual([]);
  });

  it('FND-STEER-07: a brief path with a parent folder in front of build/ is flagged', () => {
    expect(PARENT_BEFORE_BUILD.test('Read reference/build/04-protocol-and-state.md first.')).toBe(true);
    expect(PARENT_BEFORE_BUILD.test('Read build/04-protocol-and-state.md first.')).toBe(false);
  });
});

describe('FND-STEER-08: only product, tech, and structure are always included', () => {
  it('FND-STEER-08: exactly product.md, structure.md, and tech.md declare inclusion always', () => {
    expect(alwaysIncluded(steering)).toEqual(ALWAYS_FILES);
  });

  it('FND-STEER-08: protocol.md is not always included', () => {
    expect(alwaysIncluded(steering)).not.toContain(PROTOCOL_FILE);
  });

  it('FND-STEER-08: an in-memory extra file with inclusion always is flagged', () => {
    const withExtra = new Map(steering);
    withExtra.set('extra.md', '---\ninclusion: always\n---\n# Extra\nNot allowed.\n');
    expect(alwaysIncluded(withExtra)).toEqual(['extra.md', ...ALWAYS_FILES].sort());
  });
});
