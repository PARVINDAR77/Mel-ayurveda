import { IsBoolean, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ToggleStatusDto {
  @ApiProperty({ example: false, description: 'True to activate, false to deactivate' })
  @IsBoolean()
  @IsNotEmpty()
  isActive!: boolean;

  @ApiPropertyOptional({ example: 'Employee on extended medical leave' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ResetPasswordDto {
  @ApiPropertyOptional({ example: 'NewSuperPass2026!', description: 'New strong password for the employee account (min 10 chars)' })
  @IsOptional()
  @IsString()
  @MinLength(10, { message: 'Password must be at least 10 characters long' })
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,}$/, {
    message: 'Password must include uppercase, lowercase, a number, and a special character',
  })
  newPassword?: string;

  @ApiPropertyOptional({ example: 'NewSuperPass2026!', description: 'Alias for newPassword (min 10 chars)' })
  @IsOptional()
  @IsString()
  @MinLength(10, { message: 'Password must be at least 10 characters long' })
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,}$/, {
    message: 'Password must include uppercase, lowercase, a number, and a special character',
  })
  password?: string;
}
