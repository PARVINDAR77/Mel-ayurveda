import * as crypto from 'crypto';

export type SecretEncryptionPurpose = 'delhivery-secrets' | 'totp-mfa';

const ENVELOPE_PREFIX = 'enc:v1:';
const HKDF_SALT = 'melayurveda-crm-at-rest-salt-v1';
const DEV_FALLBACK_KEY = 'melayurveda-dev-local-encryption-key-not-for-production-use';

function derivePurposeKey(rawKeyMaterial: string, purpose: SecretEncryptionPurpose): Buffer {
  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(rawKeyMaterial, 'utf8'),
    Buffer.from(HKDF_SALT, 'utf8'),
    Buffer.from(`melayurveda:v1:${purpose}`, 'utf8'),
    32,
  );
  return Buffer.from(derived);
}

function getCandidateKeyMaterials(): string[] {
  const candidates: string[] = [];
  const pushIfValid = (val?: string) => {
    const trimmed = (val || '').trim();
    if (trimmed.length >= 32 && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  pushIfValid(process.env.APP_ENCRYPTION_KEY);
  pushIfValid(process.env.JWT_REFRESH_SECRET);
  pushIfValid(process.env.JWT_ACCESS_SECRET);

  if (candidates.length === 0) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'FATAL SECURITY ERROR: APP_ENCRYPTION_KEY (min 32 chars) must be configured in production for at-rest secret encryption.',
      );
    }
    candidates.push(DEV_FALLBACK_KEY);
  }

  return candidates;
}

export function hasDedicatedEncryptionKey(): boolean {
  const raw = (process.env.APP_ENCRYPTION_KEY || '').trim();
  return raw.length >= 32 && !raw.startsWith('GENERATE_');
}

export function isEncryptedSecret(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX);
}

/**
 * Encrypts a sensitive string using AES-256-GCM with HKDF domain-separated keys and AAD binding.
 * Envelope format: enc:v1:<iv_b64u>.<tag_b64u>.<ciphertext_b64u>
 */
export function encryptSecret(
  plaintext: string,
  purpose: SecretEncryptionPurpose,
): string {
  const trimmed = plaintext ?? '';
  if (!trimmed) return '';
  if (isEncryptedSecret(trimmed)) {
    // Already encrypted: verify it can be decrypted cleanly to avoid accidental double-encryption
    decryptSecret(trimmed, purpose);
    return trimmed;
  }

  const primaryMaterial = getCandidateKeyMaterials()[0];
  const key = derivePurposeKey(primaryMaterial, purpose);
  const iv = crypto.randomBytes(12);
  const aad = Buffer.from(`melayurveda:v1:${purpose}`, 'utf8');

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);

  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(trimmed, 'utf8')),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${ENVELOPE_PREFIX}${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

/**
 * Decrypts an AES-256-GCM encrypted secret envelope.
 * Transparently passes through legacy unencrypted plaintext rows so live upgrades have zero downtime.
 */
export function decryptSecret(
  stored: string | null | undefined,
  purpose: SecretEncryptionPurpose,
): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) {
    return stored;
  }

  const body = stored.slice(ENVELOPE_PREFIX.length);
  const parts = body.split('.');
  if (parts.length !== 3) {
    throw new Error(`Malformed encrypted secret envelope for purpose "${purpose}"`);
  }

  const [ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error(`Invalid AES-256-GCM IV or authentication tag length for purpose "${purpose}"`);
  }

  const aad = Buffer.from(`melayurveda:v1:${purpose}`, 'utf8');
  const candidates = getCandidateKeyMaterials();

  let lastError: Error | null = null;
  for (const material of candidates) {
    try {
      const key = derivePurposeKey(material, purpose);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } catch (err: any) {
      lastError = err;
    }
  }

  throw new Error(
    `Unable to decrypt secret for purpose "${purpose}": ${lastError?.message || 'authentication failed'}`,
  );
}
