import { UnauthorizedException } from '@nestjs/common';
import { RoleType } from '@prisma/client';
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
} from './utils/crypto.util';
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  findMatchingBackupCodeIndex,
  generateBackupCodes,
  generateTotpCode,
  generateTotpSecret,
  getCurrentTotpStep,
  hashBackupCode,
  verifyTotpCode,
} from './utils/totp.util';
import { hashPassword } from './utils/password.util';
import { AuthService } from '../modules/auth/auth.service';
import { DelhiveryService } from '../modules/delhivery/delhivery.service';

describe('Phase 4 Enterprise Security Hardening — AES-256-GCM & RFC 6238 TOTP 2FA', () => {
  const originalEncKey = process.env.APP_ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.APP_ENCRYPTION_KEY =
      '9f4d2c7e1a8b6035c4e2a9d1f0b7c832e1a4d5f60987654321fedcba98765432';
  });

  afterAll(() => {
    if (originalEncKey === undefined) {
      delete process.env.APP_ENCRYPTION_KEY;
    } else {
      process.env.APP_ENCRYPTION_KEY = originalEncKey;
    }
  });

  describe('1. AES-256-GCM Application-Layer Secret Encryption', () => {
    it('encrypts with random IVs, authenticates AAD/purpose, and rejects tampering', () => {
      const token = 'dlv_live_token_abc1234567890_secret';
      const enc1 = encryptSecret(token, 'delhivery-secrets');
      const enc2 = encryptSecret(token, 'delhivery-secrets');

      expect(isEncryptedSecret(enc1)).toBe(true);
      expect(enc1).not.toContain(token);
      expect(enc1).not.toBe(enc2); // Unique 96-bit random IV per encryption
      expect(decryptSecret(enc1, 'delhivery-secrets')).toBe(token);
      expect(decryptSecret(enc2, 'delhivery-secrets')).toBe(token);

      // Cross-purpose swap MUST fail (HKDF key + AAD separation)
      expect(() => decryptSecret(enc1, 'totp-mfa')).toThrow();

      // Tampering ciphertext MUST fail GCM authentication tag verification
      const tampered = `${enc1.slice(0, -2)}${enc1.endsWith('AA') ? 'BB' : 'AA'}`;
      expect(() => decryptSecret(tampered, 'delhivery-secrets')).toThrow();
    });

    it('passes legacy plaintext values through cleanly and avoids double encryption', () => {
      expect(decryptSecret('legacy_plain_token', 'delhivery-secrets')).toBe('legacy_plain_token');
      const enc = encryptSecret('secret_value_123', 'totp-mfa');
      expect(encryptSecret(enc, 'totp-mfa')).toBe(enc);
    });
  });

  describe('2. RFC 6238 TOTP & One-Time Backup Recovery Codes', () => {
    it('matches official RFC 4648 Base32 & RFC 6238 Appendix B SHA-1 test vectors', () => {
      const rfcSecretAscii = Buffer.from('12345678901234567890', 'ascii');
      const base32 = base32Encode(rfcSecretAscii);
      expect(base32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
      expect(base32Decode(base32).toString('ascii')).toBe('12345678901234567890');

      // RFC 6238 Table 1 SHA-1: T=59s (step 1) -> 94287082 (6-digit: 287082)
      expect(generateTotpCode(base32, Math.floor(59 / 30))).toBe('287082');
      // RFC 6238 Table 1 SHA-1: T=1111111109s -> 07081804 (6-digit: 081804)
      expect(generateTotpCode(base32, Math.floor(1111111109 / 30))).toBe('081804');
    });

    it('verifies ±1 clock skew and blocks replay of same/older step', () => {
      const secret = generateTotpSecret();
      const nowMs = 1765350000000;
      const step = getCurrentTotpStep(nowMs);
      const currentCode = generateTotpCode(secret, step);
      const prevCode = generateTotpCode(secret, step - 1);

      const firstCheck = verifyTotpCode(secret, currentCode, { timestampMs: nowMs });
      expect(firstCheck).toEqual({ valid: true, matchedStep: step });

      // Replay of same step MUST be rejected when lastUsedStep is recorded
      const replayCheck = verifyTotpCode(secret, currentCode, {
        timestampMs: nowMs,
        lastUsedStep: step,
      });
      expect(replayCheck.valid).toBe(false);

      // Previous step is accepted within window if unused, rejected if <= lastUsedStep
      expect(verifyTotpCode(secret, prevCode, { timestampMs: nowMs }).valid).toBe(true);
      expect(
        verifyTotpCode(secret, prevCode, { timestampMs: nowMs, lastUsedStep: step }).valid,
      ).toBe(false);

      const uri = buildOtpAuthUri('admin@melayurveda.com', secret);
      expect(uri).toContain('otpauth://totp/');
      expect(uri).toContain(`secret=${secret}`);
    });

    it('generates formatted XXXX-XXXX recovery codes isolated per userId', () => {
      const codes = generateBackupCodes(8);
      expect(codes).toHaveLength(8);
      for (const code of codes) {
        expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      }

      const hashes = codes.map((c) => hashBackupCode('user-A', c));
      expect(findMatchingBackupCodeIndex('user-A', codes[3], hashes)).toBe(3);
      expect(findMatchingBackupCodeIndex('user-A', codes[3].replace('-', '').toLowerCase(), hashes)).toBe(3);
      expect(findMatchingBackupCodeIndex('user-B', codes[3], hashes)).toBe(-1);
    });
  });

  describe('3. DelhiveryConfig At-Rest Encryption & Legacy Auto-Migration', () => {
    it('auto-encrypts legacy plaintext DB secrets on read and stores encrypted tokens on update', async () => {
      let persistedRow: any = {
        id: 'dlv-cfg-1',
        environment: 'production',
        stagingApiToken: 'legacy_staging_plain_999',
        productionApiToken: 'legacy_prod_plain_888',
        webhookSecret: 'dlv_wh_legacyplainsecret1234567890',
        clientName: 'MelClient',
        pickupWarehouseName: 'MelWH',
        originPincode: '382345',
        isActive: true,
      };

      const prismaMock: any = {
        delhiveryConfig: {
          findFirst: jest.fn(async () => ({ ...persistedRow })),
          update: jest.fn(async ({ data }: any) => {
            persistedRow = { ...persistedRow, ...data };
            return { ...persistedRow };
          }),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({}),
        },
      };

      const service = new DelhiveryService(
        prismaMock,
        { getBaseUrl: jest.fn().mockReturnValue('https://track.delhivery.com') } as any,
        {} as any,
      );

      const { creds } = await service.getActiveCredentials();
      // Runtime receives plaintext token in memory
      expect(creds.apiToken).toBe('legacy_prod_plain_888');
      // Database row was auto-migrated to AES-256-GCM ciphertext
      expect(isEncryptedSecret(persistedRow.productionApiToken)).toBe(true);
      expect(isEncryptedSecret(persistedRow.stagingApiToken)).toBe(true);
      expect(isEncryptedSecret(persistedRow.webhookSecret)).toBe(true);
      expect(persistedRow.productionApiToken).not.toContain('legacy_prod_plain_888');

      // Updating token stores encrypted ciphertext in DB
      await service.updateConfig(
        { productionApiToken: 'new_live_token_xyz_777', regenerateWebhookSecret: true } as any,
        { id: 'admin-1', employeeCode: 'MEL-ADM-001', role: RoleType.SUPER_ADMIN } as any,
      );
      expect(isEncryptedSecret(persistedRow.productionApiToken)).toBe(true);
      expect(persistedRow.productionApiToken).not.toContain('new_live_token_xyz_777');
      expect(decryptSecret(persistedRow.productionApiToken, 'delhivery-secrets')).toBe(
        'new_live_token_xyz_777',
      );
    });
  });

  describe('4. AuthService 2-Step TOTP 2FA Login, Replay Protection & Backup Code Consumption', () => {
    it('enforces full setup -> enable -> 2-step login -> replay block -> backup recovery -> disable flow', async () => {
      const rawPassword = 'AdminStrongPassword@2026!';
      const passwordHash = await hashPassword(rawPassword);

      const dbUser: any = {
        id: 'admin-uuid-1',
        employeeCode: 'MEL-ADM-001',
        email: 'admin@melayurveda.com',
        passwordHash,
        firstName: 'Super',
        lastName: 'Admin',
        phoneNumber: '9876543210',
        role: RoleType.SUPER_ADMIN,
        extraPermissions: [],
        isActive: true,
        isAcceptingLeads: true,
        failedLoginAttempts: 0,
        lockoutUntil: null,
        lockoutCycle: 0,
        tokenVersion: 0,
        totpEnabled: false,
        totpSecretEncrypted: null,
        totpBackupCodesHash: [],
        totpEnabledAt: null,
        totpLastUsedStep: null,
      };

      const prismaMock: any = {
        user: {
          findUnique: jest.fn(async () => ({ ...dbUser })),
          update: jest.fn(async ({ data }: any) => {
            Object.assign(dbUser, data);
            return { ...dbUser };
          }),
        },
        refreshToken: { create: jest.fn().mockResolvedValue({}) },
        userSession: { create: jest.fn().mockResolvedValue({}) },
        loginGeofenceConfig: { findFirst: jest.fn().mockResolvedValue(null) },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn((cb: any) => cb(prismaMock)),
      };

      const authService = new AuthService(
        prismaMock,
        { sign: jest.fn().mockReturnValue('signed_access_jwt') } as any,
        {
          get: jest.fn((k: string, d?: any) =>
            k === 'JWT_ACCESS_SECRET' ? 'test_jwt_access_secret_at_least_32_chars_long' : d,
          ),
        } as any,
        {
          isIpBanned: jest.fn().mockReturnValue({ isBanned: false }),
          recordFailedAuth: jest.fn().mockReturnValue({ isBanned: false }),
          recordSuccessfulAuth: jest.fn(),
        } as any,
      );

      // Step A: Begin Setup & Enable 2FA
      const setup = await authService.beginMfaSetup(dbUser.id);
      expect(setup.otpauthUri).toContain('otpauth://totp/');
      const enrollStep = getCurrentTotpStep();
      const enrollCode = generateTotpCode(setup.secret, enrollStep);

      const enabled = await authService.enableMfa(
        dbUser.id,
        { setupToken: setup.setupToken, password: rawPassword, code: enrollCode },
        '127.0.0.1',
      );
      expect(enabled.enabled).toBe(true);
      expect(enabled.backupCodes).toHaveLength(8);
      expect(dbUser.totpEnabled).toBe(true);
      expect(isEncryptedSecret(dbUser.totpSecretEncrypted)).toBe(true);
      expect(dbUser.totpBackupCodesHash).toHaveLength(8);
      // Plaintext backup codes must NEVER be stored directly in DB
      expect(dbUser.totpBackupCodesHash).not.toContain(enabled.backupCodes[0]);

      // Step B: Primary Login must withhold accessToken & cookie and issue mfaToken
      const mockRes: any = { cookie: jest.fn(), clearCookie: jest.fn() };
      const step1 = await authService.login(
        { email: dbUser.email, password: rawPassword } as any,
        '10.0.0.1',
        'Mozilla/5.0',
        mockRes,
      );
      expect(step1.mfaRequired).toBe(true);
      expect(step1.mfaToken).toBeTruthy();
      expect(step1.accessToken).toBeUndefined();
      expect(mockRes.cookie).not.toHaveBeenCalled();

      // Step C: Replaying the exact same enrollment step TOTP code MUST fail!
      await expect(
        authService.completeMfaLogin(
          { mfaToken: step1.mfaToken!, code: enrollCode },
          '10.0.0.1',
          'Mozilla/5.0',
          mockRes,
        ),
      ).rejects.toThrow(UnauthorizedException);

      // Step D: One-time backup recovery code succeeds and is immediately consumed
      const step2 = await authService.completeMfaLogin(
        { mfaToken: step1.mfaToken!, code: enabled.backupCodes[0] },
        '10.0.0.1',
        'Mozilla/5.0',
        mockRes,
      );
      expect(step2.accessToken).toBe('signed_access_jwt');
      expect(step2.user?.totpEnabled).toBe(true);
      expect(mockRes.cookie).toHaveBeenCalledTimes(1);
      expect(dbUser.totpBackupCodesHash).toHaveLength(7); // One-time code burned!

      // Step E: Reusing the same mfaToken (single-use) MUST fail
      await expect(
        authService.completeMfaLogin(
          { mfaToken: step1.mfaToken!, code: enabled.backupCodes[1] },
          '10.0.0.1',
          'Mozilla/5.0',
          mockRes,
        ),
      ).rejects.toThrow(UnauthorizedException);

      // Step F: Disable 2FA using password + backup code
      const disabled = await authService.disableMfa(
        dbUser.id,
        { password: rawPassword, code: enabled.backupCodes[1] },
        '10.0.0.1',
      );
      expect(disabled.enabled).toBe(false);
      expect(dbUser.totpEnabled).toBe(false);
      expect(dbUser.totpSecretEncrypted).toBeNull();
      expect(dbUser.totpBackupCodesHash).toEqual([]);
    });
  });
});
