import fs from 'node:fs';
import dotenv from 'dotenv';

/**
 * A `.env` read failure other than a missing file. The message and fields carry
 * only the path and the error code, never file contents, so secrets stay out of logs.
 */
export class EnvFileError extends Error {
  readonly code: string;
  readonly path: string;

  constructor(path: string, code: string) {
    super(`Cannot read environment file ${path}: ${code}`);
    this.name = 'EnvFileError';
    this.code = code;
    this.path = path;
  }
}

/**
 * Parses the `.env` file at `path` with dotenv.parse. Returns undefined when the
 * file does not exist. Any other read error throws an EnvFileError.
 */
export function readEnvFile(path: string): Record<string, string> | undefined {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(path);
  } catch (error: unknown) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'ENOENT') {
      return undefined;
    }
    throw new EnvFileError(path, typeof code === 'string' && code !== '' ? code : 'UNKNOWN');
  }
  return dotenv.parse(bytes);
}

/**
 * Copies each parsed key into `target` only when `target` has no own property
 * with that name. A process value, including '', keeps precedence over the file.
 * Mutates and returns `target`. `undefined` parsed input leaves `target` unchanged.
 */
export function applyEnvFile(
  target: Record<string, string | undefined>,
  parsed: Record<string, string> | undefined,
): typeof target {
  if (parsed === undefined) {
    return target;
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (!Object.hasOwn(target, key)) {
      // defineProperty, not assignment: a key named __proto__ must become an own
      // data property instead of invoking the prototype setter.
      Object.defineProperty(target, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return target;
}
