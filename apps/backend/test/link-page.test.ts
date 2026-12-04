import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LinkPageController, LINK_PAGE_CSP } from '../src/common/link-page.controller';

describe('GET /l link page', () => {
  let app: INestApplication;
  let url: string;
  // F5-00: the flake was the first Nest compile + supertest's per-request
  // ephemeral listen racing the default 10 s hook timeout when the whole suite
  // (20+ Nest-compiling files) runs in parallel. Compile once under an explicit
  // generous hook timeout and listen once; each test then only does a request.
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ controllers: [LinkPageController] }).compile();
    app = mod.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  }, 60_000);
  afterAll(() => app.close());

  it('serves HTML with a strict CSP and no inline script or style', async () => {
    const res = await request(url).get('/l');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).toBe(LINK_PAGE_CSP);
    expect(LINK_PAGE_CSP).toContain("default-src 'none'");
    expect(LINK_PAGE_CSP).toContain("script-src 'self'");
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.text).toMatch(/<script src="\/l\/app.js" defer><\/script>/);
    expect(res.text).not.toMatch(/<script>[^<]/);
    expect(res.text).not.toMatch(/<style|style="/);
    expect(res.text).not.toMatch(/\son[a-z]+="/);
    expect(Buffer.byteLength(res.text)).toBeLessThan(4096);
  });

  it('script reads the fragment only, validates it, and never writes HTML', async () => {
    const res = await request(url).get('/l/app.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('javascript');
    expect(res.text).toContain('location.hash');
    expect(res.text).not.toContain('location.search');
    expect(res.text).not.toContain('innerHTML');
    expect(res.text).toContain('[A-Za-z0-9_-]{43}');
    // POSTs only on explicit user action (submit / click), nothing on load.
    expect(res.text).toMatch(/addEventListener\("submit"[\s\S]*reset-password/);
    expect(res.text).toMatch(/addEventListener\("click"[\s\S]*verify-email/);
  });

  it('F6-01: item kind is strict, fetch-free and copies the volt:// link', async () => {
    const res = await request(url).get('/l/app.js');
    expect(res.text).toContain('#item');
    expect(res.text).toContain('[0-9a-f]{8}-[0-9a-f]{4}');
    expect(res.text).toContain('"volt://"+value');
    expect(res.text).toContain('Copy link');
    // item links never POST: the only fetches stay behind the reset and verify branches
    expect(res.text.match(/post\(/g)).toHaveLength(3); // definition + reset + verify
    expect(res.text).not.toContain('innerHTML');
  });

  it('serves the stylesheet', async () => {
    const res = await request(url).get('/l/app.css');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/css');
  });
});
