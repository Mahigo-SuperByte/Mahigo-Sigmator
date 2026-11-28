import type { QuickLaunchSite } from '../types/emulator';

export const QUICK_LAUNCH_SITES: QuickLaunchSite[] = [
  {
    id: 'musiclab',
    name: 'Chrome Music Lab',
    domain: 'musiclab.chromeexperiments.com/Song-Maker/',
    category: 'WebAudio',
    description: 'Interactive WebAudio synthesizer & rhythm grid for testing WebAudeer speakers.',
  },
  {
    id: 'threejs',
    name: 'Three.js Examples',
    domain: 'threejs.org/examples/',
    category: 'WebGL 2.0',
    description: 'Hardware-accelerated 3D scenes demonstrating GPU acceleration and Turbo FPS.',
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    domain: 'en.wikipedia.org',
    category: 'Reference',
    description: 'Fast encyclopedia browsing with full scrolling, links, and keyboard search.',
  },
  {
    id: 'hackernews',
    name: 'Hacker News',
    domain: 'news.ycombinator.com',
    category: 'Community',
    description: 'Live technology news feed rendered cleanly inside the remote Chromium VM.',
  },
  {
    id: 'webglsamples',
    name: 'WebGL Aquarium',
    domain: 'webglsamples.org/aquarium/aquarium.html',
    category: 'GPU Stress',
    description: 'Classic real-time 3D WebGL benchmark with continuous 60 FPS animation.',
  },
  {
    id: 'piano',
    name: 'Recursive Piano',
    domain: 'recursivearts.com/virtual-piano/',
    category: 'Audio Synth',
    description: 'Playable browser piano keyboard outputting polyphonic audio via WebAudeer.',
  },
];

export function formatBitrate(kbps: number): string {
  if (!Number.isFinite(kbps) || kbps <= 0) return '0 kbps';
  if (kbps >= 1000) {
    return `${(kbps / 1000).toFixed(2)} Mbps`;
  }
  return `${Math.round(kbps)} kbps`;
}

export function formatDb(rms: number): string {
  if (!Number.isFinite(rms) || rms <= 0.0001) return '-80.0 dB';
  const db = 20 * Math.log10(Math.min(1, rms));
  return `${db.toFixed(1)} dB`;
}

export function extractDomainLabel(rawUrl: string): string {
  if (!rawUrl) return 'about:blank';
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export function computeViewportScale(
  containerWidth: number,
  containerHeight: number,
  vmWidth: number,
  vmHeight: number
): { width: number; height: number } {
  if (containerWidth <= 0 || containerHeight <= 0 || vmWidth <= 0 || vmHeight <= 0) {
    return { width: vmWidth, height: vmHeight };
  }
  const scale = Math.min(containerWidth / vmWidth, containerHeight / vmHeight);
  return {
    width: Math.floor(vmWidth * scale),
    height: Math.floor(vmHeight * scale),
  };
}

export function getRateLimitFallback(
  rawUrl: string
): { label: string; url: string } | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'scratch.mit.edu' || host.endsWith('.scratch.mit.edu')) {
      const projMatch = parsed.pathname.match(/^\/projects\/(\d+)/);
      if (projMatch) {
        return {
          label: 'Open Project in TurboWarp',
          url: `https://turbowarp.org/${projMatch[1]}`,
        };
      }
      return {
        label: 'Open in TurboWarp (Scratch 3.0)',
        url: 'https://turbowarp.org/editor',
      };
    }
    return null;
  } catch {
    return null;
  }
}
