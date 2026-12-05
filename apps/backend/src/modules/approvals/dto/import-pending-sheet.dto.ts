import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export type PendingSheetImportMode = 'SMART_AUTO' | 'TEMPLATE_ONLY' | 'ALL_TO_PENDING';

export class PendingSheetRowDto {
  @ApiProperty({
    type: [String],
    description: 'Cell values aligned 1-to-1 with the uploaded Excel headers array',
  })
  @IsArray()
  @IsString({ each: true })
  cells!: string[];
}

export class ImportPendingSheetDto {
  @ApiPropertyOptional({
    example: 'Confirm Sheet Excle (2).xlsx',
    description: 'Original uploaded Excel/CSV file name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string;

  @ApiPropertyOptional({
    enum: ['SMART_AUTO', 'TEMPLATE_ONLY', 'ALL_TO_PENDING'],
    default: 'SMART_AUTO',
    description:
      'SMART_AUTO: saves template + puts pending rows in approval queue + archives historical delivered/shipped/RTO rows; TEMPLATE_ONLY: saves column headers only; ALL_TO_PENDING: loads all valid rows to Pending Sheet.',
  })
  @IsOptional()
  @IsIn(['SMART_AUTO', 'TEMPLATE_ONLY', 'ALL_TO_PENDING'])
  importMode?: PendingSheetImportMode;

  @ApiProperty({
    type: [String],
    example: ['SOURCE OF LEAD', 'PAYMENT MODE', 'ORDER ID', "CUSTOMER'S NAME", 'MOBILE', 'PRODUCT - 1', 'QUANITY', 'AMOUNT'],
    description: 'Exact top column header names from the Excel sheet in exact column order',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Excel sheet must contain at least one header column.' })
  @ArrayMaxSize(100, { message: 'Excel sheet cannot exceed 100 columns.' })
  @IsString({ each: true })
  headers!: string[];

  @ApiPropertyOptional({
    type: [PendingSheetRowDto],
    description: 'Rows from the Excel sheet with cell values matching headers by index',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000, { message: 'Maximum 2,000 rows allowed per Pending Sheet import batch.' })
  @ValidateNested({ each: true })
  @Type(() => PendingSheetRowDto)
  rows?: PendingSheetRowDto[];
}
