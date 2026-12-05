import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RoleType } from '@prisma/client';

export interface RoleMetadata {
  role: RoleType;
  title: string;
  prefix: string;
  description: string;
  panelUrl: string;
}

@ApiTags('Roles & Permissions (Bundle 03)')
@ApiBearerAuth()
@Roles(RoleType.SUPER_ADMIN, RoleType.MANAGEMENT)
@Controller('roles')
export class RolesController {
  @Get()
  @ApiOperation({ summary: 'List all system roles with employee code prefixes and capabilities' })
  @ApiResponse({ status: 200, description: 'Role definitions returned' })
  getRoles(): RoleMetadata[] {
    return [
      {
        role: RoleType.SUPER_ADMIN,
        title: 'Super Administrator',
        prefix: 'MEL-ADM-',
        description: 'Complete organization control, employee administration, lead assignment, and master analytics',
        panelUrl: '/admin',
      },
      {
        role: RoleType.SALESPERSON,
        title: 'Ayurvedic Health Consultant (Tele-Sales)',
        prefix: 'MEL-SAL-',
        description: 'Calling assigned leads, assessing health needs, outcome logging, and follow-ups. Strictly hidden lead source.',
        panelUrl: '/sales',
      },
      {
        role: RoleType.PENDING_REVIEWER,
        title: 'Quality & Clinical Review Officer',
        prefix: 'MEL-PND-',
        description: 'Clinical triage and confirmation verification workflow',
        panelUrl: '/approval',
      },
      {
        role: RoleType.APPROVAL_OFFICER,
        title: 'Commercial & Medical Approval Head',
        prefix: 'MEL-APR-',
        description: 'Final clinical and commercial verification gatekeeper; authorizes customer conversion and billing release',
        panelUrl: '/approval',
      },
      {
        role: RoleType.BILLING_EXECUTIVE,
        title: 'Billing & Warehouse Desk Executive',
        prefix: 'MEL-BIL-',
        description: 'GST invoice generation, warehouse stock management, and Delhivery shipping labels',
        panelUrl: '/billing',
      },
      {
        role: RoleType.MANAGEMENT,
        title: 'Operations, Inventory & Courier Tracking Officer',
        prefix: 'MEL-MGT-',
        description: 'OFD calling, NDR re-attempts, RTO recovery, dispatch tracking, and customer operations',
        panelUrl: '/management/ofd',
      },
      {
        role: RoleType.FOLLOWUP_EXECUTIVE,
        title: 'Patient Care & Resell Executive',
        prefix: 'MEL-FLW-',
        description: 'Post-sales clinical follow-ups, health relief tracking, and course refill bookings',
        panelUrl: '/sales/customer-care',
      },
    ];
  }

  @Get('matrix')
  @ApiOperation({ summary: 'Get comprehensive role-permission authorization matrix' })
  @ApiResponse({ status: 200, description: 'Role-permission matrix returned' })
  getRolePermissionMatrix() {
    return {
      roles: Object.values(RoleType),
      permissions: [
        {
          module: 'Authentication',
          permission: 'auth:login',
          allowedRoles: Object.values(RoleType),
        },
        {
          module: 'Employee Administration',
          permission: 'employee:manage',
          allowedRoles: [RoleType.SUPER_ADMIN],
        },
        {
          module: 'Lead Sources',
          permission: 'lead_source:view',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
        },
        {
          module: 'Leads',
          permission: 'lead:create_manual',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.SALESPERSON],
        },
        {
          module: 'Leads',
          permission: 'lead:view_assigned',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.SALESPERSON],
        },
        {
          module: 'Calling',
          permission: 'call:log',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.SALESPERSON, RoleType.PENDING_REVIEWER],
        },
        {
          module: 'Approval & Confirmation',
          permission: 'approval:decide',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.APPROVAL_OFFICER, RoleType.PENDING_REVIEWER],
        },
        {
          module: 'Billing & GST Invoicing',
          permission: 'billing:manage',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.BILLING_EXECUTIVE, RoleType.MANAGEMENT],
        },
        {
          module: 'Post-Sales Customer Care',
          permission: 'customer_care:manage',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT, RoleType.FOLLOWUP_EXECUTIVE],
        },
        {
          module: 'Operations & Logistics',
          permission: 'operations:manage',
          allowedRoles: [RoleType.SUPER_ADMIN, RoleType.MANAGEMENT],
        },
      ],
    };
  }
}
