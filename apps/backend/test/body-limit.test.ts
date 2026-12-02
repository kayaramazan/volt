import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Body, Controller, Module, Post, HttpCode } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { SYNC_PUSH_BODY_LIMIT_BYTES } from '@volt/shared';

import { configureBodyParsers } from '../src/common/body-limit';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';

@Controller('echo')
class EchoController {
  @Post()
  @HttpCode(200)
  echo(@Body() body: { pad?: string }) {
    return { len: body.pad?.length ?? 0 };
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

// No DB: boots a tiny Nest app with the same body-parser setup and filter as main.ts.
describe('JSON body limit (P-01)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(EchoModule, {
      logger: false,
      bodyParser: true,
      rawBody: true,
    });
    configureBodyParsers(app);
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts a body above the old 100 kB default and within 2 MiB', async () => {
    const pad = 'x'.repeat(1024 * 1024 + 512 * 1024); // 1.5 MiB
    const res = await request(app.getHttpServer()).post('/echo').send({ pad });
    expect(res.status).toBe(200);
    expect(res.body.len).toBe(pad.length);
  });

  it('answers 413 PAYLOAD_TOO_LARGE (not 500) for a body over the limit', async () => {
    const pad = 'x'.repeat(SYNC_PUSH_BODY_LIMIT_BYTES + 1024);
    const res = await request(app.getHttpServer()).post('/echo').send({ pad });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
