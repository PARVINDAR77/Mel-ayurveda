import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaymentMode } from '@prisma/client';

export class OrderItemDto {
  @ApiProperty({ description: 'Ayurvedic product formulation UUID or SKU' })
  @IsString()
  @IsNotEmpty()
  productId: string;

  @ApiProperty({ description: 'Order quantity', example: 2 })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ description: 'Unit price (₹)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  unitPrice?: number;

  @ApiPropertyOptional({ description: 'Dosage instructions or regimen' })
  @IsOptional()
  @IsString()
  dosageInstructions?: string;
}

export class CreateDraftOrderDto {
  @ApiPropertyOptional({ description: 'Customer UUID' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'Associated Lead UUID if converting from an inquiry' })
  @IsOptional()
  @IsUUID()
  leadId?: string;

  @ApiPropertyOptional({ description: 'Client full name' })
  @IsOptional()
  @IsString()
  customerName?: string;

  @ApiPropertyOptional({ description: 'Primary phone number' })
  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @ApiPropertyOptional({ description: 'Alternative phone number' })
  @IsOptional()
  @IsString()
  alternatePhone?: string;

  @ApiPropertyOptional({ description: 'Delivery/Shipping address' })
  @IsOptional()
  @IsString()
  shippingAddress?: string;

  @ApiPropertyOptional({ description: 'City' })
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional({ description: 'State' })
  @IsOptional()
  @IsString()
  state?: string;

  @ApiPropertyOptional({ description: 'Pincode' })
  @IsOptional()
  @IsString()
  pincode?: string;

  @ApiProperty({
    type: [OrderItemDto],
    description: 'Array of Ayurvedic items and quantities',
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];

  @ApiPropertyOptional({ description: 'Applied discount amount (₹)', default: 0, example: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({
    enum: PaymentMode,
    description: 'Selected customer payment mode',
    default: PaymentMode.CASH_ON_DELIVERY,
  })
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

  @ApiPropertyOptional({
    description: 'Ayurvedic dosage recommendations or packaging instructions',
    example: 'Deliver before 5 PM. Take 10ml oil twice daily warm before bath.',
  })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Customer Care Follow-Up UUID if generated from Customer Care Desk' })
  @IsOptional()
  @IsUUID()
  followUpId?: string;

  @ApiPropertyOptional({ description: 'Flag indicating whether this is a repeat course continuation / refill order', default: false })
  @IsOptional()
  @IsBoolean()
  isRefill?: boolean;

  @ApiPropertyOptional({ description: 'Customer care clinical rationale or patient feedback summary' })
  @IsOptional()
  @IsString()
  customerCareNotes?: string;

  @ApiPropertyOptional({
    description: 'Originating Verification Cancelled FollowUp UUID when re-submitting an approval-rejected order',
  })
  @IsOptional()
  @IsUUID()
  resubmitFollowUpId?: string;

  @ApiPropertyOptional({
    description: 'Particular reason code for re-submitting a rejected/cancelled order for approval',
    example: 'PRICE_ADJUSTED',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  resubmissionReason?: string;

  @ApiPropertyOptional({
    description: 'Detailed salesperson remarks explaining what was resolved before re-submitting for approval',
    example: 'Spoke to customer, offered ₹200 discount and confirmed COD delivery.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  resubmissionNotes?: string;
}
