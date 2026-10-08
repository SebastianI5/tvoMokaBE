import { DEFAULT_ACCESS_TTL_MS, parseJwtTtlToMs } from './ttl.util';

describe('parseJwtTtlToMs', () => {
  it('parses minute, hour, second, and millisecond suffixes', () => {
    expect(parseJwtTtlToMs('15m')).toBe(15 * 60 * 1000);
    expect(parseJwtTtlToMs('1h')).toBe(60 * 60 * 1000);
    expect(parseJwtTtlToMs('900s')).toBe(900 * 1000);
    expect(parseJwtTtlToMs('500ms')).toBe(500);
  });

  it('parses plain numbers as seconds', () => {
    expect(parseJwtTtlToMs('900')).toBe(900 * 1000);
  });

  it('falls back on invalid input', () => {
    expect(parseJwtTtlToMs('not-a-ttl')).toBe(DEFAULT_ACCESS_TTL_MS);
    expect(parseJwtTtlToMs('')).toBe(DEFAULT_ACCESS_TTL_MS);
    expect(parseJwtTtlToMs(undefined)).toBe(DEFAULT_ACCESS_TTL_MS);
  });

  it('accepts a custom fallback', () => {
    expect(parseJwtTtlToMs('bad', 42)).toBe(42);
  });
});
