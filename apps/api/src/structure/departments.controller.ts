import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, RequirePermissions, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { StructureService } from './structure.service';
import { FEATURES } from '@scaleon/types';

const listDepartmentsSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

const departmentFields = {
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, dashes or underscores')
    .nullable()
    .optional(),
  parentDepartmentId: z.string().uuid().nullable().optional(),
  managerUserId: z.string().uuid().nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
};

const createDepartmentSchema = z.object(departmentFields);
const updateDepartmentSchema = z.object({
  name: departmentFields.name.optional(),
  description: departmentFields.description,
  code: departmentFields.code,
  parentDepartmentId: departmentFields.parentDepartmentId,
  managerUserId: departmentFields.managerUserId,
  status: departmentFields.status,
  sortOrder: departmentFields.sortOrder,
});
const membersSchema = z.object({ userIds: z.array(z.string().uuid()).max(500) });

@RequireFeature(FEATURES.governanceDepartmentsTeams)
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly structure: StructureService) {}

  @RequirePermissions('platform.departments.read')
  @Get()
  async list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listDepartmentsSchema)) query: z.infer<typeof listDepartmentsSchema>,
  ) {
    return this.structure.listDepartments(auth, query);
  }

  @RequirePermissions('platform.departments.read')
  @Get(':id')
  async get(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.structure.getDepartment(auth, id);
  }

  @RequirePermissions('platform.departments.create')
  @Post()
  async create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(createDepartmentSchema)) body: z.infer<typeof createDepartmentSchema>,
  ) {
    return this.structure.createDepartment(auth, body, meta);
  }

  @RequirePermissions('platform.departments.update')
  @Patch(':id')
  async update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateDepartmentSchema)) body: z.infer<typeof updateDepartmentSchema>,
  ) {
    return this.structure.updateDepartment(auth, id, body, meta);
  }

  @RequirePermissions('platform.departments.delete')
  @Delete(':id')
  async archive(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta, @Param('id') id: string) {
    return this.structure.archiveDepartment(auth, id, meta);
  }

  @RequirePermissions('platform.departments.update')
  @Put(':id/members')
  async setMembers(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(membersSchema)) body: z.infer<typeof membersSchema>,
  ) {
    return this.structure.setDepartmentMembers(auth, id, body.userIds, meta);
  }
}
