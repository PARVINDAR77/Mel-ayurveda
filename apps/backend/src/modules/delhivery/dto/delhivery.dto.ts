import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateDelhiveryConfigDto {
  @ApiPropertyOptional({ enum: ['staging', 'production'] })
  @IsOptional()
  @IsIn(['staging', 'production'])
  environment?: 'staging' | 'production';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  stagingApiToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  productionApiToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  clientName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  pickupWarehouseName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  originPincode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sellerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sellerAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sellerGstin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  returnAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  returnCity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  returnState?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  returnPincode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  returnPhone?: string;

  @ApiPropertyOptional({ enum: ['Surface', 'Express'] })
  @IsOptional()
  @IsIn(['Surface', 'Express'])
  defaultShippingMode?: 'Surface' | 'Express';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(50000)
  defaultWeightGrams?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  defaultLengthCm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  defaultWidthCm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  defaultHeightCm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoManifestOnInvoice?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoPickupEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  regenerateWebhookSecret?: boolean;
}

export class CreateDelhiveryWarehouseDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  registered_name?: string;

  @ApiProperty()
  @IsString()
  phone!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  email?: string;

  @ApiProperty()
  @IsString()
  address!: string;

  @ApiProperty()
  @IsString()
  city!: string;

  @ApiProperty()
  @IsString()
  pin!: string;

  @ApiProperty()
  @IsString()
  return_address!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  return_city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  return_pin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  return_state?: string;
}

export class UpdateDelhiveryWarehouseDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty()
  @IsString()
  pin!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;
}

export class ManifestDelhiveryOrderDto {
  @ApiPropertyOptional({ enum: ['Surface', 'Express'] })
  @IsOptional()
  @IsIn(['Surface', 'Express'])
  shippingMode?: 'Surface' | 'Express';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(50)
  weightGrams?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  lengthCm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  widthCm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  heightCm?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  waybill?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ewbn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  fragileShipment?: boolean;
}

export class BulkManifestDelhiveryDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  orderIds!: string[];

  @ApiPropertyOptional({ enum: ['Surface', 'Express'] })
  @IsOptional()
  @IsIn(['Surface', 'Express'])
  shippingMode?: 'Surface' | 'Express';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(50)
  weightGrams?: number;
}

export class ManifestReversePickupDto {
  @ApiPropertyOptional({ enum: ['Pickup', 'REPL'] })
  @IsOptional()
  @IsIn(['Pickup', 'REPL'])
  mode?: 'Pickup' | 'REPL';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(50)
  weightGrams?: number;
}

export class EditDelhiveryShipmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  add?: string;

  @ApiPropertyOptional({ enum: ['COD', 'Pre-paid'] })
  @IsOptional()
  @IsIn(['COD', 'Pre-paid'])
  paymentType?: 'COD' | 'Pre-paid';

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  codAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(50)
  weightGrams?: number;
}

export class RaiseDelhiveryPickupDto {
  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  pickupDate!: string;

  @ApiProperty({ example: '14:00:00' })
  @IsString()
  pickupTime!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedPackageCount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  warehouseName?: string;
}

export class SubmitDelhiveryNdrDto {
  @ApiProperty({ enum: ['RE-ATTEMPT', 'PICKUP_RESCHEDULE'] })
  @IsIn(['RE-ATTEMPT', 'PICKUP_RESCHEDULE'])
  action!: 'RE-ATTEMPT' | 'PICKUP_RESCHEDULE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  updatedAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  updatedPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;
}
