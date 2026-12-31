import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyManifest } from '../../src/updater/manifest';
import { compareVersions, isVersion } from '../../src/updater/version';
import { config, signed } from './helpers';

const code = (f: () => unknown) => { try { f(); } catch (e) { return (e as { code: string }).code; } return 'accepted'; };

describe('manifest', () => {
  it('accepts a correctly signed manifest', () => expect(verifyManifest(signed(), config).version).toBe('1.0.1'));
  it('refuses any changed or added field', () => {
    for (const patch of [{ version: '9.9.9' }, { download_url: 'https://evil.test/a.exe' }, { sha256: 'b'.repeat(64) }, { mandatory: true }, { extra: 1 }]) {
      expect(code(() => verifyManifest({ ...signed(), ...patch }, config))).toBe('SIGNATURE_INVALID');
    }
  });
  it('refuses missing signatures, foreign keys and prototype key ids', () => {
    const { signature: _s, ...unsigned } = signed();
    expect(code(() => verifyManifest(unsigned, config))).toBe('SIGNATURE_INVALID');
    expect(code(() => verifyManifest(signed({}, generateKeyPairSync('ed25519').privateKey), config))).toBe('SIGNATURE_INVALID');
    expect(code(() => verifyManifest(signed({ key_id: 'constructor' }), config))).toBe('SIGNATURE_INVALID');
  });
  it('refuses validly signed manifests meant for something else', () => {
    expect(code(() => verifyManifest(signed({ release_channel: 'staging' }), config))).toBe('MANIFEST_INVALID');
    expect(code(() => verifyManifest(signed({ app_name: 'Other' }), config))).toBe('MANIFEST_INVALID');
    expect(code(() => verifyManifest(signed({ version: '../1.0.1' }), config))).toBe('MANIFEST_INVALID');
    expect(code(() => verifyManifest(signed({ download_url: 'http://example.com/a.exe' }), config))).toBe('INSECURE_URL');
  });
});

describe('versions', () => {
  it('orders like SemVer', () => {
    const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-dev.2', '1.0.0-dev.10', '1.0.0-staging.1', '1.0.0', '1.0.1', '1.10.0', '2.0.0'];
    expect([...ordered].reverse().sort(compareVersions)).toEqual(ordered);
  });
  it('rejects malformed versions', () => expect(['1.0', 'v1.0.0', '01.0.0', '1.0.0/..', ''].some(isVersion)).toBe(false));
});
