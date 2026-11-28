import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeViewportScale,
  extractDomainLabel,
  formatBitrate,
  formatDb,
  getRateLimitFallback,
} from './telemetry';

test('formats bitrate in kbps and Mbps accurately', () => {
  assert.equal(formatBitrate(0), '0 kbps');
  assert.equal(formatBitrate(420), '420 kbps');
  assert.equal(formatBitrate(2450), '2.45 Mbps');
});

test('formats RMS levels to dBFS cleanly', () => {
  assert.equal(formatDb(0), '-80.0 dB');
  assert.equal(formatDb(1), '0.0 dB');
  assert.equal(formatDb(0.5), '-6.0 dB');
});

test('extracts clean domain label without www prefix', () => {
  assert.equal(extractDomainLabel('https://www.wikipedia.org/wiki/Main_Page'), 'wikipedia.org');
  assert.equal(extractDomainLabel(''), 'about:blank');
});

test('computes aspect-preserving viewport dimensions', () => {
  const scaled = computeViewportScale(1000, 800, 1280, 720);
  assert.equal(scaled.width, 1000);
  assert.equal(scaled.height, 562);
});

test('maps scratch.mit.edu URLs to TurboWarp fallbacks on HTTP 429', () => {
  assert.deepEqual(getRateLimitFallback('https://scratch.mit.edu/'), {
    label: 'Open in TurboWarp (Scratch 3.0)',
    url: 'https://turbowarp.org/editor',
  });
  assert.deepEqual(getRateLimitFallback('https://scratch.mit.edu/projects/10128407/editor'), {
    label: 'Open Project in TurboWarp',
    url: 'https://turbowarp.org/10128407',
  });
  assert.equal(getRateLimitFallback('https://example.com/'), null);
});
