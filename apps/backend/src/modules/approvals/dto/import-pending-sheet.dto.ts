import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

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
    example: 'Pending_Orders_04_Dec.xlsx',
    description: 'Original uploaded Excel/CSV file name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string;

  @ApiProperty({
    type: [String],
    example: ['SR NO', 'DATE', "CUSTOMER'S NAME", 'MOBILE', 'PRODUCT - 1', 'AMOUNT'],
    description: 'Exact top column header names from the Excel sheet in exact column order',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Excel sheet must contain at least one header column.' })
  @IsString({ each: true })
  headers!: string[];

  @ApiProperty({
    type: [PendingSheetRowDto],
    description: 'Rows from the Excel sheet with cell values matching headers by index',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Excel sheet must contain at least one data row.' })
  @ValidateNested({ each: true })
  @Type(() => PendingSheetRowDto)
  rows!: PendingSheetRowDto[];
}
