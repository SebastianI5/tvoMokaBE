const DEFAULT_ACCESS_TTL_MS = 15 * 60 * 1000;

/**
 * Parses JWT-style TTL strings (e.g. 15m, 1h, 900s) or plain seconds into milliseconds.
 */
export function parseJwtTtlToMs(
  ttl: string | undefined | null,
  fallbackMs: number = DEFAULT_ACCESS_TTL_MS,
): number {
  if (ttl == null || !String(ttl).trim()) {
    return fallbackMs;
  }

  const trimmed = String(ttl).trim();

  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }

  const match = trimmed.match(/^(\d+)(ms|s|m|h|d)$/i);
  if (!match) {
    return fallbackMs;
  }

  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) {
    return fallbackMs;
  }

  switch (match[2].toLowerCase()) {
    case 'ms':
      return value;
    case 's':
      return value * 1000;
    case 'm':
      return value * 60 * 1000;
    case 'h':
      return value * 60 * 60 * 1000;
    case 'd':
      return value * 24 * 60 * 60 * 1000;
    default:
      return fallbackMs;
  }
}

export { DEFAULT_ACCESS_TTL_MS };
