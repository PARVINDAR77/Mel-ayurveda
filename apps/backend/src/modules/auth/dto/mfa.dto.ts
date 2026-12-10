import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class VerifyMfaLoginDto {
  @ApiProperty({ description: 'Short-lived single-use MFA challenge token returned by POST /auth/login' })
  @IsString()
  @IsNotEmpty({ message: 'MFA challenge token is required' })
  @MaxLength(4096)
  mfaToken!: string;

  @ApiProperty({ example: '123456', description: '6-digit Authenticator TOTP code or XXXX-XXXX backup recovery code' })
  @IsString()
  @IsNotEmpty({ message: 'Verification code is required' })
  @MinLength(6, { message: 'Code must be at least 6 characters' })
  @MaxLength(16)
  code!: string;
}

export class EnableMfaDto {
  @ApiProperty({ description: 'Pending MFA setup token returned by POST /auth/mfa/setup' })
  @IsString()
  @IsNotEmpty({ message: 'MFA setup token is required' })
  @MaxLength(4096)
  setupToken!: string;

  @ApiProperty({ example: '123456', description: '6-digit code from your Authenticator app to confirm setup' })
  @IsString()
  @IsNotEmpty({ message: '6-digit authenticator code is required' })
  @MinLength(6)
  @MaxLength(10)
  code!: string;

  @ApiProperty({ description: 'Current account password for re-authentication' })
  @IsString()
  @IsNotEmpty({ message: 'Current password is required to enable 2FA' })
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}

export class DisableMfaDto {
  @ApiProperty({ description: 'Current account password for re-authentication' })
  @IsString()
  @IsNotEmpty({ message: 'Current password is required to disable 2FA' })
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ example: '123456', description: 'Valid 6-digit Authenticator code or XXXX-XXXX backup recovery code' })
  @IsString()
  @IsNotEmpty({ message: 'Authenticator or backup code is required to disable 2FA' })
  @MinLength(6)
  @MaxLength(16)
  code!: string;
}

export class RegenerateBackupCodesDto {
  @ApiProperty({ description: 'Current account password for re-authentication' })
  @IsString()
  @IsNotEmpty({ message: 'Current password is required' })
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ example: '123456', description: 'Current 6-digit Authenticator code' })
  @IsString()
  @IsNotEmpty({ message: 'Current 6-digit authenticator code is required' })
  @MinLength(6)
  @MaxLength(10)
  code!: string;
}
