import { PartialType } from '@nestjs/swagger';
import { CreateAdminDashboardDto } from './create-admin-dashboard.dto.js';

export class UpdateAdminDashboardDto extends PartialType(CreateAdminDashboardDto) {}
