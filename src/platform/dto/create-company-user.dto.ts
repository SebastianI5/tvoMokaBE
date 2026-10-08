import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsStrongPassword } from '../../common/decorators/is-strong-password.decorator';

export class CreateCompanyUserDto {
  @IsEmail()
  email!: string;

  @IsStrongPassword()
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  lastName?: string;

  /**
   * System roles, or roles belonging to the target company. OWNER and ROOT
   * are rejected by the service: the first has its own transfer rules, the
   * second is never assignable through an API.
   */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  roleCodes?: string[];

  /** Skips the email verification round-trip for assisted onboarding. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  activate?: boolean;
}
