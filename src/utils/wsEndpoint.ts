import { safeFetch } from './safeFetch';

export const BACKEND_STORAGE_KEY = 'sigmator.vmBackendUrl';

export interface ResolvedWsEndpoint {
  wsUrl: string;
  apiOrigin: string;
  isCustomBackend: boolean;
  configuredUrl: string | null;
}

/**
 * Normalizes a user- or env-supplied Sigmator VM backend URL.
 * Accepts http(s):// or ws(s):// URLs, or bare host(:port) values,
 * returning a clean scheme://host origin (no trailing slash) or null if invalid.
 */
export function normalizeBackendUrl(rawInput: string | null | undefined): string | null {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) return null;

  if (/[\s\u0000-\u001f]/.test(trimmed)) return null;

  const hasSchemePrefix = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  if (!hasSchemePrefix) {
    const nonPortScheme = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):(?![0-9]+(?:\/|$))/);
    if (nonPortScheme) {
      return null;
    }
  } else {
    const scheme = trimmed.split(':')[0].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https' && scheme !== 'ws' && scheme !== 'wss') {
      return null;
    }
  }

  const withScheme = /^(https?|wss?):\/\//i.test(trimmed)
    ? trimmed
    : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(trimmed)
      ? `http://${trimmed}`
      : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname) return null;
    const httpProtocol =
      parsed.protocol === 'ws:' || parsed.protocol === 'http:' ? 'http:' : 'https:';
    return `${httpProtocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function resolveEmulatorWsUrl(options: {
  locationProtocol: string;
  locationHost: string;
  configuredBackend?: string | null;
  envBackend?: string | null;
  queryBackend?: string | null;
}): ResolvedWsEndpoint {
  const candidate =
    normalizeBackendUrl(options.queryBackend) ??
    normalizeBackendUrl(options.configuredBackend) ??
    normalizeBackendUrl(options.envBackend);

  if (candidate) {
    const parsed = new URL(candidate);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return {
      wsUrl: `${wsProto}//${parsed.host}/ws/emulator`,
      apiOrigin: candidate,
      isCustomBackend: true,
      configuredUrl: candidate,
    };
  }

  const wsProto = options.locationProtocol === 'https:' ? 'wss:' : 'ws:';
  return {
    wsUrl: `${wsProto}//${options.locationHost}/ws/emulator`,
    apiOrigin: '',
    isCustomBackend: false,
    configuredUrl: null,
  };
}

export function buildBackendApiUrl(path: string, apiOrigin: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return apiOrigin ? `${apiOrigin}${cleanPath}` : cleanPath;
}

const STATIC_HOST_SUFFIXES = [
  '.edgeone.dev',
  '.edgeone.app',
  '.edgeone.site',
  '.edgeone.ai',
  '.pages.dev',
  '.github.io',
  '.gitlab.io',
  '.netlify.app',
  '.surge.sh',
];

export function isLoopbackHost(hostOrUrl: string | null | undefined): boolean {
  const raw = (hostOrUrl ?? '').trim().toLowerCase();
  if (!raw) return false;
  let hostname = raw;
  try {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
      hostname = new URL(raw).hostname.toLowerCase();
    } else {
      hostname = new URL(`http://${raw}`).hostname.toLowerCase();
    }
  } catch {
    hostname = raw.split('/')[0].split(':')[0];
  }
  const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  return bare === 'localhost' || bare === '127.0.0.1' || bare === '::1' || bare === '0.0.0.0';
}

export function sanitizeStoredBackendUrl(
  rawStored: string | null | undefined,
  locationHost: string
): string | null {
  const normalized = normalizeBackendUrl(rawStored);
  if (!normalized) return null;
  if (isLoopbackHost(normalized) && !isLoopbackHost(locationHost)) {
    return null;
  }
  return normalized;
}

export function isStaticOnlyHost(locationHost: string): boolean {
  const hostname = locationHost.trim().toLowerCase().split(':')[0];
  if (!hostname) return false;
  return STATIC_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix.slice(1) || hostname.endsWith(suffix)
  );
}

export function shouldAttemptAutoConnect(options: {
  endpoint: ResolvedWsEndpoint;
  locationHost: string;
  manualRetry: boolean;
}): boolean {
  if (options.manualRetry) {
    return true;
  }
  if (options.endpoint.isCustomBackend) {
    if (
      options.endpoint.configuredUrl &&
      isLoopbackHost(options.endpoint.configuredUrl) &&
      !isLoopbackHost(options.locationHost)
    ) {
      return false;
    }
    return true;
  }
  return !isStaticOnlyHost(options.locationHost);
}

export type HealthProbeResult = 'ok' | 'static-or-wrong-service' | 'unreachable';

export async function probeBackendHealth(
  apiOrigin: string,
  signal?: AbortSignal
): Promise<HealthProbeResult> {
  try {
    const resp = await safeFetch(buildBackendApiUrl('/api/health', apiOrigin), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal,
    });
    const contentType = resp.headers.get('content-type') || '';
    if (!resp.ok || !contentType.includes('application/json')) {
      return 'static-or-wrong-service';
    }
    const data = (await resp.json()) as { ok?: unknown; service?: unknown } | null;
    if (data && data.ok === true && data.service === 'sigmator-vm') {
      return 'ok';
    }
    return 'static-or-wrong-service';
  } catch {
    return 'unreachable';
  }
}
