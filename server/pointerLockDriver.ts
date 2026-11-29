/**
 * Sigmator Pointer Lock Driver
 * Injected into pages inside the Puppeteer Chromium VM via page.evaluateOnNewDocument.
 *
 * Bridges client-side Canvas Pointer Lock into headless Chromium pages:
 *  - Ensures Element.prototype.requestPointerLock succeeds cleanly even when
 *    chrome-headless-shell lacks OS window focus.
 *  - Keeps document.pointerLockElement completely native unless virtual lock is active.
 *  - Dispatches smooth unbounded MouseEvent('mousemove', { movementX, movementY })
 *    deltas for 3D WebGL cameras, Three.js PointerLockControls, and FPS games.
 */
export function getPointerLockDriverScript(): string {
  return `
(() => {
  if (window.__sigmatorPointerBridge) return;

  let virtualLockedEl = null;
  let sigmatorEnabled = false;
  const nativeReqLock = Element.prototype.requestPointerLock;
  const nativeExitLock = Document.prototype.exitPointerLock;
  const nativePointerLockDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'pointerLockElement');

  function getNativePointerLockElement(doc) {
    if (nativePointerLockDesc && typeof nativePointerLockDesc.get === 'function') {
      try {
        return nativePointerLockDesc.get.call(doc);
      } catch {
        return null;
      }
    }
    return null;
  }

  try {
    Object.defineProperty(Document.prototype, 'pointerLockElement', {
      configurable: true,
      get() {
        return virtualLockedEl || getNativePointerLockElement(this);
      },
    });
  } catch {}

  function setVirtualLock(el) {
    const target = el && el.isConnected ? el : document.querySelector('canvas') || document.body || document.documentElement;
    if (!target || virtualLockedEl === target) return;
    virtualLockedEl = target;
    try {
      document.dispatchEvent(new Event('pointerlockchange', { bubbles: false }));
    } catch {}
    try {
      if (typeof window.__sigmatorPointerState === 'function') {
        window.__sigmatorPointerState('locked');
      }
    } catch {}
  }

  function clearVirtualLock() {
    const wasLocked = Boolean(virtualLockedEl);
    virtualLockedEl = null;
    if (nativeExitLock) {
      try {
        nativeExitLock.call(document);
      } catch {}
    }
    if (wasLocked) {
      try {
        document.dispatchEvent(new Event('pointerlockchange', { bubbles: false }));
      } catch {}
      try {
        if (typeof window.__sigmatorPointerState === 'function') {
          window.__sigmatorPointerState('unlocked');
        }
      } catch {}
    }
  }

  Element.prototype.requestPointerLock = function(...args) {
    if (nativeReqLock) {
      try {
        const res = nativeReqLock.apply(this, args);
        if (res && typeof res.then === 'function') {
          return res.catch(() => {
            setVirtualLock(this);
          }).then(() => {
            if (!getNativePointerLockElement(document)) {
              setVirtualLock(this);
            }
          });
        }
        if (!getNativePointerLockElement(document)) {
          setVirtualLock(this);
        }
        return res;
      } catch {
        setVirtualLock(this);
        return Promise.resolve();
      }
    }
    setVirtualLock(this);
    return Promise.resolve();
  };

  Document.prototype.exitPointerLock = function(...args) {
    clearVirtualLock();
    if (nativeExitLock) {
      try {
        return nativeExitLock.apply(this, args);
      } catch {}
    }
  };

  window.__sigmatorPointerBridge = {
    setEnabled(enabled) {
      sigmatorEnabled = Boolean(enabled);
      if (!sigmatorEnabled) {
        clearVirtualLock();
      }
    },
    ensureLocked(cx, cy) {
      if (virtualLockedEl && virtualLockedEl.isConnected) return true;
      if (getNativePointerLockElement(document)) return true;
      if (!sigmatorEnabled) return false;
      const hit = typeof cx === 'number' && typeof cy === 'number'
        ? document.elementFromPoint(cx, cy)
        : null;
      const target =
        (hit && hit.closest && hit.closest('canvas')) ||
        hit ||
        document.querySelector('canvas') ||
        document.body;
      if (target) {
        setVirtualLock(target);
        return true;
      }
      return false;
    },
    dispatchMove(dx, dy, clientX, clientY, buttons) {
      const target =
        virtualLockedEl ||
        getNativePointerLockElement(document) ||
        document.elementFromPoint(clientX, clientY) ||
        document.body ||
        document.documentElement;
      if (!target) return;

      const ev = new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: Number.isFinite(clientX) ? clientX : 0,
        clientY: Number.isFinite(clientY) ? clientY : 0,
        screenX: Number.isFinite(clientX) ? clientX : 0,
        screenY: Number.isFinite(clientY) ? clientY : 0,
        buttons: Number.isFinite(buttons) ? buttons : 0,
      });

      try {
        Object.defineProperty(ev, 'movementX', { value: dx });
        Object.defineProperty(ev, 'movementY', { value: dy });
      } catch {}

      target.dispatchEvent(ev);
    },
    unlock() {
      clearVirtualLock();
    },
  };
})();
`;
}
