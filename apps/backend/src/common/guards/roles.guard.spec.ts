import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleType } from '@prisma/client';
import { RolesGuard } from './roles.guard';
import { sanitizeExtraPermissions } from '../constants/permissions.registry';

function createMockContext(user: any, url: string, method = 'GET'): ExecutionContext {
  return {
    getHandler: () => jest.fn(),
    getClass: () => jest.fn(),
    switchToHttp: () => ({
      getRequest: () => ({ user, originalUrl: url, url, method }),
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

  it('allows SALESPERSON with extra BILLING_INVOICING right to access /api/v1/invoices/generate-bulk', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([
      RoleType.SUPER_ADMIN,
      RoleType.BILLING_EXECUTIVE,
      RoleType.MANAGEMENT,
    ]);
    const ctx = createMockContext(
      { role: RoleType.SALESPERSON, extraPermissions: ['BILLING_INVOICING'] },
      '/api/v1/invoices/generate-bulk',
      'POST',
    );
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('blocks privilege escalation via method-agnostic prefix matching (DELETE /products, PUT /invoices/gst-config, PUT /delhivery/config, GET /audit, GET /waf)', () => {
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([RoleType.SUPER_ADMIN]);

    // FOLLOWUP_CARE grants GET /products only — MUST block DELETE /products/:id
    const delProdCtx = createMockContext(
      { role: RoleType.SALESPERSON, extraPermissions: ['FOLLOWUP_CARE'] },
      '/api/v1/products/1234',
      'DELETE',
    );
    expect(() => guard.canActivate(delProdCtx)).toThrow(ForbiddenException);

    // BILLING_INVOICING MUST NOT unlock PUT /invoices/gst-config
    const gstCtx = createMockContext(
      { role: RoleType.SALESPERSON, extraPermissions: ['BILLING_INVOICING'] },
      '/api/v1/invoices/gst-config',
      'PUT',
    );
    expect(() => guard.canActivate(gstCtx)).toThrow(ForbiddenException);

    // COURIER_DISPATCH MUST NOT unlock PUT /delhivery/config
    const delhiveryCfgCtx = createMockContext(
      { role: RoleType.MANAGEMENT, extraPermissions: ['COURIER_DISPATCH'] },
      '/api/v1/delhivery/config',
      'PUT',
    );
    expect(() => guard.canActivate(delhiveryCfgCtx)).toThrow(ForbiddenException);

    // Hard deny-list MUST block /audit and /waf
    const auditCtx = createMockContext(
      { role: RoleType.MANAGEMENT, extraPermissions: ['STAFF_PERFORMANCE'] },
      '/api/v1/audit/logs',
      'GET',
    );
    expect(() => guard.canActivate(auditCtx)).toThrow(ForbiddenException);

    const wafCtx = createMockContext(
      { role: RoleType.MANAGEMENT, extraPermissions: ['DELHIVERY_API'] },
      '/api/v1/waf/status',
      'GET',
    );
    expect(() => guard.canActivate(wafCtx)).toThrow(ForbiddenException);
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
