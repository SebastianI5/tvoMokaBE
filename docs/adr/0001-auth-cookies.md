# ADR 0001 — Cookie-based JWT auth

## Status

Accepted

## Context

White-label CRM deployments must own auth without third-party IdP lock-in in v1.

## Decision

- Access JWT (~15m) and opaque refresh token (~30d) in httpOnly `SameSite=lax` cookies
- JWT payload contains only `sub`; user + permissions loaded from DB in `JwtStrategy`
- Refresh tokens stored hashed in Postgres and rotated on each refresh
- CORS allows FE origin with `credentials: true`

## Consequences

- No tokens in localStorage
- FE must use `withCredentials: true`
- SSR must not transfer-cache credentialed HTTP responses
