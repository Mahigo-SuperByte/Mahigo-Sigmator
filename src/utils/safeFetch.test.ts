import test from 'node:test';
import assert from 'node:assert/strict';
import { isExtensionMIdError, safeFetch } from './safeFetch';

test('isExtensionMIdError accurately identifies M_ID and extension runtime errors', () => {
  const err1 = new TypeError("Cannot read properties of undefined (reading 'M_ID')");
  assert.equal(isExtensionMIdError(err1), true);

  const err2 = new Error('chrome-extension://eppiocemhmnlbhjplcgkofciiegomcon/libs/requests.js');
  assert.equal(isExtensionMIdError(err2), true);

  const err3 = new TypeError('Cannot set property fetch of #<Window> which has only a getter');
  assert.equal(isExtensionMIdError(err3), true);

  const normalErr = new Error('Network connection lost');
  assert.equal(isExtensionMIdError(normalErr), false);
  assert.equal(isExtensionMIdError(null), false);
  assert.equal(isExtensionMIdError(undefined), false);
});

test('safeFetch executes successfully in Node runtime with globalThis fallback', async () => {
  const resp = await safeFetch('data:text/plain;charset=utf-8,hello-sigmator');
  const text = await resp.text();
  assert.equal(text, 'hello-sigmator');
});
