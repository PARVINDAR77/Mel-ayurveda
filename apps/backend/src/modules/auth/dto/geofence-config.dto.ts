import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateGeofenceConfigDto {
  @ApiProperty({ example: true, description: 'Master toggle to enable or disable real-time location-based login' })
  @IsBoolean()
  isEnabled!: boolean;

  @ApiPropertyOptional({ example: 'Melayurveda Head Office — Ahmedabad' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  officeName?: string;

  @ApiPropertyOptional({ example: 23.0468, description: 'Office center latitude (-90 to 90)', nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @ApiPropertyOptional({ example: 72.6378, description: 'Office center longitude (-180 to 180)', nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @ApiPropertyOptional({ example: 100, description: 'Allowed login radius in meters (10–5000, default 100)' })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(5000)
  radiusMeters?: number;

  @ApiPropertyOptional({
    example: 0,
    description: 'Optional maximum allowed GPS accuracy margin in meters (0 = allow any browser accuracy)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5000)
  maxAccuracyMeters?: number;

  @ApiPropertyOptional({
    example: false,
    description: 'Optional: Require non-exempt staff logins and token refreshes to originate from a whitelisted Office IP',
  })
  @IsOptional()
  @IsBoolean()
  requireOfficeIp?: boolean;
}

export class TestGeofenceDto {
  @ApiProperty({ example: 23.0469 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @ApiProperty({ example: 72.6379 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @ApiPropertyOptional({ example: 18 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100000)
  accuracyMeters?: number;
}
