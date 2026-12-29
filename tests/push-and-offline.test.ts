import { describe, expect, it } from 'vitest';
import { signVapidJwt } from '../worker/push/vapid';
import { fromBase64Url } from '../worker/lib/crypto';

describe('VAPID ES256 JWT signing', () => {
  it('signs a valid verifiable P-256 ES256 JWT', async () => {
    const kp = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);

    const jwt = await signVapidJwt(
      'https://fcm.googleapis.com',
      'mailto:cadence@example.com',
      JSON.stringify(privJwk),
      1_700_000_000,
    );

    const parts = jwt.split('.');
    expect(parts).toHaveLength(3);

    const header = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1])));
    expect(header).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(payload).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: 1_700_000_000 + 12 * 3600,
      sub: 'mailto:cadence@example.com',
    });

    const sigBytes = fromBase64Url(parts[2]);
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      kp.publicKey,
      sigBytes as BufferSource,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`) as BufferSource,
    );
    expect(valid).toBe(true);
  });
});
