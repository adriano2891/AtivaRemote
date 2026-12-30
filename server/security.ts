import crypto from 'crypto';
import path from 'path';

const SCRYPT_KEYLEN = 64;

export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, storedHash: string | undefined | null): boolean {
  if (!secret || !storedHash || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(secret, salt, keyBuf.length);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function generateDeviceCode(): string {
  // 9-digit numeric code formatted as XXX XXX XXX
  const n = crypto.randomInt(100_000_000, 999_999_999);
  const s = String(n);
  return `${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6, 9)}`;
}

export function normalizeDeviceCode(input: string): string {
  const digits = String(input || '').replace(/\D/g, '');
  if (digits.length !== 9) return '';
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`;
}

export function generateTempPassword(length = 6): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return result;
}

export function generateMfaSecret(): string {
  return crypto.randomBytes(10).toString('hex').toUpperCase();
}

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sanitizeSegment(name: string): string {
  const base = path.basename(String(name || '').replace(/\\/g, '/').trim());
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.+$/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return '';
  }
  return cleaned.slice(0, 120);
}

export function safeResolvePath(baseDir: string, ...segments: string[]): string | null {
  const resolvedBase = path.resolve(baseDir);
  const cleanedSegments: string[] = [];
  for (const seg of segments) {
    if (!seg) continue;
    const normalizedParts = String(seg).replace(/\\/g, '/').split('/').filter(Boolean);
    for (const part of normalizedParts) {
      if (part === '.' || part === '..' || part.includes('\0')) {
        return null;
      }
      const clean = sanitizeSegment(part);
      if (!clean) return null;
      cleanedSegments.push(clean);
    }
  }
  const resolved = path.resolve(resolvedBase, ...cleanedSegments);
  if (resolved === resolvedBase || resolved.startsWith(resolvedBase + path.sep)) {
    return resolved;
  }
  return null;
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const escaped = str.replace(/"/g, '""');
  // Mitigate CSV formula injection
  if (/^[=+\-@\t\r]/.test(escaped)) {
    return `"'${escaped}"`;
  }
  return `"${escaped}"`;
}

export function isValidSafeUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'stun:' || u.protocol === 'turn:' || u.protocol === 'turns:';
  } catch {
    return false;
  }
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 4) return '••••';
  return '••••' + value.slice(-4);
}
