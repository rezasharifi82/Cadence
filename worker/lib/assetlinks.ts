export interface AssetLinkEntry {
  relation: string[];
  target: {
    namespace: 'android_app';
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
}

export const DEFAULT_ANDROID_PACKAGE_ID = 'com.maresha.cadence';

export function buildAssetLinks(
  packageId = DEFAULT_ANDROID_PACKAGE_ID,
  sha256Csv?: string,
): AssetLinkEntry[] {
  const pkg = packageId.trim() || DEFAULT_ANDROID_PACKAGE_ID;
  const fingerprints = (sha256Csv ?? '')
    .split(',')
    .map((fp) => fp.trim().toUpperCase())
    .filter((fp) => fp.length > 0);

  if (fingerprints.length === 0) return [];

  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: pkg,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}
