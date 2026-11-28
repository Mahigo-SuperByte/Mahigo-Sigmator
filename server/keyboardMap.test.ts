import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCdpKeyEvent } from './keyboardMap';

test('maps Backspace with windowsVirtualKeyCode 8 and rawKeyDown', () => {
  const ev = buildCdpKeyEvent({ action: 'down', key: 'Backspace', code: 'Backspace', modifiers: 0 });
  assert.equal(ev.type, 'rawKeyDown');
  assert.equal(ev.windowsVirtualKeyCode, 8);
  assert.equal(ev.text, undefined);
});

test('maps Enter with windowsVirtualKeyCode 13 and carriage return text', () => {
  const ev = buildCdpKeyEvent({ action: 'down', key: 'Enter', code: 'Enter', modifiers: 0 });
  assert.equal(ev.type, 'keyDown');
  assert.equal(ev.windowsVirtualKeyCode, 13);
  assert.equal(ev.text, '\r');
  assert.equal(ev.unmodifiedText, '\r');
});

test('maps Shift+A with Shift modifier (8) and uppercase text A', () => {
  const ev = buildCdpKeyEvent({ action: 'down', key: 'A', code: 'KeyA', modifiers: 8 });
  assert.equal(ev.type, 'keyDown');
  assert.equal(ev.windowsVirtualKeyCode, 65);
  assert.equal(ev.modifiers, 8);
  assert.equal(ev.text, 'A');
});

test('suppresses text when Ctrl (2) is held for Ctrl+A shortcut', () => {
  const ev = buildCdpKeyEvent({ action: 'down', key: 'a', code: 'KeyA', modifiers: 2 });
  assert.equal(ev.type, 'rawKeyDown');
  assert.equal(ev.windowsVirtualKeyCode, 65);
  assert.equal(ev.modifiers, 2);
  assert.equal(ev.text, undefined);
});

test('maps ControlLeft and ShiftRight modifier keys with proper key codes and locations', () => {
  const ctrl = buildCdpKeyEvent({ action: 'down', key: 'Control', code: 'ControlLeft', location: 1, modifiers: 2 });
  assert.equal(ctrl.type, 'rawKeyDown');
  assert.equal(ctrl.windowsVirtualKeyCode, 17);
  assert.equal(ctrl.location, 1);

  const shiftUp = buildCdpKeyEvent({ action: 'up', key: 'Shift', code: 'ShiftRight', location: 2, modifiers: 0 });
  assert.equal(shiftUp.type, 'keyUp');
  assert.equal(shiftUp.windowsVirtualKeyCode, 16);
  assert.equal(shiftUp.location, 2);
});
