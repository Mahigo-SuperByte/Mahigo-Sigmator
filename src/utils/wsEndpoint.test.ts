import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBackendApiUrl,
  isLoopbackHost,
  isStaticOnlyHost,
  normalizeBackendUrl,
  resolveEmulatorWsUrl,
  sanitizeStoredBackendUrl,
  shouldAttemptAutoConnect,
} from './wsEndpoint';

test('normalizes bare domains, ws URLs, and localhost cleanly', () => {
  assert.equal(normalizeBackendUrl('vm.sigmator.dev/'), 'https://vm.sigmator.dev');
  assert.equal(normalizeBackendUrl('wss://vm.sigmator.dev/ws/emulator'), 'https://vm.sigmator.dev');
  assert.equal(normalizeBackendUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeBackendUrl('ws://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.equal(normalizeBackendUrl('javascript:alert(1)'), null);
  assert.equal(normalizeBackendUrl(''), null);
});

test('resolves query, stored, env, and default same-origin WebSocket URLs in priority order', () => {
  const def = resolveEmulatorWsUrl({
    locationProtocol: 'https:',
    locationHost: 'sigmator.edgeone.dev',
  });
  assert.equal(def.wsUrl, 'wss://sigmator.edgeone.dev/ws/emulator');
  assert.equal(def.apiOrigin, '');
  assert.equal(def.isCustomBackend, false);

  const custom = resolveEmulatorWsUrl({
    locationProtocol: 'https:',
    locationHost: 'sigmator.edgeone.dev',
    configuredBackend: 'https://runner.example.com:8443',
    envBackend: 'https://env.example.com',
  });
  assert.equal(custom.wsUrl, 'wss://runner.example.com:8443/ws/emulator');
  assert.equal(custom.apiOrigin, 'https://runner.example.com:8443');
  assert.equal(custom.isCustomBackend, true);

  const queryOverride = resolveEmulatorWsUrl({
    locationProtocol: 'https:',
    locationHost: 'sigmator.edgeone.dev',
    configuredBackend: 'https://runner.example.com',
    queryBackend: 'http://localhost:3000',
  });
  assert.equal(queryOverride.wsUrl, 'ws://localhost:3000/ws/emulator');
  assert.equal(queryOverride.apiOrigin, 'http://localhost:3000');
});

test('detects static-only preview domains and gates initial auto-connect cleanly', () => {
  assert.equal(isStaticOnlyHost('sigmator-dpbxj4y3vf7q.edgeone.dev'), true);
  assert.equal(isStaticOnlyHost('sigmator.edgeone.app'), true);
  assert.equal(isStaticOnlyHost('sigmator.edgeone.site'), true);
  assert.equal(isStaticOnlyHost('app.pages.dev'), true);
  assert.equal(isStaticOnlyHost('localhost:3000'), false);
  assert.equal(isStaticOnlyHost('ais-dev-123.asia-southeast1.run.app'), false);
  assert.equal(isStaticOnlyHost('not-edgeone.dev'), false);

  const staticDefault = resolveEmulatorWsUrl({
    locationProtocol: 'https:',
    locationHost: 'sigmator-dpbxj4y3vf7q.edgeone.dev',
  });
  assert.equal(
    shouldAttemptAutoConnect({
      endpoint: staticDefault,
      locationHost: 'sigmator-dpbxj4y3vf7q.edgeone.dev',
      manualRetry: false,
    }),
    false
  );
  assert.equal(
    shouldAttemptAutoConnect({
      endpoint: staticDefault,
      locationHost: 'sigmator-dpbxj4y3vf7q.edgeone.dev',
      manualRetry: true,
    }),
    true
  );

  const staticWithBackend = resolveEmulatorWsUrl({
    locationProtocol: 'https:',
    locationHost: 'sigmator-dpbxj4y3vf7q.edgeone.dev',
    configuredBackend: 'https://vm.example.com',
  });
  assert.equal(
    shouldAttemptAutoConnect({
      endpoint: staticWithBackend,
      locationHost: 'sigmator-dpbxj4y3vf7q.edgeone.dev',
      manualRetry: false,
    }),
    true
  );
});

test('blocks stale stored loopback backend URLs on non-loopback hosts', () => {
  assert.equal(isLoopbackHost('http://localhost:3000'), true);
  assert.equal(isLoopbackHost('127.0.0.1:3000'), true);
  assert.equal(isLoopbackHost('sigmator.edgeone.dev'), false);

  assert.equal(
    sanitizeStoredBackendUrl('http://localhost:3000', 'sigmator.edgeone.dev'),
    null
  );
  assert.equal(
    sanitizeStoredBackendUrl('http://localhost:3000', 'localhost:3000'),
    'http://localhost:3000'
  );
  assert.equal(
    sanitizeStoredBackendUrl('https://vm.example.com', 'sigmator.edgeone.dev'),
    'https://vm.example.com'
  );

  const remoteWithLocalhost = resolveEmulatorWsUrl({
    locationProtocol: 'https:',
    locationHost: 'sigmator.edgeone.dev',
    configuredBackend: 'http://localhost:3000',
  });
  assert.equal(
    shouldAttemptAutoConnect({
      endpoint: remoteWithLocalhost,
      locationHost: 'sigmator.edgeone.dev',
      manualRetry: false,
    }),
    false
  );
});

test('builds relative or remote API URLs properly', () => {
  assert.equal(buildBackendApiUrl('/api/dns?domain=example.com', ''), '/api/dns?domain=example.com');
  assert.equal(
    buildBackendApiUrl('/api/downloads/abc', 'https://vm.example.com'),
    'https://vm.example.com/api/downloads/abc'
  );
});
