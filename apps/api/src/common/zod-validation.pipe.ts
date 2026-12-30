import type { PipeTransform } from '@nestjs/common';
import { ValidationError } from '@scaleos/shared';
import { toValidationDetails } from '@scaleos/validation';
import type { ZodType } from 'zod';

export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new ValidationError('Request validation failed', toValidationDetails(result.error));
    }
    return result.data;
  }
}
