import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { CompanyStatus } from '../../companies/enums/company-status.enum';

/**
 * Only ACTIVE and SUSPENDED are reachable here: PENDING_DELETION belongs to a
 * teardown flow with its own safeguards, not to a status toggle.
 */
export type ToggleableStatus = CompanyStatus.ACTIVE | CompanyStatus.SUSPENDED;

export class UpdateCompanyStatusDto {
  @ApiProperty({ enum: [CompanyStatus.ACTIVE, CompanyStatus.SUSPENDED] })
  @IsEnum(CompanyStatus)
  status!: ToggleableStatus;
}
