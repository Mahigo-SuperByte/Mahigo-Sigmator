import { PredefinedNetworkConditions } from 'puppeteer-core';
import type { DevicePreset, NetworkProfile } from '../src/types/emulator';

export interface CdpNetworkConditionPayload {
  offline: boolean;
  latency: number;
  downloadThroughput: number;
  uploadThroughput: number;
  connectionType: 'cellular4g' | 'cellular3g' | 'wifi';
}

export const NETWORK_PROFILE_DETAILS: Record<
  NetworkProfile,
  { label: string; shortLabel: string; summary: string }
> = {
  fast4g: {
    label: 'Fast 4G',
    shortLabel: 'Fast 4G',
    summary: '8.1 Mbps Down · 1.35 Mbps Up · 165ms RTT (Turnstile Ready)',
  },
  slow4g: {
    label: 'Slow 4G',
    shortLabel: 'Slow 4G',
    summary: '1.44 Mbps Down · 675 Kbps Up · 562ms RTT',
  },
  fast3g: {
    label: 'Fast 3G',
    shortLabel: 'Fast 3G',
    summary: '1.44 Mbps Down · 675 Kbps Up · 562ms RTT',
  },
  unlimited: {
    label: 'Direct / Unthrottled',
    shortLabel: 'Direct',
    summary: 'Full Cloud Egress Bandwidth · 0ms Emulated RTT',
  },
};

/**
 * Maps a Sigmator VM network profile to Chromium CDP Network.emulateNetworkConditions
 * using Puppeteer's official PredefinedNetworkConditions thresholds.
 */
export function getCdpNetworkConditions(profile: NetworkProfile): CdpNetworkConditionPayload {
  switch (profile) {
    case 'fast4g': {
      const p = PredefinedNetworkConditions['Fast 4G'];
      return {
        offline: false,
        latency: p.latency ?? 165,
        downloadThroughput: p.download ?? 1012500,
        uploadThroughput: p.upload ?? 168750,
        connectionType: 'cellular4g',
      };
    }
    case 'slow4g': {
      const p = PredefinedNetworkConditions['Slow 4G'];
      return {
        offline: false,
        latency: p.latency ?? 562.5,
        downloadThroughput: p.download ?? 180000,
        uploadThroughput: p.upload ?? 84375,
        connectionType: 'cellular4g',
      };
    }
    case 'fast3g': {
      const p = PredefinedNetworkConditions['Fast 3G'];
      return {
        offline: false,
        latency: p.latency ?? 562.5,
        downloadThroughput: p.download ?? 180000,
        uploadThroughput: p.upload ?? 84375,
        connectionType: 'cellular3g',
      };
    }
    case 'unlimited':
    default:
      return {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
        connectionType: 'wifi',
      };
  }
}

export interface StealthUserAgentConfig {
  userAgent: string;
  acceptLanguage: string;
  platform: string;
  userAgentMetadata: {
    brands: Array<{ brand: string; version: string }>;
    fullVersionList: Array<{ brand: string; version: string }>;
    platform: string;
    platformVersion: string;
    architecture: string;
    model: string;
    mobile: boolean;
    bitness: string;
    wow64: boolean;
  };
}

/**
 * Derives a consistent Chrome UA + Sec-CH-UA Client Hints payload directly from
 * the running Chromium binary version (stripping "HeadlessChrome") so TLS,
 * navigator.userAgentData, and HTTP headers agree cleanly on Turnstile/Captchas.
 */
export function buildStealthUserAgentConfig(
  rawBrowserVersion: string,
  devicePreset: DevicePreset
): StealthUserAgentConfig {
  const versionMatch = rawBrowserVersion.match(/(\d+\.\d+\.\d+\.\d+)/);
  const fullVersion = versionMatch ? versionMatch[1] : '135.0.0.0';
  const majorVersion = fullVersion.split('.')[0] || '135';
  const isMobile = devicePreset === 'mobile';

  const brands = [
    { brand: 'Not(A:Brand', version: '99' },
    { brand: 'Google Chrome', version: majorVersion },
    { brand: 'Chromium', version: majorVersion },
  ];

  const fullVersionList = [
    { brand: 'Not(A:Brand', version: '99.0.0.0' },
    { brand: 'Google Chrome', version: fullVersion },
    { brand: 'Chromium', version: fullVersion },
  ];

  if (isMobile) {
    return {
      userAgent: `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${fullVersion} Mobile Safari/537.36`,
      acceptLanguage: 'en-US,en;q=0.9',
      platform: 'Linux armv81',
      userAgentMetadata: {
        brands,
        fullVersionList,
        platform: 'Android',
        platformVersion: '14.0.0',
        architecture: '',
        model: 'Pixel 8',
        mobile: true,
        bitness: '64',
        wow64: false,
      },
    };
  }

  return {
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${fullVersion} Safari/537.36`,
    acceptLanguage: 'en-US,en;q=0.9',
    platform: 'Linux x86_64',
    userAgentMetadata: {
      brands,
      fullVersionList,
      platform: 'Linux',
      platformVersion: '6.8.0',
      architecture: 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false,
    },
  };
}

/**
 * Browser identity normalization injected across all frames (including Turnstile
 * & Captcha challenge iframes) via page.evaluateOnNewDocument.
 */
export function getBrowserIdentityHardeningScript(): string {
  return `
(() => {
  try {
    if (navigator.webdriver) {
      delete Object.getPrototypeOf(navigator).webdriver;
    }
  } catch {}

  try {
    if (!navigator.languages || navigator.languages.length < 2) {
      Object.defineProperty(navigator, 'languages', {
        get: () => ['en-US', 'en'],
        configurable: true,
      });
    }
  } catch {}

  try {
    if (typeof window.chrome === 'undefined') {
      window.chrome = {
        app: {
          isInstalled: false,
          InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
          RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
        },
        csi: function () {},
        loadTimes: function () {},
        runtime: {
          connect: function () {},
          sendMessage: function () {},
        },
      };
    }
  } catch {}

  try {
    window.addEventListener('contextmenu', (ev) => {
      window.__sigmatorLastCtx = {
        prevented: Boolean(ev.defaultPrevented),
        at: Date.now(),
      };
    }, false);
  } catch {}
})();
`;
}
