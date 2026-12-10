import * as crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BACKUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 unambiguous chars (no O/0/I/1)
const DEFAULT_TOTP_PERIOD_SECONDS = 30;
const DEFAULT_TOTP_DIGITS = 6;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i += 1) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');

  if (!cleaned) {
    throw new Error('Base32 secret is empty');
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character "${cleaned[i]}"`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generates a 160-bit (20-byte) cryptographically random RFC 6238 TOTP secret encoded as Base32.
 */
export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(crypto.randomBytes(byteLength));
}

export function getCurrentTotpStep(
  timestampMs = Date.now(),
  periodSeconds = DEFAULT_TOTP_PERIOD_SECONDS,
): number {
  return Math.floor(timestampMs / 1000 / periodSeconds);
}

/**
 * Computes RFC 4226 / RFC 6238 6-digit HOTP/TOTP code for a given time step counter.
 */
export function generateTotpCode(
  base32Secret: string,
  step: number,
  digits = DEFAULT_TOTP_DIGITS,
): string {
  const key = base32Decode(base32Secret);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  counterBuffer.writeUInt32BE(step >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export interface TotpVerifyOptions {
  timestampMs?: number;
  window?: number;
  periodSeconds?: number;
  lastUsedStep?: number | null;
}

export interface TotpVerifyResult {
  valid: boolean;
  matchedStep: number | null;
}

/**
 * Verifies a 6-digit TOTP code with ±1 window clock-skew tolerance, constant-time comparison,
 * and replay protection via `lastUsedStep`.
 */
export function verifyTotpCode(
  base32Secret: string,
  inputCode: string,
  options: TotpVerifyOptions = {},
): TotpVerifyResult {
  const normalized = String(inputCode || '').replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, matchedStep: null };
  }

  const periodSeconds = options.periodSeconds ?? DEFAULT_TOTP_PERIOD_SECONDS;
  const window = options.window ?? 1;
  const currentStep = getCurrentTotpStep(options.timestampMs ?? Date.now(), periodSeconds);
  const inputBuf = Buffer.from(normalized, 'utf8');

  for (let delta = -window; delta <= window; delta += 1) {
    const candidateStep = currentStep + delta;
    if (candidateStep < 0) continue;
    const expected = generateTotpCode(base32Secret, candidateStep);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === inputBuf.length && crypto.timingSafeEqual(expectedBuf, inputBuf)) {
      if (
        options.lastUsedStep !== null &&
        options.lastUsedStep !== undefined &&
        candidateStep <= options.lastUsedStep
      ) {
        return { valid: false, matchedStep: null };
      }
      return { valid: true, matchedStep: candidateStep };
    }
  }

  return { valid: false, matchedStep: null };
}

/**
 * Standard otpauth:// URI recognized by Google Authenticator, Microsoft Authenticator, Authy, 1Password, Apple Passwords.
 */
export function buildOtpAuthUri(
  accountEmail: string,
  base32Secret: string,
  issuer = 'Melayurveda CRM',
): string {
  const safeIssuer = encodeURIComponent(issuer);
  const safeAccount = encodeURIComponent(accountEmail.trim().toLowerCase());
  return `otpauth://totp/${safeIssuer}:${safeAccount}?secret=${base32Secret}&issuer=${safeIssuer}&algorithm=SHA1&digits=${DEFAULT_TOTP_DIGITS}&period=${DEFAULT_TOTP_PERIOD_SECONDS}`;
}

/**
 * Generates one-time recovery backup codes (XXXX-XXXX, 40 bits entropy each, zero modulo bias).
 */
export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += BACKUP_CODE_ALPHABET[bytes[j] & 31];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function normalizeBackupCode(rawCode: string): string {
  return String(rawCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function hashBackupCode(userId: string, rawCode: string): string {
  const normalized = normalizeBackupCode(rawCode);
  return crypto
    .createHash('sha256')
    .update(`melayurveda-totp-backup-v1:${userId}:${normalized}`)
    .digest('hex');
}

export function findMatchingBackupCodeIndex(
  userId: string,
  rawCode: string,
  storedHashes: string[] | null | undefined,
): number {
  if (!Array.isArray(storedHashes) || storedHashes.length === 0) return -1;
  const normalized = normalizeBackupCode(rawCode);
  if (normalized.length !== 8) return -1;

  const candidateHashBuf = Buffer.from(hashBackupCode(userId, normalized), 'utf8');
  for (let i = 0; i < storedHashes.length; i += 1) {
    const storedBuf = Buffer.from(String(storedHashes[i] || ''), 'utf8');
    if (
      storedBuf.length === candidateHashBuf.length &&
      crypto.timingSafeEqual(storedBuf, candidateHashBuf)
    ) {
      return i;
    }
  }
  return -1;
}
