import { isOriginAllowed } from './csrf-origin';

/**
 * Tests the origin rule rather than the guard. `@nestjs/config` is ESM and
 * cannot be imported by this (CJS) Jest suite; the guard itself is covered
 * end-to-end in `test/csrf.e2e-spec.ts`, which runs on Vitest.
 */
describe('isOriginAllowed', () => {
  const ORIGIN = 'http://localhost:4200';

  it('accepts the configured origin', () => {
    expect(isOriginAllowed(ORIGIN, ORIGIN)).toBe(true);
  });

  it('rejects any other origin', () => {
    expect(isOriginAllowed('https://evil.example', ORIGIN)).toBe(false);
  });

  it('accepts a request with no Origin header', () => {
    // curl, a server-to-server call, a mobile client: nothing is silently
    // attaching a cookie on a user's behalf, which is what CSRF requires.
    expect(isOriginAllowed(undefined, ORIGIN)).toBe(true);
  });

  it('honours every origin in a comma-separated list', () => {
    const configured = 'http://localhost:4200, https://app.example.com';
    expect(isOriginAllowed('https://app.example.com', configured)).toBe(true);
    expect(isOriginAllowed('http://localhost:4200', configured)).toBe(true);
    expect(isOriginAllowed('https://other.example.com', configured)).toBe(
      false,
    );
  });

  it('ignores a trailing slash on either side', () => {
    // Browsers never send a trailing slash in Origin, so a configured value
    // written with one would otherwise reject every request from that origin.
    expect(isOriginAllowed(ORIGIN, `${ORIGIN}/`)).toBe(true);
  });

  it('rejects a subdomain of an allowed origin', () => {
    expect(
      isOriginAllowed(
        'https://evil.app.example.com',
        'https://app.example.com',
      ),
    ).toBe(false);
  });

  it('rejects an origin that merely starts with an allowed one', () => {
    // `https://app.example.com.evil.test` shares a prefix with the allowed
    // origin, which a `startsWith` check would wave through.
    expect(
      isOriginAllowed(
        'https://app.example.com.evil.test',
        'https://app.example.com',
      ),
    ).toBe(false);
  });

  it('distinguishes scheme and port', () => {
    expect(
      isOriginAllowed('http://localhost:4200', 'https://localhost:4200'),
    ).toBe(false);
    expect(isOriginAllowed('http://localhost:4201', ORIGIN)).toBe(false);
  });
});
