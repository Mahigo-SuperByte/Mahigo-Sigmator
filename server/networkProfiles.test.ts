import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStealthUserAgentConfig,
  getCdpNetworkConditions,
} from './networkProfiles';

test('maps fast4g to Chromium Fast 4G cellular4g CDP network conditions', () => {
  const cond = getCdpNetworkConditions('fast4g');
  assert.equal(cond.offline, false);
  assert.equal(cond.connectionType, 'cellular4g');
  assert.equal(cond.downloadThroughput, 1012500);
  assert.equal(cond.uploadThroughput, 168750);
  assert.equal(cond.latency, 165);
});

test('maps unlimited to unthrottled wifi CDP network conditions', () => {
  const cond = getCdpNetworkConditions('unlimited');
  assert.equal(cond.offline, false);
  assert.equal(cond.connectionType, 'wifi');
  assert.equal(cond.downloadThroughput, -1);
  assert.equal(cond.uploadThroughput, -1);
  assert.equal(cond.latency, 0);
});

test('builds matched User-Agent and Sec-CH-UA metadata without HeadlessChrome', () => {
  const desktop = buildStealthUserAgentConfig('HeadlessChrome/155.0.8059.12', 'desktop');
  assert.equal(desktop.userAgent.includes('HeadlessChrome'), false);
  assert.equal(desktop.userAgent.includes('Chrome/155.0.8059.12'), true);
  assert.equal(desktop.userAgentMetadata.mobile, false);
  assert.equal(
    desktop.userAgentMetadata.brands.some((b) => b.brand === 'Google Chrome' && b.version === '155'),
    true
  );

  const mobile = buildStealthUserAgentConfig('HeadlessChrome/155.0.8059.12', 'mobile');
  assert.equal(mobile.userAgentMetadata.mobile, true);
  assert.equal(mobile.userAgentMetadata.platform, 'Android');
  assert.equal(mobile.userAgent.includes('Mobile'), true);
});
