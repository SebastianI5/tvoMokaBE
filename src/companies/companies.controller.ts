import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CompaniesService } from './companies.service';
import { Public } from '../common/decorators/public.decorator';
import { IsStrongPassword } from '../common/decorators/is-strong-password.decorator';

class RegisterCompanyDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  companyName!: string;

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
}

@ApiTags('companies')
@Controller('companies')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  /**
   * Public sign-up: creates a tenant and its first administrator.
   *
   * Throttled far more tightly than an ordinary auth route because each
   * success creates a tenant rather than merely a session.
   */
  @Public()
  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @Post('register')
  register(@Body() dto: RegisterCompanyDto) {
    return this.companies.register(dto);
  }
}
