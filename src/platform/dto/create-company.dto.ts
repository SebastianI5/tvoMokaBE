import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsStrongPassword } from '../../common/decorators/is-strong-password.decorator';

/**
 * Operator-driven onboarding, as an alternative to public sign-up.
 *
 * The owner's password is set here rather than emailed as an invitation
 * because this path exists for assisted onboarding, where the operator is
 * already in contact with the customer.
 */
export class CreateCompanyDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  companyName!: string;

  @IsEmail()
  ownerEmail!: string;

  @IsStrongPassword()
  ownerPassword!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  ownerFirstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  ownerLastName?: string;
}
