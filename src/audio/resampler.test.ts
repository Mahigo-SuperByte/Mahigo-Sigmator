import test from 'node:test';
import assert from 'node:assert/strict';
import { ContinuousResampler } from './resampler';

test('passes through 1:1 sample rate cleanly', () => {
  const resampler = new ContinuousResampler();
  const pcm = new Int16Array([16384, -16384, 8192, -8192]);
  const out = resampler.resampleInt16Interleaved(pcm, 2, 48000, 48000);
  assert.equal(out.left.length, 2);
  assert.ok(Math.abs(out.left[0] - 0.5) < 0.001);
  assert.ok(Math.abs(out.right[0] + 0.5) < 0.001);
});

test('maintains smooth monotonic slope across packet boundaries at 44.1kHz -> 48kHz', () => {
  const resampler = new ContinuousResampler();
  // Generate a smooth linear ramp across two 100-frame packets
  const totalFrames = 200;
  const full = new Int16Array(totalFrames * 2);
  for (let i = 0; i < totalFrames; i++) {
    const val = Math.round((i / totalFrames) * 20000);
    full[i * 2] = val;
    full[i * 2 + 1] = -val;
  }

  const p1 = resampler.resampleInt16Interleaved(full.subarray(0, 200), 2, 44100, 48000);
  const p2 = resampler.resampleInt16Interleaved(full.subarray(200, 400), 2, 44100, 48000);

  const combinedL = [...p1.left, ...p2.left];
  assert.ok(combinedL.length > 205);

  // Verify every sample increases smoothly without backward steps or boundary glitches
  for (let i = 1; i < combinedL.length; i++) {
    const delta = combinedL[i] - combinedL[i - 1];
    assert.ok(delta >= 0 && delta < 0.01, `Unexpected jump at index ${i}: ${delta}`);
  }
});
