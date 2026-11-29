import net from 'node:net';
import type { VmSettings } from '../src/types/emulator';
import { DEFAULT_VM_SETTINGS } from '../src/types/emulator';

export interface UrlValidationResult {
  valid: boolean;
  url?: string;
  hostname?: string;
  error?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
]);

/**
 * Checks whether an IPv4 or IPv6 address belongs to a loopback, private,
 * link-local, or reserved internal network range.
 */
export function isBlockedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    const v4Part = normalized.slice(7);
    if (net.isIPv4(v4Part)) {
      return isBlockedIp(v4Part);
    }
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8 ("this host")
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    // Unique local addresses fc00::/7 (fc.. or fd..)
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    // Link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;
    return false;
  }

  return false;
}

/**
 * Normalizes a user-entered domain or URL into an https:// URL and validates
 * it against unsafe schemes and internal/SSRF hostnames.
 */
export function normalizeAndValidateUrl(rawInput: string): UrlValidationResult {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter a website domain or URL to emulate.' };
  }

  // Reject explicit non-http(s) schemes early
  const explicitSchemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (explicitSchemeMatch) {
    const scheme = explicitSchemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return {
        valid: false,
        error: `Unsupported URL scheme "${scheme}:". Only http:// and https:// websites are allowed.`,
      };
    }
  }

  // Reject spaces or obvious control characters
  if (/[\s\u0000-\u001f]/.test(trimmed)) {
    return { valid: false, error: 'URL cannot contain spaces or control characters.' };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { valid: false, error: 'Invalid website domain or URL format.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only HTTP and HTTPS protocols are supported.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) {
    return { valid: false, error: 'Missing hostname in URL.' };
  }

  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { valid: false, error: 'Access to local or internal network hostnames is blocked.' };
  }

  // Strip brackets for IPv6 literals before IP check
  const bareHost = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;

  if (net.isIP(bareHost)) {
    if (isBlockedIp(bareHost)) {
      return { valid: false, error: 'Access to private, loopback, or metadata IP addresses is blocked.' };
    }
  } else {
    // Require a valid public-looking domain with at least one dot
    if (!hostname.includes('.') || hostname.startsWith('.') || hostname.includes('..')) {
      return { valid: false, error: 'Enter a valid public domain name (e.g. wikipedia.org).' };
    }
  }

  return {
    valid: true,
    url: parsed.toString(),
    hostname,
  };
}

/**
 * Validates and clamps incoming VM settings from the client so invalid numbers
 * or malformed values cannot destabilize Puppeteer or CDP.
 */
export function validateVmSettings(
  raw: Partial<VmSettings> | undefined | null,
  current: VmSettings = DEFAULT_VM_SETTINGS
): VmSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...current };
  }

  const turboFps = raw.turboFps === 60 || raw.turboFps === 30 || raw.turboFps === 15
    ? raw.turboFps
    : current.turboFps;

  const codec = raw.codec === 'jpeg' || raw.codec === 'png' ? raw.codec : current.codec;

  const qualityRaw = typeof raw.quality === 'number' && Number.isFinite(raw.quality)
    ? Math.round(raw.quality)
    : current.quality;
  const quality = Math.min(95, Math.max(40, qualityRaw));

  const devicePreset =
    raw.devicePreset === 'desktop' || raw.devicePreset === 'laptop' || raw.devicePreset === 'mobile'
      ? raw.devicePreset
      : current.devicePreset;

  const widthRaw = typeof raw.width === 'number' && Number.isFinite(raw.width)
    ? Math.round(raw.width)
    : current.width;
  const heightRaw = typeof raw.height === 'number' && Number.isFinite(raw.height)
    ? Math.round(raw.height)
    : current.height;

  const width = Math.min(1920, Math.max(320, widthRaw));
  const height = Math.min(1080, Math.max(480, heightRaw));

  const audioBufferSize =
    raw.audioBufferSize === 1024 || raw.audioBufferSize === 2048 || raw.audioBufferSize === 4096
      ? raw.audioBufferSize
      : current.audioBufferSize;

  const networkProfile =
    raw.networkProfile === 'fast4g' ||
    raw.networkProfile === 'slow4g' ||
    raw.networkProfile === 'fast3g' ||
    raw.networkProfile === 'unlimited'
      ? raw.networkProfile
      : current.networkProfile;

  return {
    graphicsAcceleration:
      typeof raw.graphicsAcceleration === 'boolean'
        ? raw.graphicsAcceleration
        : current.graphicsAcceleration,
    turboFps,
    codec,
    quality,
    width,
    height,
    devicePreset,
    webAudeerEnabled:
      typeof raw.webAudeerEnabled === 'boolean'
        ? raw.webAudeerEnabled
        : current.webAudeerEnabled,
    audioBufferSize,
    networkProfile,
    pointerLock:
      typeof raw.pointerLock === 'boolean' ? raw.pointerLock : current.pointerLock,
  };
}
