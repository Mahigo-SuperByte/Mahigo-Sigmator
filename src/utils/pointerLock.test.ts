import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceVirtualCursor, scalePointerDelta } from './pointerLock';

test('scales pointer lock deltas and preserves sub-pixel remainders', () => {
  const step1 = scalePointerDelta(1, 0, 0, 0, 640, 360, 1280, 720);
  assert.equal(step1.deltaX, 2);
  assert.equal(step1.deltaY, 0);

  // Half-pixel scaled movement accumulates across two frames
  const slow1 = scalePointerDelta(1, 1, 0, 0, 1280, 720, 640, 360);
  assert.equal(slow1.deltaX, 0);
  assert.equal(slow1.remX, 0.5);

  const slow2 = scalePointerDelta(1, 1, slow1.remX, slow1.remY, 1280, 720, 640, 360);
  assert.equal(slow2.deltaX, 1);
  assert.equal(slow2.deltaY, 1);
  assert.equal(slow2.remX, 0);
});

test('clamps virtual cursor inside VM viewport bounds', () => {
  assert.deepEqual(advanceVirtualCursor({ x: 640, y: 360 }, 50, -40, 1280, 720), {
    x: 690,
    y: 320,
  });
  assert.deepEqual(advanceVirtualCursor({ x: 1270, y: 10 }, 50, -40, 1280, 720), {
    x: 1280,
    y: 0,
  });
});
