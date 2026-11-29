import test from 'node:test';
import assert from 'node:assert/strict';
import { isBlockedIp, normalizeAndValidateUrl, validateVmSettings } from './urlGuard';
import { DEFAULT_VM_SETTINGS } from '../src/types/emulator';

test('normalizes bare domains to https URLs', () => {
  const res = normalizeAndValidateUrl('wikipedia.org');
  assert.equal(res.valid, true);
  assert.equal(res.url, 'https://wikipedia.org/');
  assert.equal(res.hostname, 'wikipedia.org');
});

test('preserves http/https schemes and paths', () => {
  const res = normalizeAndValidateUrl('https://threejs.org/examples/?q=water');
  assert.equal(res.valid, true);
  assert.equal(res.url, 'https://threejs.org/examples/?q=water');
});

test('rejects dangerous schemes', () => {
  assert.equal(normalizeAndValidateUrl('javascript:alert(1)').valid, false);
  assert.equal(normalizeAndValidateUrl('file:///etc/passwd').valid, false);
  assert.equal(normalizeAndValidateUrl('data:text/html,<h1>x</h1>').valid, false);
});

test('blocks loopback, private, and cloud metadata SSRF targets', () => {
  assert.equal(normalizeAndValidateUrl('http://localhost:3000').valid, false);
  assert.equal(normalizeAndValidateUrl('http://127.0.0.1:8080').valid, false);
  assert.equal(normalizeAndValidateUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(normalizeAndValidateUrl('http://10.0.0.5').valid, false);
  assert.equal(normalizeAndValidateUrl('http://192.168.1.1').valid, false);
  assert.equal(normalizeAndValidateUrl('http://[::1]:3000').valid, false);
  assert.equal(isBlockedIp('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIp('8.8.8.8'), false);
  assert.equal(isBlockedIp('172.32.0.1'), false);
  assert.equal(isBlockedIp('172.16.5.4'), true);
});

test('clamps and validates VM settings safely', () => {
  const validated = validateVmSettings(
    {
      graphicsAcceleration: false,
      turboFps: 60,
      quality: 120,
      width: 9999,
      height: 100,
      codec: 'png',
      networkProfile: 'slow4g',
      pointerLock: true,
    },
    DEFAULT_VM_SETTINGS
  );
  assert.equal(validated.graphicsAcceleration, false);
  assert.equal(validated.turboFps, 60);
  assert.equal(validated.quality, 95);
  assert.equal(validated.width, 1920);
  assert.equal(validated.height, 480);
  assert.equal(validated.codec, 'png');
  assert.equal(validated.networkProfile, 'slow4g');
  assert.equal(validated.pointerLock, true);

  const fallback = validateVmSettings(
    { networkProfile: 'invalid-net' as unknown as 'fast4g' },
    DEFAULT_VM_SETTINGS
  );
  assert.equal(fallback.networkProfile, 'fast4g');
  assert.equal(fallback.pointerLock, false);
});
