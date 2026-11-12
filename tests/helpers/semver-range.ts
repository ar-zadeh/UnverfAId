/**
 * Minimal semver evaluator for the ranges used in `package.json` and the lockfile.
 *
 * Supported:
 * - exact versions: `1.2.3` or `=1.2.3`
 * - comparators: `>=`, `>`, `<=`, `<`
 * - caret ranges: `^X.Y.Z` with npm semantics for `^0.x`
 * - AND sets: comparators separated by whitespace (an operator may be followed by a space)
 * - OR sets: alternatives separated by `||`
 *
 * Unsupported syntax (`~`, `x`/`*` wildcards, hyphen ranges, partial versions,
 * prerelease or build tags inside a range) throws, so a new range form fails the
 * test that uses it instead of silently passing.
 *
 * Versions are plain `MAJOR.MINOR.PATCH`. A version with a prerelease tag
 * (`24.0.0-rc.1`) is well formed but never satisfies a range, because this
 * evaluator has no prerelease comparators. A malformed version throws.
 */

export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

const NUMERIC_PART = '(0|[1-9]\\d*)';
const VERSION_PATTERN = new RegExp(`^${NUMERIC_PART}\\.${NUMERIC_PART}\\.${NUMERIC_PART}$`);
const PRERELEASE_PATTERN = new RegExp(
  `^${NUMERIC_PART}\\.${NUMERIC_PART}\\.${NUMERIC_PART}-[0-9A-Za-z.-]+$`,
);

type Operator = '>=' | '>' | '<=' | '<' | '=';

interface Comparator {
  readonly operator: Operator;
  readonly version: Version;
}

/** Parses a plain `MAJOR.MINOR.PATCH` version. Throws on anything else. */
export function parseVersion(text: string): Version {
  const match = VERSION_PATTERN.exec(text);
  if (match === null) {
    throw new SyntaxError(`Malformed version ${JSON.stringify(text)}: expected MAJOR.MINOR.PATCH`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function compare(a: Version, b: Version): number {
  if (a.major !== b.major) {
    return a.major - b.major;
  }
  if (a.minor !== b.minor) {
    return a.minor - b.minor;
  }
  return a.patch - b.patch;
}

function comparatorMatches(version: Version, comparator: Comparator): boolean {
  const order = compare(version, comparator.version);
  switch (comparator.operator) {
    case '>=':
      return order >= 0;
    case '>':
      return order > 0;
    case '<=':
      return order <= 0;
    case '<':
      return order < 0;
    case '=':
      return order === 0;
  }
}

function caretComparators(base: Version): Comparator[] {
  const upper: Version =
    base.major > 0
      ? { major: base.major + 1, minor: 0, patch: 0 }
      : base.minor > 0
        ? { major: 0, minor: base.minor + 1, patch: 0 }
        : { major: 0, minor: 0, patch: base.patch + 1 };
  return [
    { operator: '>=', version: base },
    { operator: '<', version: upper },
  ];
}

/** Turns one AND set (no `||`) into comparators. Throws on unsupported syntax. */
function parseAndSet(set: string): Comparator[] {
  // Join an operator with the version that follows it: ">= 22.12.0" becomes ">=22.12.0".
  const normalized = set.trim().replace(/(>=|<=|>|<|=|\^)\s+/g, '$1');
  if (normalized.length === 0) {
    throw new SyntaxError('Empty comparator set in range');
  }
  const comparators: Comparator[] = [];
  for (const token of normalized.split(/\s+/)) {
    const caret = /^\^(.+)$/.exec(token);
    if (caret !== null) {
      comparators.push(...caretComparators(parseVersion(caret[1] ?? '')));
      continue;
    }
    const comparator = /^(>=|<=|>|<|=)?(.+)$/.exec(token);
    if (comparator === null) {
      throw new SyntaxError(`Unsupported range token ${JSON.stringify(token)}`);
    }
    const operator = (comparator[1] ?? '=') as Operator;
    comparators.push({ operator, version: parseVersion(comparator[2] ?? '') });
  }
  return comparators;
}

/**
 * Parses a range into OR alternatives, each an AND set of comparators.
 * Throws on any syntax outside the supported forms.
 */
export function parseRange(range: string): Comparator[][] {
  if (range.trim().length === 0) {
    throw new SyntaxError('Empty range');
  }
  return range.split('||').map(parseAndSet);
}

/**
 * True when `version` satisfies `range`. A prerelease version returns false.
 * Malformed versions and unsupported ranges throw.
 */
export function satisfies(version: string, range: string): boolean {
  if (PRERELEASE_PATTERN.test(version)) {
    parseRange(range);
    return false;
  }
  const parsed = parseVersion(version);
  return parseRange(range).some((alternative) =>
    alternative.every((comparator) => comparatorMatches(parsed, comparator)),
  );
}
