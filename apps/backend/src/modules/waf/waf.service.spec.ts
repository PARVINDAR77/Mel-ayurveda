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
});
