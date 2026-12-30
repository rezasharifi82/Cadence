import { describe, expect, it } from 'vitest';
import { decryptJson, encryptJson, hashPassword, toBase64Url, verifyPassword } from '../worker/lib/crypto';
import { signSessionToken, verifySessionToken } from '../worker/lib/session';

function makeKeyBase64(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

describe('token crypto (AES-GCM-256)', () => {
  it('round-trips JSON payloads', async () => {
    const key = makeKeyBase64();
    const payload = { access_token: 'abc', refresh_token: 'xyz', expires_at: 123456 };
    const blob = await encryptJson(payload, key);
    expect(blob.startsWith('v1:')).toBe(true);
    const decoded = await decryptJson<typeof payload>(blob, key);
    expect(decoded).toEqual(payload);
  });

  it('rejects decryption with a different key', async () => {
    const keyA = makeKeyBase64();
    const keyB = makeKeyBase64();
    const blob = await encryptJson({ secret: 'value' }, keyA);
    await expect(decryptJson(blob, keyB)).rejects.toThrow();
  });

  it('rejects tampered ciphertext', async () => {
    const key = makeKeyBase64();
    const blob = await encryptJson({ secret: 'value' }, key);
    const parts = blob.split(':');
    const tampered = `${parts[0]}:${parts[1]}:${toBase64Url(new Uint8Array(32))}`;
    await expect(decryptJson(tampered, key)).rejects.toThrow();
  });
});

describe('session tokens (HMAC-SHA256)', () => {
  const secret = 'test-session-secret-at-least-32-chars-long';

  it('signs and verifies a valid token', async () => {
    const now = 1_700_000_000;
    const token = await signSessionToken(secret, now, 3600);
    const payload = await verifySessionToken(token, secret, now + 10);
    expect(payload).toEqual({ sub: 'owner', iat: now, exp: now + 3600 });
  });

  it('rejects a tampered signature', async () => {
    const now = 1_700_000_000;
    const token = await signSessionToken(secret, now, 3600);
    const [body] = token.split('.');
    const bad = `${body}.${toBase64Url(new Uint8Array(32))}`;
    expect(await verifySessionToken(bad, secret, now + 10)).toBeNull();
  });

  it('rejects an expired token', async () => {
    const now = 1_700_000_000;
    const token = await signSessionToken(secret, now, 60);
    expect(await verifySessionToken(token, secret, now + 61)).toBeNull();
  });
});

describe('password hashing (PBKDF2-SHA256)', () => {
  it('hashes with salt and verifies matching password', async () => {
    const hash = await hashPassword('MyStr0ng!Pass#2026', 20_000);
    expect(hash.startsWith('pbkdf2_sha256$20000$')).toBe(true);
    expect(await verifyPassword('MyStr0ng!Pass#2026', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword', hash)).toBe(false);
    expect(await verifyPassword('MyStr0ng!Pass#2026', 'invalid-format')).toBe(false);
  });

  it('produces distinct salts for the same password', async () => {
    const h1 = await hashPassword('SamePassword123!', 20_000);
    const h2 = await hashPassword('SamePassword123!', 20_000);
    expect(h1).not.toBe(h2);
  });
});
