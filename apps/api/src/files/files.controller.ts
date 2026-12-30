import { Body, Controller, Delete, Get, Param, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import {
  CurrentAuth,
  CurrentMeta,
  RequireFeature,
  RequirePermissions,
  type AuthContext,
  type RequestMeta,
} from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FilesService } from './files.service';
import { downloadHeaders } from './upload-safety';

const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(160),
  contentBase64: z.string().min(1),
});

const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

@RequireFeature('delivery.projects')
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @RequirePermissions('delivery.files.create')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post()
  async upload(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(uploadSchema)) body: z.infer<typeof uploadSchema>,
  ) {
    return { file: await this.files.upload(auth, meta, body) };
  }

  @RequirePermissions('delivery.files.read')
  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listSchema)) query: z.infer<typeof listSchema>,
  ) {
    return this.files.list(auth, query);
  }

  @RequirePermissions('delivery.files.read')
  @Get(':id/download')
  async download(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { file, content } = await this.files.download(auth, meta, id);
    res.set(downloadHeaders(file.fileName, file.mimeType));
    res.send(content);
  }

  @RequirePermissions('delivery.files.delete')
  @Delete(':id')
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
  ) {
    return this.files.remove(auth, meta, id);
  }
}
