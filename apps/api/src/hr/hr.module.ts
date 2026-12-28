import { Module } from '@nestjs/common';
import { AttendanceController, LeaveController } from './attendance.controller';
import { AttendanceLeaveService } from './attendance-leave.service';
import { EmployeesService } from './employees.service';
import { HrController } from './hr.controller';
import { InternsService } from './interns.service';
import { PerformanceService } from './performance.service';
import { PublicCareersController, RecruitmentController } from './recruitment.controller';
import { RecruitmentService } from './recruitment.service';

@Module({
  controllers: [HrController, RecruitmentController, PublicCareersController, AttendanceController, LeaveController],
  providers: [EmployeesService, InternsService, RecruitmentService, AttendanceLeaveService, PerformanceService],
})
export class HrModule {}
