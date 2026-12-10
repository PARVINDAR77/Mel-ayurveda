import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaymentMode } from '@prisma/client';
import { OrderItemDto } from '../../orders/dto/create-draft-order.dto';

export class ReapproveFollowupDto {
  @ApiProperty({ example: 'Rajabhai Patel', description: 'Verified/edited customer full name' })
  @IsString()
  @IsNotEmpty()
  customerName!: string;

  @ApiProperty({ example: '8780203152', description: 'Primary 10-digit mobile number' })
  @IsString()
  @IsNotEmpty()
  phoneNumber!: string;

  @ApiPropertyOptional({ example: '9825011223' })
  @IsOptional()
  @IsString()
  alternatePhone?: string;

  @ApiProperty({ example: 'Derdi Janbai, Lathi', description: 'Verified shipping address' })
  @IsString()
  @IsNotEmpty()
  shippingAddress!: string;

  @ApiProperty({ example: 'Dhasa', description: 'City / District' })
  @IsString()
  @IsNotEmpty()
  city!: string;

  @ApiPropertyOptional({ example: 'Gujarat' })
  @IsOptional()
  @IsString()
  state?: string;

  @ApiPropertyOptional({ example: '365435' })
  @IsOptional()
  @IsString()
  pincode?: string;

  @ApiPropertyOptional({ enum: PaymentMode, default: PaymentMode.CASH_ON_DELIVERY })
  @IsOptional()
  @IsEnum(PaymentMode)
  paymentMode?: PaymentMode;

  @ApiPropertyOptional({
    description: 'Informational advance payment amount (₹) when paymentMode is ADVANCE_PAYMENT (never deducted from total/GST)',
    default: 0,
    example: 500,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10000000)
  advancePayment?: number;

  @ApiProperty({ type: [OrderItemDto], description: 'Verified products, quantities and unit prices' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items!: OrderItemDto[];

  @ApiPropertyOptional({ description: 'Header discount (defaults to 0 when unit prices are negotiated directly)', default: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({ description: 'Special dosage or delivery notes' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Approval officer verification remarks' })
  @IsOptional()
  @IsString()
  officerNotes?: string;
}
