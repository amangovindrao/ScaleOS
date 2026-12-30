import { Module } from '@nestjs/common';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { TimeController, WorkflowsController } from './time.controller';
import { TimeService } from './time.service';
import { WorkflowsService } from './workflows.service';

@Module({
  controllers: [ProjectsController, TasksController, TimeController, WorkflowsController],
  providers: [ProjectsService, TasksService, TimeService, WorkflowsService],
  exports: [ProjectsService, TasksService, TimeService],
})
export class ProjectsModule {}
