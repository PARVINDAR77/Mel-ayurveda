import { IsNotEmpty, IsOptional, IsString, IsIn, IsNumber, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { ReturnStatus } from '@prisma/client';

const RESOLVABLE_RETURN_STATUSES = [
  ReturnStatus.RESTOCKED_AND_CLOSED,
  ReturnStatus.RE_ATTEMPT_SCHEDULED,
  ReturnStatus.RETURN_APPROVED,
  ReturnStatus.REJECTED,
] as const;

export class ResolveReturnDto {
  @ApiProperty({
    description: 'Final resolution status',
    enum: RESOLVABLE_RETURN_STATUSES,
    example: ReturnStatus.RESTOCKED_AND_CLOSED,
  })
  @IsNotEmpty()
  @IsIn(RESOLVABLE_RETURN_STATUSES)
  resolutionStatus: ReturnStatus;

  @ApiProperty({
    description: 'Return / courier shipping charge collected from customer (₹)',
    required: false,
    default: 0.0,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  returnFeeCharged?: number;

  @ApiProperty({ description: 'Payment method for return fee (UPI, CASH, WAIVED)', required: false })
  @IsOptional()
  @IsString()
  feePaymentMode?: string;

  @ApiProperty({ description: 'UPI reference ID or payment transaction ref', required: false })
  @IsOptional()
  @IsString()
  feePaymentRef?: string;

  @ApiProperty({ description: 'Final settlement notes / instructions', required: false })
  @IsOptional()
  @IsString()
  settlementNotes?: string;
}
