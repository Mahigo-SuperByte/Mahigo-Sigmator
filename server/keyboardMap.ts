export interface CdpKeyPayload {
  type: 'keyDown' | 'rawKeyDown' | 'keyUp';
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  nativeVirtualKeyCode: number;
  text?: string;
  unmodifiedText?: string;
  modifiers: number;
  location: number;
  isKeypad: boolean;
  autoRepeat?: boolean;
}

export interface ClientKeyInput {
  action: 'down' | 'up';
  key: string;
  code?: string;
  keyCode?: number;
  location?: number;
  repeat?: boolean;
  modifiers?: number;
}

const CODE_TO_VK: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  NumpadEnter: 13,
  ShiftLeft: 16,
  ShiftRight: 16,
  ControlLeft: 17,
  ControlRight: 17,
  AltLeft: 18,
  AltRight: 18,
  Pause: 19,
  CapsLock: 20,
  Escape: 27,
  Space: 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  PrintScreen: 44,
  Insert: 45,
  Delete: 46,
  MetaLeft: 91,
  MetaRight: 92,
  ContextMenu: 93,
  Numpad0: 96,
  Numpad1: 97,
  Numpad2: 98,
  Numpad3: 99,
  Numpad4: 100,
  Numpad5: 101,
  Numpad6: 102,
  Numpad7: 103,
  Numpad8: 104,
  Numpad9: 105,
  NumpadMultiply: 106,
  NumpadAdd: 107,
  NumpadSubtract: 109,
  NumpadDecimal: 110,
  NumpadDivide: 111,
  F1: 112,
  F2: 113,
  F3: 114,
  F4: 115,
  F5: 116,
  F6: 117,
  F7: 118,
  F8: 119,
  F9: 120,
  F10: 121,
  F11: 122,
  F12: 123,
  NumLock: 144,
  ScrollLock: 145,
  Semicolon: 186,
  Equal: 187,
  Comma: 188,
  Minus: 189,
  Period: 190,
  Slash: 191,
  Backquote: 192,
  BracketLeft: 219,
  Backslash: 220,
  BracketRight: 221,
  Quote: 222,
};

const KEY_TO_VK: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Shift: 16,
  Control: 17,
  Alt: 18,
  Pause: 19,
  CapsLock: 20,
  Escape: 27,
  ' ': 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Insert: 45,
  Delete: 46,
  Meta: 91,
  ContextMenu: 93,
  ';': 186,
  ':': 186,
  '=': 187,
  '+': 187,
  ',': 188,
  '<': 188,
  '-': 189,
  '_': 189,
  '.': 190,
  '>': 190,
  '/': 191,
  '?': 191,
  '`': 192,
  '~': 192,
  '[': 219,
  '{': 219,
  '\\': 220,
  '|': 220,
  ']': 221,
  '}': 221,
  "'": 222,
  '"': 222,
};

export function resolveVirtualKeyCode(key: string, code?: string, fallbackKeyCode?: number): number {
  if (code && CODE_TO_VK[code] !== undefined) {
    return CODE_TO_VK[code];
  }
  if (code && /^Key([A-Z])$/.test(code)) {
    return code.charCodeAt(3); // 'A'..'Z' -> 65..90
  }
  if (code && /^Digit([0-9])$/.test(code)) {
    return code.charCodeAt(5); // '0'..'9' -> 48..57
  }
  if (KEY_TO_VK[key] !== undefined) {
    return KEY_TO_VK[key];
  }
  if (key.length === 1) {
    const upper = key.toUpperCase().charCodeAt(0);
    if ((upper >= 65 && upper <= 90) || (upper >= 48 && upper <= 57)) {
      return upper;
    }
  }
  return typeof fallbackKeyCode === 'number' && fallbackKeyCode > 0 ? fallbackKeyCode : 0;
}

export function resolveKeyCodeString(key: string, code?: string): string {
  if (code) return code;
  if (key === ' ') return 'Space';
  if (key.length === 1) {
    const upper = key.toUpperCase();
    if (upper >= 'A' && upper <= 'Z') return `Key${upper}`;
    if (upper >= '0' && upper <= '9') return `Digit${upper}`;
  }
  return key;
}

/**
 * Converts a browser KeyboardEvent payload into a Chromium CDP Input.dispatchKeyEvent
 * descriptor matching Puppeteer's CdpKeyboard behavior (including Enter, Backspace,
 * Shift, Control, Alt, Meta, and non-text shortcuts like Ctrl+A/C/V).
 */
export function buildCdpKeyEvent(msg: ClientKeyInput): CdpKeyPayload {
  const key = msg.key || '';
  const code = resolveKeyCodeString(key, msg.code);
  const vk = resolveVirtualKeyCode(key, code, msg.keyCode);
  const modifiers = Number(msg.modifiers) || 0;
  const location = Number(msg.location) || (code.endsWith('Right') ? 2 : code.startsWith('Numpad') ? 3 : 0);
  const isKeypad = location === 3;

  if (msg.action === 'up') {
    return {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      modifiers,
      location,
      isKeypad,
    };
  }

  // Any modifier other than Shift (Alt=1, Ctrl=2, Meta=4) suppresses text insertion
  // so shortcuts like Ctrl+A, Ctrl+C, Ctrl+Backspace dispatch as rawKeyDown commands.
  const hasNonShiftModifier = (modifiers & ~8) !== 0;

  let text: string | undefined;
  if (!hasNonShiftModifier) {
    if (key === 'Enter') {
      text = '\r';
    } else if (key.length === 1) {
      text = key;
    }
  }

  return {
    type: text ? 'keyDown' : 'rawKeyDown',
    key,
    code,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
    ...(text ? { text, unmodifiedText: text } : {}),
    modifiers,
    location,
    isKeypad,
    autoRepeat: Boolean(msg.repeat),
  };
}
