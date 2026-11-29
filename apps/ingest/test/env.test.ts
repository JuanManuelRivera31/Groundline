import { describe, expect, it } from 'vitest';
import { redactDatabaseUrl, scrubDatabaseUrl } from '../src/env.ts';

describe('redactDatabaseUrl', () => {
  it('masks only the password of a local URL', () => {
    expect(redactDatabaseUrl('postgres://groundline:secret@127.0.0.1:54329/groundline')).toBe('postgres://groundline:***@127.0.0.1:54329/groundline');
  });

  it('hides user, host and query of a remote URL', () => {
    const out = redactDatabaseUrl('postgresql://neondb_owner:npg_secret@ep-cool-name-123.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require');
    expect(out).toBe('postgresql://***@<remote>/neondb');
  });
});

describe('scrubDatabaseUrl', () => {
  it('removes the host, user and password from a driver message', () => {
    const url = 'postgresql://neondb_owner:npg_secret@ep-cool-name-123.us-east-1.aws.neon.tech/neondb';
    const out = scrubDatabaseUrl('getaddrinfo ENOTFOUND ep-cool-name-123.us-east-1.aws.neon.tech; password authentication failed for user "neondb_owner" (npg_secret)', url);
    expect(out).toBe('getaddrinfo ENOTFOUND ***; password authentication failed for user "***" (***)');
  });
});
