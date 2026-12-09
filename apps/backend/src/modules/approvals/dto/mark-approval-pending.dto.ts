import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class MarkApprovalPendingDto {
  @ApiProperty({
    example: 'CALL_NOT_ANSWERED',
    description: 'Reason for marking approval pending and scheduling a verification callback',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  pendingReason!: string;

  @ApiProperty({
    example: '2026-12-09T11:30:00.000Z',
    description: 'Scheduled callback date & exact time (ISO 8601)',
  })
  @IsISO8601({}, { message: 'Valid scheduled callback date and time is required' })
  scheduledTime!: string;

  @ApiProperty({
    example: 'Phone ringing, customer did not pick up. Will call again at 4:00 PM to confirm COD order.',
    description: 'Approval officer pending remarks visible to Confirmation Team & particular Salesperson',
  })
  @IsString()
  @IsNotEmpty({ message: 'Please enter brief remarks for marking this order pending' })
  @MaxLength(350)
  pendingNotes!: string;
}
