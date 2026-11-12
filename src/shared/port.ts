export const DEFAULT_PORT = 3000;

const MAX_PORT = 65535;
const PORT_PATTERN = /^[1-9][0-9]{0,4}$/;

export class PortConfigError extends Error {
  readonly setting = 'PORT';

  constructor(message: string) {
    super(message);
    this.name = 'PortConfigError';
  }
}

/** undefined or '' -> 3000; /^[1-9][0-9]{0,4}$/ and <= 65535 -> number; else throws. */
export function parsePort(value: string | undefined): number {
  if (value === undefined || value === '') {
    return DEFAULT_PORT;
  }
  if (PORT_PATTERN.test(value)) {
    const port = Number(value);
    if (port <= MAX_PORT) {
      return port;
    }
  }
  throw new PortConfigError(
    `Invalid PORT value ${JSON.stringify(value)}: expected an integer from 1 to 65535 with no sign, leading zero, decimal point, or surrounding whitespace.`,
  );
}
