import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SendMessageDto {
  @ApiProperty({ description: 'Recipient employee UUID' })
  @IsUUID()
  @IsNotEmpty()
  recipientId!: string;

  @ApiProperty({
    description: 'Plain-text message body (1 to 1500 characters)',
    example: 'Customer confirmed ₹500 advance payment, please approve order.',
  })
  @IsString()
  @IsNotEmpty({ message: 'Message body cannot be empty' })
  @MinLength(1)
  @MaxLength(1500, { message: 'Message cannot exceed 1500 characters' })
  body!: string;

  @ApiPropertyOptional({ description: 'Optional linked Order UUID for instant context' })
  @IsOptional()
  @IsUUID()
  orderId?: string;
}

export class MessageThreadQueryDto {
  @ApiPropertyOptional({ default: 80, minimum: 1, maximum: 150 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(150)
  limit?: number;
}
