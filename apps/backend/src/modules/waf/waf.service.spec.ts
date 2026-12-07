import { WafService } from './waf.service';

describe('WafService Hardening Tests', () => {
  let service: WafService;

  beforeEach(() => {
    service = new WafService();
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('ignores spoofed CF-Connecting-IP=127.0.0.1 from an untrusted external socket peer', () => {
    const req: any = {
      headers: { 'cf-connecting-ip': '127.0.0.1', 'x-forwarded-for': '127.0.0.1' },
      socket: { remoteAddress: '203.0.113.55' },
      ip: '203.0.113.55',
      method: 'POST',
      url: '/api/v1/auth/login',
    };
    expect(service.getClientIp(req)).toBe('203.0.113.55');
  });

  it('does not crash with URIError on malformed percent-encoding like ?search=100%', () => {
    const req: any = {
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/120.0' },
      socket: { remoteAddress: '203.0.113.77' },
      ip: '203.0.113.77',
      method: 'GET',
      path: '/api/v1/leads',
      originalUrl: '/api/v1/leads?search=100%',
      url: '/api/v1/leads?search=100%',
      query: { search: '100%' },
      body: {},
    };
    expect(() => service.inspectRequest(req)).not.toThrow();
    expect(service.inspectRequest(req).allowed).toBe(true);
  });

  it('allows normal CRM patient notes while still blocking real SQLi and XSS payloads', () => {
    const baseReq = (body: any): any => ({
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/120.0' },
      socket: { remoteAddress: '203.0.113.88' },
      ip: '203.0.113.88',
      method: 'POST',
      path: '/api/v1/leads/manual',
      originalUrl: '/api/v1/leads/manual',
      url: '/api/v1/leads/manual',
      query: {},
      body,
    });

    expect(
      service.inspectRequest(baseReq({ notes: 'Please select oil from catalog, patient needs sleep(8hrs) -- ok' }))
        .allowed,
    ).toBe(true);
    expect(service.inspectRequest(baseReq({ notes: "' OR '1'='1" })).allowed).toBe(false);
    expect(service.inspectRequest(baseReq({ notes: '<script>alert(1)</script>' })).allowed).toBe(false);
  });

  it('clears both temporary bans and permanent blacklists on unbanIp()', () => {
    service.blacklistIp('198.51.100.20', 'Test ban');
    expect(service.isIpBanned('198.51.100.20').isBanned).toBe(true);
    service.unbanIp('198.51.100.20');
    expect(service.isIpBanned('198.51.100.20').isBanned).toBe(false);
  });

  it('does not ban a shared office IP after 5-29 failed logins and scopes 30-attempt auth ban away from logged-in CRM APIs', () => {
    const officeIp = '150.129.206.131';
    for (let i = 0; i < 29; i++) {
      const res = service.recordFailedAuth(officeIp, 'INVALID_CREDENTIALS');
      expect(res.isBanned).toBe(false);
    }
    expect(service.isIpBanned(officeIp).isBanned).toBe(false);

    // 30th failure triggers temporary AUTH_BRUTE_FORCE ban
    const banRes = service.recordFailedAuth(officeIp, 'INVALID_CREDENTIALS');
    expect(banRes.isBanned).toBe(true);
    expect(service.isIpBanned(officeIp)).toMatchObject({
      isBanned: true,
      banScope: 'AUTH_BRUTE_FORCE',
    });

    // Logged-in staff CRM API calls & geofence-status MUST remain allowed by WafMiddleware!
    const apiReq: any = {
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/120.0' },
      socket: { remoteAddress: officeIp },
      ip: officeIp,
      method: 'GET',
      path: '/api/v1/leads',
      originalUrl: '/api/v1/leads',
      url: '/api/v1/leads',
      query: {},
      body: {},
    };
    expect(service.inspectRequest(apiReq).allowed).toBe(true);

    // Permanent manual blacklist STILL blocks globally across all routes
    service.blacklistIp('198.51.100.99', 'Attacker IP');
    const blacklistedReq: any = {
      ...apiReq,
      socket: { remoteAddress: '198.51.100.99' },
      ip: '198.51.100.99',
    };
    expect(service.inspectRequest(blacklistedReq).allowed).toBe(false);
  });

  it('persists Office IP whitelist changes via AuditLog and replays them across restarts', async () => {
    const auditLogs: any[] = [];
    const mockAudit: any = {
      logAction: jest.fn(async (entry) => {
        auditLogs.push({ ...entry, createdAt: new Date(Date.now() + auditLogs.length * 1000) });
      }),
    };
    const mockPrisma: any = {
      auditLog: {
        findMany: jest.fn(async ({ where }: any) => {
          if (where?.action === 'WAF_IP_BANNED') return [];
          if (where?.action === 'WAF_IP_UNBANNED') return [];
          if (where?.action?.in) return auditLogs;
          return [];
        }),
      },
    };

    const nodeA = new WafService(mockAudit, mockPrisma);
    nodeA.whitelistIp('150.129.206.131', 'admin-1');
    expect(nodeA.getMetrics().whitelistedIps).toContain('150.129.206.131');

    // Simulate second cluster worker / server restart loading whitelist from DB
    const nodeB = new WafService(mockAudit, mockPrisma);
    await nodeB.syncClusterBansFromDatabase();
    expect(nodeB.getMetrics().whitelistedIps).toContain('150.129.206.131');

    // Removing custom office IP also syncs, while immutable loopback cannot be removed
    expect(nodeA.unwhitelistIp('127.0.0.1', 'admin-1').removed).toBe(false);
    expect(nodeA.unwhitelistIp('150.129.206.131', 'admin-1').removed).toBe(true);
    await nodeB.syncClusterBansFromDatabase();
    expect(nodeB.getMetrics().whitelistedIps).not.toContain('150.129.206.131');

    nodeA.onModuleDestroy();
    nodeB.onModuleDestroy();
  });
});
