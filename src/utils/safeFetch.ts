/**
 * Bulletproof fetch utility and browser extension immunization.
 * Protects against rogue extensions (such as Urban VPN eppiocemhmnlbhjplcgkofciiegomcon)
 * whose buggy response interceptors throw:
 * "TypeError: Cannot read properties of undefined (reading 'M_ID')"
 */

let cachedNativeFetch: typeof fetch | null = null;

export function isExtensionMIdError(error: unknown): boolean {
  if (!error) return false;
  const msg = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error && error.stack ? error.stack : '';
  return (
    msg.includes('M_ID') ||
    msg.includes('which has only a getter') ||
    stack.includes('chrome-extension://') ||
    stack.includes('eppiocemhmnlbhjplcgkofciiegomcon')
  );
}

export function getCleanNativeFetch(): typeof fetch {
  if (cachedNativeFetch) return cachedNativeFetch;

  if (typeof window === 'undefined') {
    return globalThis.fetch;
  }

  // 1. Check if captured in index.html before extension scripts executed
  const preserved = (window as unknown as { __sigmatorNativeFetch?: typeof fetch })
    .__sigmatorNativeFetch;
  if (typeof preserved === 'function') {
    cachedNativeFetch = preserved;
    return cachedNativeFetch;
  }

  // 2. If window.fetch is a clean native function, use it
  if (typeof window.fetch === 'function' && window.fetch.toString().includes('[native code]')) {
    cachedNativeFetch = window.fetch.bind(window);
    return cachedNativeFetch;
  }

  // 3. Extract fresh native fetch from an isolated hidden iframe
  try {
    if (typeof document !== 'undefined' && document.createElement) {
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      const root = document.head || document.documentElement || document.body;
      if (root) {
        root.appendChild(iframe);
        if (iframe.contentWindow && typeof iframe.contentWindow.fetch === 'function') {
          const clean = iframe.contentWindow.fetch.bind(window);
          iframe.remove();
          cachedNativeFetch = clean;
          return cachedNativeFetch;
        }
        iframe.remove();
      }
    }
  } catch {
    // Iframe extraction fallback
  }

  return window.fetch ? window.fetch.bind(window) : globalThis.fetch;
}

export async function safeFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const cleanFetch = getCleanNativeFetch();
  try {
    return await cleanFetch(input, init);
  } catch (err) {
    if (isExtensionMIdError(err)) {
      // Force fresh clean fetch extraction and retry once
      cachedNativeFetch = null;
      const fallbackFetch = getCleanNativeFetch();
      return await fallbackFetch(input, init);
    }
    throw err;
  }
}
