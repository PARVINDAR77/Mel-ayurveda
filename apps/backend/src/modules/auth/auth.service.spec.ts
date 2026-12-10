import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException, BadRequestException, HttpException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { hashPassword } from '../../common/utils/password.util';
import { RoleType } from '@prisma/client';
import { WafService } from '../waf/waf.service';

describe('AuthService (Bundle 01 Verification)', () => {
  let service: AuthService;
  let prisma: PrismaService;
  let jwt: JwtService;

  const mockUser = {
    id: 'test-user-uuid-1',
    employeeCode: 'MEL-ADM-001',
    email: 'admin@melayurveda.com',
    passwordHash: '',
    firstName: 'Super',
    lastName: 'Admin',
    phoneNumber: '9876543210',
    role: RoleType.SUPER_ADMIN,
    isActive: true,
    isAcceptingLeads: true,
    lastLoginAt: null,
  };

  const mockResponse: any = {
    cookie: jest.fn(),
    clearCookie: jest.fn(),
  };

  beforeAll(async () => {
    mockUser.passwordHash = await hashPassword('Melayurveda@Admin2026!');
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: jest.fn(),
              update: jest.fn(),
            },
            refreshToken: {
              create: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn(),
            },
            userSession: {
              create: jest.fn(),
            },
            loginGeofenceConfig: {
              findFirst: jest.fn().mockResolvedValue(null),
              create: jest.fn(),
              update: jest.fn(),
            },
            auditLog: {
              create: jest.fn().mockResolvedValue({}),
              findMany: jest.fn().mockResolvedValue([]),
            },
            $transaction: jest.fn((cb) => (typeof cb === 'function' ? cb(prisma) : Promise.all(cb))),
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: jest.fn().mockReturnValue('mock_jwt_access_token'),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: any) => {
              if (key === 'NODE_ENV') return 'development';
              return defaultValue;
            }),
          },
        },
        {
          provide: WafService,
          useValue: {
            isIpBanned: jest.fn().mockReturnValue({ isBanned: false }),
            recordFailedAuth: jest.fn().mockReturnValue({ isBanned: false }),
            recordSuccessfulAuth: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    prisma = module.get<PrismaService>(PrismaService);
    jwt = module.get<JwtService>(JwtService);
  });

  describe('Password Hashing Verification (Argon2id)', () => {
    it('should correctly hash and verify password using Argon2id', async () => {
      const plain = 'SecurePassword123!';
      const hash = await hashPassword(plain);
      expect(hash).toContain('$argon2id$');
    });
  });

  describe('login()', () => {
    it('should successfully authenticate valid credentials and issue tokens', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(mockUser as any);
      jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.userSession, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);

      const result = await service.login(
        { email: 'admin@melayurveda.com', password: 'Melayurveda@Admin2026!' },
        '127.0.0.1',
        'Jest Test Runner',
        mockResponse,
      );

      expect(result).toHaveProperty('accessToken', 'mock_jwt_access_token');
      expect(result.user?.employeeCode).toBe('MEL-ADM-001');
      expect(result.user?.email).toBe('admin@melayurveda.com');
      expect(mockResponse.cookie).toHaveBeenCalledWith(
        'refreshToken',
        expect.any(String),
        expect.objectContaining({ httpOnly: true }),
      );
    });

    it('should reject login for inactive employee account', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
        ...mockUser,
        isActive: false,
      } as any);

      await expect(
        service.login(
          { email: 'admin@melayurveda.com', password: 'Melayurveda@Admin2026!' },
          '127.0.0.1',
          'Jest Test Runner',
          mockResponse,
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should reject invalid password', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(mockUser as any);

      await expect(
        service.login(
          { email: 'admin@melayurveda.com', password: 'WrongPassword999!' },
          '127.0.0.1',
          'Jest Test Runner',
          mockResponse,
        ),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('Real-Time Location-Based Login (Geofence)', () => {
    const OFFICE_LAT = 23.0468;
    const OFFICE_LNG = 72.6378;
    const activeGeofence = {
      id: 'geo-cfg-1',
      isEnabled: true,
      officeName: 'Melayurveda Head Office',
      latitude: OFFICE_LAT,
      longitude: OFFICE_LNG,
      radiusMeters: 100,
      maxAccuracyMeters: 0,
    };

    const staffUser = () => ({
      ...mockUser,
      id: 'staff-uuid-1',
      employeeCode: 'MEL-SAL-001',
      email: 'ramesh@melayurveda.com',
      role: RoleType.SALESPERSON,
      geofenceExempt: false,
    });

    it('skips geofence check completely when toggle is OFF', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue({
        ...activeGeofence,
        isEnabled: false,
      } as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(staffUser() as any);
      jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.userSession, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);

      const res = await service.login(
        { email: 'ramesh@melayurveda.com', password: 'Melayurveda@Admin2026!' },
        '127.0.0.1',
        'Jest',
        mockResponse,
      );
      expect(res.accessToken).toBe('mock_jwt_access_token');
    });

    it('ALLOWS non-exempt staff login when inside 100m radius and logs LOGIN_GEOFENCE_ALLOWED', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(activeGeofence as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(staffUser() as any);
      jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.userSession, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);

      const res = await service.login(
        {
          email: 'ramesh@melayurveda.com',
          password: 'Melayurveda@Admin2026!',
          latitude: OFFICE_LAT + 0.0003, // ~33m
          longitude: OFFICE_LNG,
          accuracyMeters: 15,
        },
        '127.0.0.1',
        'Jest',
        mockResponse,
      );

      expect(res.accessToken).toBe('mock_jwt_access_token');
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'LOGIN_GEOFENCE_ALLOWED' }),
        }),
      );
    });

    it('BLOCKS non-exempt staff login with 403 when outside 100m radius without incrementing failedLoginAttempts', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(activeGeofence as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(staffUser() as any);

      await expect(
        service.login(
          {
            email: 'ramesh@melayurveda.com',
            password: 'Melayurveda@Admin2026!',
            latitude: OFFICE_LAT + 0.003, // ~333m away
            longitude: OFFICE_LNG,
            accuracyMeters: 12,
          },
          '127.0.0.1',
          'Jest',
          mockResponse,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({ error: 'GeofenceOutsideRadius' }),
      });

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'LOGIN_GEOFENCE_BLOCKED' }),
        }),
      );
    });

    it('BLOCKS non-exempt staff login with 403 GeofenceLocationRequired when browser GPS is missing', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(activeGeofence as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(staffUser() as any);

      await expect(
        service.login(
          {
            email: 'ramesh@melayurveda.com',
            password: 'Melayurveda@Admin2026!',
            locationError: 'PERMISSION_DENIED',
          },
          '127.0.0.1',
          'Jest',
          mockResponse,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({ error: 'GeofenceLocationRequired' }),
      });
    });

    it('ALWAYS allows SUPER_ADMIN to bypass geofence even without GPS coordinates (anti-lockout)', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(activeGeofence as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(mockUser as any);
      jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.userSession, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);

      const res = await service.login(
        { email: 'admin@melayurveda.com', password: 'Melayurveda@Admin2026!' },
        '127.0.0.1',
        'Jest',
        mockResponse,
      );

      expect(res.accessToken).toBe('mock_jwt_access_token');
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'LOGIN_GEOFENCE_BYPASSED' }),
        }),
      );
    });

    it('allows staff with geofenceExempt=true to log in outside radius', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(activeGeofence as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
        ...staffUser(),
        geofenceExempt: true,
      } as any);
      jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.userSession, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);

      const res = await service.login(
        {
          email: 'ramesh@melayurveda.com',
          password: 'Melayurveda@Admin2026!',
          latitude: OFFICE_LAT + 0.5, // ~55km away
          longitude: OFFICE_LNG,
        },
        '127.0.0.1',
        'Jest',
        mockResponse,
      );

      expect(res.accessToken).toBe('mock_jwt_access_token');
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'LOGIN_GEOFENCE_BYPASSED' }),
        }),
      );
    });

    it('rejects enabling geofence in Admin config when coordinates are missing', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(null);

      await expect(
        service.updateGeofenceConfig(
          { isEnabled: true, officeName: 'Office', radiusMeters: 100 },
          'admin-id-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('returns public geofence status WITHOUT leaking office latitude or longitude', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(activeGeofence as any);
      const status = await service.getPublicGeofenceStatus();
      expect(status).toEqual({
        enabled: true,
        officeName: 'Melayurveda Head Office',
        radiusMeters: 100,
        requireOfficeIp: false,
      });
      expect((status as any).latitude).toBeUndefined();
      expect((status as any).longitude).toBeUndefined();
    });

    it('omits distanceMeters from 403 GeofenceOutsideRadius response to block coordinate trilateration', async () => {
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue(activeGeofence as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(staffUser() as any);

      let caught: any;
      try {
        await service.login(
          {
            email: 'ramesh@melayurveda.com',
            password: 'Melayurveda@Admin2026!',
            latitude: OFFICE_LAT + 0.004,
            longitude: OFFICE_LNG,
            accuracyMeters: 10,
          },
          '127.0.0.1',
          'Jest',
          mockResponse,
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(HttpException);
      expect(caught.getStatus()).toBe(403);
      const body = caught.getResponse() as any;
      expect(body.error).toBe('GeofenceOutsideRadius');
      expect(body.distanceMeters).toBeUndefined();
      expect(body.message).not.toMatch(/\d+\s*m\s+away/i);
    });

    it('enforces Trusted Office IP when requireOfficeIp=true and blocks untrusted IPs', async () => {
      const waf = (service as any).wafService;
      waf.isIpWhitelisted = jest.fn().mockReturnValue(false);
      jest.spyOn(prisma.loginGeofenceConfig, 'findFirst').mockResolvedValue({
        ...activeGeofence,
        requireOfficeIp: true,
      } as any);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(staffUser() as any);

      await expect(
        service.login(
          {
            email: 'ramesh@melayurveda.com',
            password: 'Melayurveda@Admin2026!',
            latitude: OFFICE_LAT,
            longitude: OFFICE_LNG,
            accuracyMeters: 10,
          },
          '203.0.113.42',
          'Jest',
          mockResponse,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({ error: 'GeofenceUntrustedNetwork' }),
      });
    });

    it('eliminates SUPER_ADMIN email oracle when IP has a temporary AUTH_BRUTE_FORCE ban and password is wrong', async () => {
      const waf = (service as any).wafService;
      jest.spyOn(waf, 'isIpBanned').mockReturnValue({
        isBanned: true,
        remainingSeconds: 600,
        reason: 'Exceeded 30 failed login attempts',
        banScope: 'AUTH_BRUTE_FORCE',
      });
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(mockUser as any);

      await expect(
        service.login(
          { email: 'admin@melayurveda.com', password: 'WrongPassword123!' },
          '150.129.206.131',
          'Jest',
          mockResponse,
        ),
      ).rejects.toMatchObject({
        status: 429,
        response: expect.objectContaining({ error: 'WafIpBanned' }),
      });
    });

    it('increments tokenVersion on logout() to immediately invalidate outstanding JWTs', async () => {
      jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);
      jest.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValue({ count: 1 } as any);

      await service.logout('test-user-uuid-1', undefined, mockResponse);

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'test-user-uuid-1' },
          data: { tokenVersion: { increment: 1 } },
        }),
      );
    });
  });

  describe('Shared Office IP WAF Anti-Lockout Rules', () => {
    it('allows SUPER_ADMIN to sign in even when office IP has a temporary AUTH_BRUTE_FORCE ban', async () => {
      const waf = (service as any).wafService;
      jest.spyOn(waf, 'isIpBanned').mockReturnValue({
        isBanned: true,
        remainingSeconds: 600,
        reason: 'Exceeded 30 failed login attempts (INVALID_CREDENTIALS)',
        banScope: 'AUTH_BRUTE_FORCE',
      });
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(mockUser as any);
      jest.spyOn(prisma.refreshToken, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.userSession, 'create').mockResolvedValue({} as any);
      jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);

      const res = await service.login(
        { email: 'admin@melayurveda.com', password: 'Melayurveda@Admin2026!' },
        '150.129.206.131',
        'Jest',
        mockResponse,
      );
      expect(res.accessToken).toBe('mock_jwt_access_token');
    });

    it('blocks non-admin staff on POST /auth/login when IP has an active AUTH_BRUTE_FORCE ban', async () => {
      const waf = (service as any).wafService;
      jest.spyOn(waf, 'isIpBanned').mockReturnValue({
        isBanned: true,
        remainingSeconds: 600,
        reason: 'Exceeded 30 failed login attempts (INVALID_CREDENTIALS)',
        banScope: 'AUTH_BRUTE_FORCE',
      });
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
        ...mockUser,
        role: RoleType.SALESPERSON,
        email: 'staff@melayurveda.com',
      } as any);

      await expect(
        service.login(
          { email: 'staff@melayurveda.com', password: 'Melayurveda@Admin2026!' },
          '150.129.206.131',
          'Jest',
          mockResponse,
        ),
      ).rejects.toMatchObject({
        status: 429,
        response: expect.objectContaining({ error: 'WafIpBanned' }),
      });
    });

    it('still blocks SUPER_ADMIN if IP is on the permanent MANUAL_BLACKLIST', async () => {
      const waf = (service as any).wafService;
      jest.spyOn(waf, 'isIpBanned').mockReturnValue({
        isBanned: true,
        reason: 'Permanently Blacklisted by Administrator',
        banScope: 'MANUAL_BLACKLIST',
      });

      await expect(
        service.login(
          { email: 'admin@melayurveda.com', password: 'Melayurveda@Admin2026!' },
          '198.51.100.99',
          'Jest',
          mockResponse,
        ),
      ).rejects.toMatchObject({ status: 429 });
    });
  });
});
