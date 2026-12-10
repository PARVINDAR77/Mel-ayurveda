import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString, IsUUID, Min } from 'class-validator';

export class UpdateProductDto {
  @ApiPropertyOptional({ description: 'Updated disease category UUID' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Updated formulation name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Therapeutic description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Specific target disease condition or indication' })
  @IsOptional()
  @IsString()
  targetDisease?: string;

  @ApiPropertyOptional({ description: 'Dosage regimen instructions' })
  @IsOptional()
  @IsString()
  dosageInstructions?: string;

  @ApiPropertyOptional({ description: 'Classical herbal ingredients & composition' })
  @IsOptional()
  @IsString()
  ingredients?: string;

  @ApiPropertyOptional({ description: 'Dosage formulation form' })
  @IsOptional()
  @IsString()
  dosageForm?: string;

  @ApiPropertyOptional({ description: 'Product image URL or Base64 data' })
  @IsOptional()
  @IsString()
  imageUrl?: string;

  @ApiPropertyOptional({ description: 'MRP Price (₹)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  mrpPrice?: number;

  @ApiPropertyOptional({ description: 'Selling Price (₹)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  sellingPrice?: number;

  @ApiPropertyOptional({ description: 'GST rate percentage (0 to 50)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  gstRate?: number;

  @ApiPropertyOptional({ description: 'HSN / SAC code for statutory GST invoices' })
  @IsOptional()
  @IsString()
  hsnCode?: string;

  @ApiPropertyOptional({ description: 'Active listing status' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
