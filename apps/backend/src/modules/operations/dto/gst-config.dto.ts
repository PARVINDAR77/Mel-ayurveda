import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GstCalculationMode } from '@prisma/client';

export class UpdateGstConfigDto {
  @ApiProperty({ enum: GstCalculationMode, description: 'EXCLUSIVE (+ GST), INCLUSIVE (- GST), or EXEMPT (0%)' })
  @IsEnum(GstCalculationMode)
  gstMode!: GstCalculationMode;

  @ApiProperty({ description: 'Manual GST rate percentage (0 to 50)', example: 12 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(50)
  defaultGstRate!: number;

  @ApiPropertyOptional({ description: 'Use global manual GST rate instead of per-product GST rate' })
  @IsOptional()
  @IsBoolean()
  overrideProductGst?: boolean;

  @ApiPropertyOptional({ description: 'Round off invoice grand total to nearest ₹1' })
  @IsOptional()
  @IsBoolean()
  roundOffEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Company home state for CGST/SGST vs IGST determination', example: 'Gujarat' })
  @IsOptional()
  @IsString()
  companyState?: string;

  @ApiPropertyOptional({ description: 'Company GSTIN printed on invoices', example: '24AAUCM4880D1Z6' })
  @IsOptional()
  @IsString()
  companyGstin?: string;

  @ApiPropertyOptional({ description: 'Immediately recalculate all unbilled orders in Billing Queue' })
  @IsOptional()
  @IsBoolean()
  applyToPendingQueue?: boolean;
}

export class GenerateInvoiceWithGstDto {
  @ApiPropertyOptional({ enum: GstCalculationMode, description: 'Optional Super Admin per-bill GST mode override' })
  @IsOptional()
  @IsEnum(GstCalculationMode)
  gstMode?: GstCalculationMode;

  @ApiPropertyOptional({ description: 'Optional Super Admin per-bill GST % rate override (0 to 50)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(50)
  gstRate?: number;

  @ApiPropertyOptional({ description: 'Optional Super Admin manual rupee adjustment (+₹ or -₹) on tax' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-100000)
  @Max(100000)
  manualAdjustment?: number;

  @ApiPropertyOptional({ description: 'Round off grand total to nearest ₹1' })
  @IsOptional()
  @IsBoolean()
  roundOffEnabled?: boolean;
}

export class CancelBillingOrderDto {
  @ApiProperty({
    description: 'Mandatory cancellation reason / remark explaining why the order is cancelled at the Billing Desk',
    example: 'Customer called to cancel order before dispatch',
  })
  @IsString()
  @IsNotEmpty({ message: 'Cancellation reason / remark is required.' })
  @MinLength(3, { message: 'Please provide a valid cancellation remark (at least 3 characters).' })
  @MaxLength(500)
  reason!: string;
}

export class GenerateBulkInvoicesDto {
  @ApiProperty({ type: [String], description: 'Array of Order UUIDs to invoice in bulk (1-100)' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  orderIds!: string[];
}
