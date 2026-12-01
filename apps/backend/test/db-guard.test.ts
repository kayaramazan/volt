import { describe, it, expect, afterEach } from 'vitest';
import { assertThrowawayDb } from './db-guard';

describe('assertThrowawayDb', () => {
  const saved = { u: process.env.DATABASE_URL, p: process.env.VOLT_TEST_DB_PORT };
  afterEach(() => {
    for (const [k, v] of [['DATABASE_URL', saved.u], ['VOLT_TEST_DB_PORT', saved.p]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('accepts the throwaway url', () => {
    process.env.DATABASE_URL = 'postgresql://volt:x@127.0.0.1:55001/volt_test';
    process.env.VOLT_TEST_DB_PORT = '55001';
    expect(() => assertThrowawayDb()).not.toThrow();
  });

  it('rejects the dev database and port 5432', () => {
    process.env.DATABASE_URL = 'postgresql://volt:x@localhost:5432/volt';
    process.env.VOLT_TEST_DB_PORT = '5432';
    expect(() => assertThrowawayDb()).toThrow(/throwaway/);
  });

  it('rejects when the port marker is missing or mismatched', () => {
    process.env.DATABASE_URL = 'postgresql://volt:x@127.0.0.1:55001/volt_test';
    delete process.env.VOLT_TEST_DB_PORT;
    expect(() => assertThrowawayDb()).toThrow();
    process.env.VOLT_TEST_DB_PORT = '55002';
    expect(() => assertThrowawayDb()).toThrow();
  });
});
