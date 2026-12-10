import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class RescheduleFollowUpDto {
  @ApiProperty({
    description: 'New rescheduled callback timestamp in ISO 8601 format',
    example: '2026-11-26T16:00:00.000Z',
  })
  @IsDateString()
  @IsNotEmpty()
  scheduledTime: string;

  @ApiPropertyOptional({
    description: 'Reason for rescheduling or updated conversation notes',
    example: 'Customer requested afternoon callback instead of morning.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CancelFollowUpDto {
  @ApiPropertyOptional({ description: 'Optional cancellation reason' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class SnoozeFollowUpDto {
  @ApiPropertyOptional({ description: 'Minutes to snooze reminder (1 to 10080)', example: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10080)
  snoozeMinutes?: number;

  @ApiPropertyOptional({ description: 'Exact ISO 8601 timestamp to reschedule reminder' })
  @IsOptional()
  @IsDateString()
  scheduledTime?: string;
}
