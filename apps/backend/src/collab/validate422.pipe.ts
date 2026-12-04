import type { PipeTransform } from '@nestjs/common';
import type { ZodSchema } from 'zod';
import { AppError } from '../common/app.error';

/** Invalid collaboration input answers 422 (F5.md caps), unlike the 400 of older routes. */
export class Validate422<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    if (!r.success) throw new AppError('VALIDATION_ERROR', 422, undefined, { details: r.error.issues });
    return r.data;
  }
}
