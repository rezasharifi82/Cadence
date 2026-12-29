import { describe, expect, it } from 'vitest';
import { buildAssetLinks } from '../worker/lib/assetlinks';

describe('Digital Asset Links (TWA)', () => {
  it('returns an empty array when no fingerprint is configured', () => {
    expect(buildAssetLinks('com.maresha.cadence', undefined)).toEqual([]);
    expect(buildAssetLinks('com.maresha.cadence', '   ')).toEqual([]);
  });

  it('formats single and multiple SHA-256 fingerprints for com.maresha.cadence', () => {
    const links = buildAssetLinks(
      'com.maresha.cadence',
      'aa:bb:cc, dd:ee:ff ',
    );
    expect(links).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.maresha.cadence',
          sha256_cert_fingerprints: ['AA:BB:CC', 'DD:EE:FF'],
        },
      },
    ]);
  });
});
