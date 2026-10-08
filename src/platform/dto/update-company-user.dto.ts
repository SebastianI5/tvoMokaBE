import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsEnum, IsString } from 'class-validator';
import { UserStatus } from '../../users/enums/user-status.enum';

/** ACTIVE and DISABLED only; deletion has its own flow and safeguards. */
export type ToggleableUserStatus = UserStatus.ACTIVE | UserStatus.DISABLED;

export class UpdateCompanyUserStatusDto {
  @ApiProperty({ enum: [UserStatus.ACTIVE, UserStatus.DISABLED] })
  @IsEnum(UserStatus)
  status!: ToggleableUserStatus;
}

export class SetCompanyUserRolesDto {
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  roleCodes!: string[];
}
