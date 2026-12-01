import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleType } from '@prisma/client';
import { RolesGuard } from './roles.guard';
import { sanitizeExtraPermissions } from '../constants/permissions.registry';

function createMockContext(user: any, url: string): ExecutionContext {
  return {
    getHandler: () => jest.fn(),
    getClass: () => jest.fn(),
    switchToHttp: () => ({
      getRequest: () => ({ user, originalUrl: url, url }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard & Custom Staff Rights Registry', () => {
  let reflector: Reflector;
  let guard: RolesGuard;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as Reflector;
    guard = new RolesGuard(reflector);
  });

  it('allows access when primary role matches @Roles', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([RoleType.SUPER_ADMIN]);
    const ctx = createMockContext({ role: RoleType.SUPER_ADMIN, extraPermissions: [] }, '/api/v1/employees');
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('allows SALESPERSON with extra BILLING_INVOICING right to access /api/v1/invoices', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([
      RoleType.SUPER_ADMIN,
      RoleType.BILLING_EXECUTIVE,
      RoleType.MANAGEMENT,
    ]);
    const ctx = createMockContext(
      { role: RoleType.SALESPERSON, extraPermissions: ['BILLING_INVOICING'] },
      '/api/v1/invoices/generate-bulk',
    );
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('blocks SALESPERSON with extra BILLING_INVOICING right from /api/v1/employees and /api/v1/recycle-bin', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([RoleType.SUPER_ADMIN]);

    const empCtx = createMockContext(
      { role: RoleType.SALESPERSON, extraPermissions: ['BILLING_INVOICING', 'STAFF_PERFORMANCE'] },
      '/api/v1/employees',
    );
    expect(() => guard.canActivate(empCtx)).toThrow(ForbiddenException);

    const binCtx = createMockContext(
      { role: RoleType.SALESPERSON, extraPermissions: ['BILLING_INVOICING', 'STAFF_PERFORMANCE'] },
      '/api/v1/recycle-bin',
    );
    expect(() => guard.canActivate(binCtx)).toThrow(ForbiddenException);
  });

  it('blocks ungranted module endpoints when extraPermissions do not cover the route', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([
      RoleType.SUPER_ADMIN,
      RoleType.MANAGEMENT,
    ]);
    const ctx = createMockContext(
      { role: RoleType.FOLLOWUP_EXECUTIVE, extraPermissions: ['WAREHOUSE_INVENTORY'] },
      '/api/v1/delhivery/config',
    );
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('sanitizes invalid and duplicate custom permission keys cleanly', () => {
    const clean = sanitizeExtraPermissions([
      'billing_invoicing',
      'BILLING_INVOICING',
      'FAKE_ROOT_ADMIN',
      'DELHIVERY_API',
    ]);
    expect(clean).toEqual(['BILLING_INVOICING', 'DELHIVERY_API']);
  });
});
