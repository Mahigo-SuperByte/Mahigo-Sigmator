import crypto from 'node:crypto';
import fs from 'node:fs';
import dns from 'node:dns/promises';
import path from 'node:path';
import puppeteer, { type Browser, type CDPSession, type Page } from 'puppeteer-core';
import type { WebSocket } from 'ws';
import {
  DEFAULT_VM_SETTINGS,
  WS_FRAME_AUDIO,
  WS_FRAME_VIDEO,
  type ContextMenuTargetInfo,
  type DevicePreset,
  type DownloadedFileEntry,
  type GpuInfo,
  type PageStateInfo,
  type VmSettings,
  type VmTelemetry,
} from '../src/types/emulator';
import { isBlockedIp, normalizeAndValidateUrl, validateVmSettings } from './urlGuard';
import { getWebAudeerInitScript } from './webaudeerDriver';
import { getPointerLockDriverScript } from './pointerLockDriver';
import { buildCdpKeyEvent, type ClientKeyInput } from './keyboardMap';
import {
  buildStealthUserAgentConfig,
  getBrowserIdentityHardeningScript,
  getCdpNetworkConditions,
} from './networkProfiles';
import {
  downloadRemoteUrlToStore,
  ensureDownloadsBaseDir,
  getStoredDownloadArtifact,
  registerCompletedDownload,
  saveImportedFile,
} from './downloadsStore';

const CHROMIUM_CANDIDATES = [
  process.env.CHROME_PATH,
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter((p): p is string => Boolean(p));

export function resolveChromiumExecutable(): string {
  for (const candidate of CHROMIUM_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('No Chromium executable found for Puppeteer VM.');
}

export class BrowserSession {
  private ws: WebSocket;
  private sessionId = crypto.randomBytes(8).toString('hex');
  private downloadDir = ensureDownloadsBaseDir(this.sessionId);
  private browser: Browser | null = null;
  private page: Page | null = null;
  private cdp: CDPSession | null = null;
  private browserCdp: CDPSession | null = null;
  private pendingDownloads = new Map<string, { url: string; suggestedFilename: string }>();
  private settings: VmSettings = { ...DEFAULT_VM_SETTINGS };
  private cachedBrowserVersion = '155.0.8059.12';
  private isClosing = false;
  private screencastActive = false;
  private vmPointerLocked = false;
  private lockedMouseButtons = 0;
  private pendingFileChooserBackendNodeId: number | null = null;

  private pageState: PageStateInfo = {
    url: '',
    title: 'Sigmator VM',
    favicon: null,
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
  };

  private telemetry: VmTelemetry = {
    fps: 0,
    bitrateKbps: 0,
    frameLatencyMs: 0,
    totalFrames: 0,
    audioPackets: 0,
    audioSampleRate: 48000,
    audioContexts: 0,
    mediaElements: 0,
    domNodes: 0,
    jsHeapMb: 0,
    httpStatus: null,
    remoteIp: null,
    gpu: null,
  };

  private framesInWindow = 0;
  private bytesInWindow = 0;
  private telemetryTimer: NodeJS.Timeout | null = null;

  constructor(ws: WebSocket) {
    this.ws = ws;
  }

  public async init(initialSettings?: Partial<VmSettings>): Promise<void> {
    if (initialSettings) {
      this.settings = validateVmSettings(initialSettings, this.settings);
    }
    await this.launchBrowser();
    this.startTelemetryLoop();
    this.sendJson({ type: 'ready', settings: this.settings, pageState: this.pageState, telemetry: this.telemetry });
  }

  private buildLaunchArgs(graphicsAcceleration: boolean, devicePreset: DevicePreset): string[] {
    const uaConfig = buildStealthUserAgentConfig(this.cachedBrowserVersion, devicePreset);
    const baseArgs = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-features=TranslateUI',
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-agent=${uaConfig.userAgent}`,
    ];

    if (graphicsAcceleration) {
      return [
        ...baseArgs,
        '--enable-webgl',
        '--use-gl=angle',
        '--use-angle=swiftshader-webgl',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--enable-gpu-rasterization',
        '--enable-accelerated-2d-canvas',
        '--enable-accelerated-video-decode',
      ];
    }

    return [
      ...baseArgs,
      '--disable-gpu',
      '--disable-gpu-compositing',
      '--disable-accelerated-2d-canvas',
    ];
  }

  private async launchBrowser(): Promise<void> {
    await this.teardownBrowser();
    const executablePath = resolveChromiumExecutable();

    this.browser = await puppeteer.launch({
      executablePath,
      headless: true,
      ignoreDefaultArgs: ['--enable-automation'],
      args: this.buildLaunchArgs(this.settings.graphicsAcceleration, this.settings.devicePreset),
      defaultViewport: {
        width: this.settings.width,
        height: this.settings.height,
        deviceScaleFactor: 1,
        isMobile: this.settings.devicePreset === 'mobile',
        hasTouch: this.settings.devicePreset === 'mobile',
      },
    });

    const v = await this.browser.version().catch(() => '');
    if (v) {
      this.cachedBrowserVersion = v;
    }

    this.page = await this.browser.newPage();
    await this.page.setExtraHTTPHeaders({
      'Accept-Language': 'en-US,en;q=0.9',
    });

    // Harden browser identity across all frames (Turnstile / Captcha compatibility) & inject drivers
    await this.page.evaluateOnNewDocument(getBrowserIdentityHardeningScript());
    await this.page.evaluateOnNewDocument(getPointerLockDriverScript());
    await this.page.evaluateOnNewDocument(
      getWebAudeerInitScript(this.settings.audioBufferSize)
    );

    this.page.on('response', (res) => {
      if (res.request().isNavigationRequest() && res.frame() === this.page?.mainFrame()) {
        this.telemetry.httpStatus = res.status();
        const remote = res.remoteAddress();
        if (remote?.ip) {
          this.telemetry.remoteIp = remote.ip;
        }
      }
    });

    this.page.on('framenavigated', async (frame) => {
      if (frame === this.page?.mainFrame()) {
        this.vmPointerLocked = false;
        this.pendingFileChooserBackendNodeId = null;
        this.sendJson({ type: 'fileChooserClosed' });
        await this.syncPageMetadata();
        await this.syncPointerLockDriver();
      }
    });

    this.page.on('load', async () => {
      this.pageState.isLoading = false;
      await this.syncPageMetadata();
      await this.syncPointerLockDriver();
    });

    // Attach Browser CDP for persistent Lambdafiles download capture
    this.browserCdp = await this.browser.target().createCDPSession();
    await this.browserCdp.send('Browser.setDownloadBehavior', {
      behavior: 'allowAndName',
      downloadPath: this.downloadDir,
      eventsEnabled: true,
    });

    this.browserCdp.on('Browser.downloadWillBegin', (ev) => {
      this.pendingDownloads.set(ev.guid, {
        url: ev.url || '',
        suggestedFilename: ev.suggestedFilename || 'download.bin',
      });
      this.sendJson({
        type: 'downloadProgress',
        progress: {
          guid: ev.guid,
          filename: ev.suggestedFilename || 'download.bin',
          receivedBytes: 0,
          totalBytes: 0,
          state: 'inProgress',
        },
      });
    });

    this.browserCdp.on('Browser.downloadProgress', (ev) => {
      const meta = this.pendingDownloads.get(ev.guid);
      const filename = meta?.suggestedFilename || 'download.bin';
      if (ev.state === 'inProgress') {
        this.sendJson({
          type: 'downloadProgress',
          progress: {
            guid: ev.guid,
            filename,
            receivedBytes: ev.receivedBytes || 0,
            totalBytes: ev.totalBytes || 0,
            state: 'inProgress',
          },
        });
        return;
      }

      if (ev.state === 'completed') {
        try {
          const downloadedPath = path.resolve(this.downloadDir, ev.guid);
          const entry = registerCompletedDownload({
            baseDir: this.downloadDir,
            filePath: downloadedPath,
            suggestedFilename: filename,
            sourceUrl: meta?.url || this.pageState.url,
          });
          this.sendJson({
            type: 'downloadProgress',
            progress: {
              guid: ev.guid,
              filename: entry.name,
              receivedBytes: entry.sizeBytes,
              totalBytes: entry.sizeBytes,
              state: 'completed',
            },
          });
          this.sendJson({ type: 'downloadCompleted', file: entry });
        } catch (err) {
          this.sendJson({
            type: 'downloadError',
            error: err instanceof Error ? err.message : 'Failed to capture VM download.',
          });
        } finally {
          this.pendingDownloads.delete(ev.guid);
        }
      } else if (ev.state === 'canceled') {
        this.pendingDownloads.delete(ev.guid);
        this.sendJson({
          type: 'downloadProgress',
          progress: {
            guid: ev.guid,
            filename,
            receivedBytes: ev.receivedBytes || 0,
            totalBytes: ev.totalBytes || 0,
            state: 'canceled',
          },
        });
      }
    });

    // Attach CDP session for Network Conditions (Fast 4G), Turbo FPS Screencast, File Chooser Interception, WebAudeer Bindings, & Direct Input
    this.cdp = await this.page.createCDPSession();
    await this.cdp.send('Page.enable');
    await this.cdp.send('DOM.enable');
    await this.cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => {});
    this.cdp.on('Page.fileChooserOpened', (ev) => {
      if (this.isClosing) return;
      this.pendingFileChooserBackendNodeId =
        typeof ev.backendNodeId === 'number' ? ev.backendNodeId : null;
      this.sendJson({
        type: 'fileChooserOpened',
        isMultiple: ev.mode === 'selectMultiple',
        targetTitle: this.pageState.title || this.pageState.url,
      });
    });
    await this.cdp.send('Network.enable');
    await this.applyUserAgentAndViewport();
    await this.applyNetworkProfile();
    await this.cdp.send('Network.setBlockedURLs', {
      urls: [
        'http://169.254.169.254/*',
        'http://metadata.google.internal/*',
        'http://127.0.0.1/*',
        'http://localhost/*',
        'file://*',
        'gopher://*',
      ],
    });
    await this.cdp.send('Performance.enable');
    await this.cdp.send('Runtime.addBinding', { name: '__webaudeerPcm' });
    await this.cdp.send('Runtime.addBinding', { name: '__webaudeerStats' });
    await this.cdp.send('Runtime.addBinding', { name: '__sigmatorPointerState' });

    this.cdp.on('Runtime.bindingCalled', (event) => {
      if (event.name === '__webaudeerPcm' && this.settings.webAudeerEnabled) {
        this.handleWebAudeerPcm(event.payload);
      } else if (event.name === '__webaudeerStats') {
        try {
          const stats = JSON.parse(event.payload);
          if (typeof stats.audioContexts === 'number') {
            this.telemetry.audioContexts = stats.audioContexts;
          }
          if (typeof stats.mediaElements === 'number') {
            this.telemetry.mediaElements = stats.mediaElements;
          }
          if (typeof stats.sampleRate === 'number') {
            this.telemetry.audioSampleRate = stats.sampleRate;
          }
        } catch {
          // Ignore malformed stats payload
        }
      } else if (event.name === '__sigmatorPointerState') {
        const locked = event.payload === 'locked';
        this.vmPointerLocked = locked;
        this.sendJson({ type: 'vmPointerLockState', locked });
      }
    });

    this.cdp.on('Page.screencastFrame', (frame) => {
      if (this.isClosing || !this.cdp) return;

      if (this.ws.readyState === 1) {
        const imgBuffer = Buffer.from(frame.data, 'base64');
        const packet = Buffer.allocUnsafe(9 + imgBuffer.length);
        packet.writeUInt8(WS_FRAME_VIDEO, 0);
        const tsMs = frame.metadata?.timestamp ? frame.metadata.timestamp * 1000 : Date.now();
        packet.writeDoubleLE(tsMs, 1);
        imgBuffer.copy(packet, 9);

        this.ws.send(packet, { binary: true });

        this.telemetry.totalFrames += 1;
        this.framesInWindow += 1;
        this.bytesInWindow += imgBuffer.length;
        if (frame.metadata?.timestamp) {
          const latency = Math.max(1, Math.round(Date.now() - frame.metadata.timestamp * 1000));
          if (latency < 5000) {
            this.telemetry.frameLatencyMs = latency;
          }
        }
      }

      void this.cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
    });

    this.telemetry.gpu = await this.probeGpuInfo();
    await this.startScreencast();
  }

  private handleWebAudeerPcm(payload: string): void {
    if (this.ws.readyState !== 1) return;
    const sep = payload.indexOf('|');
    if (sep <= 0) return;

    const sampleRate = Number(payload.slice(0, sep)) || 48000;
    const pcmBuffer = Buffer.from(payload.slice(sep + 1), 'base64');
    if (pcmBuffer.length === 0) return;

    const packet = Buffer.allocUnsafe(6 + pcmBuffer.length);
    packet.writeUInt8(WS_FRAME_AUDIO, 0);
    packet.writeUInt32LE(sampleRate, 1);
    packet.writeUInt8(2, 5); // Stereo 2 channels
    pcmBuffer.copy(packet, 6);

    this.ws.send(packet, { binary: true });
    this.telemetry.audioPackets += 1;
    this.telemetry.audioSampleRate = sampleRate;
    this.bytesInWindow += pcmBuffer.length;
  }

  private async probeGpuInfo(): Promise<GpuInfo> {
    if (!this.page) {
      return {
        webgl: false,
        version: 'Unavailable',
        renderer: 'Software',
        vendor: 'Unknown',
        accelerated: this.settings.graphicsAcceleration,
      };
    }

    try {
      const info = await this.page.evaluate(() => {
        const canvas = document.createElement('canvas');
        const gl =
          (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
          (canvas.getContext('webgl') as WebGLRenderingContext | null);
        if (!gl) {
          return {
            webgl: false,
            version: 'None',
            renderer: 'Disabled (2D Software)',
            vendor: 'Chromium',
          };
        }
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return {
          webgl: true,
          version: String(gl.getParameter(gl.VERSION)),
          renderer: dbg
            ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
            : String(gl.getParameter(gl.RENDERER)),
          vendor: dbg
            ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL))
            : String(gl.getParameter(gl.VENDOR)),
        };
      });

      return {
        ...info,
        accelerated: this.settings.graphicsAcceleration && info.webgl,
      };
    } catch {
      return {
        webgl: false,
        version: 'Unavailable',
        renderer: 'Software Fallback',
        vendor: 'Chromium',
        accelerated: false,
      };
    }
  }

  private async applyUserAgentAndViewport(): Promise<void> {
    if (!this.page || !this.browser) return;
    const rawVersion = await this.browser.version().catch(() => 'HeadlessChrome/135.0.0.0');
    const uaConfig = buildStealthUserAgentConfig(rawVersion, this.settings.devicePreset);

    if (this.cdp) {
      await this.cdp
        .send('Network.setUserAgentOverride', {
          userAgent: uaConfig.userAgent,
          acceptLanguage: uaConfig.acceptLanguage,
          platform: uaConfig.platform,
          userAgentMetadata: uaConfig.userAgentMetadata,
        })
        .catch(() => {});
    } else {
      await this.page.setUserAgent(uaConfig.userAgent);
    }

    await this.page.setViewport({
      width: this.settings.width,
      height: this.settings.height,
      deviceScaleFactor: 1,
      isMobile: this.settings.devicePreset === 'mobile',
      hasTouch: this.settings.devicePreset === 'mobile',
    });
  }

  private async applyNetworkProfile(): Promise<void> {
    if (!this.cdp || this.isClosing) return;
    try {
      const conditions = getCdpNetworkConditions(this.settings.networkProfile);
      await this.cdp.send('Network.emulateNetworkConditions', conditions);
    } catch {
      // Ignore if session closing
    }
  }

  private async startScreencast(): Promise<void> {
    if (!this.cdp || this.isClosing) return;
    if (this.screencastActive) {
      try {
        await this.cdp.send('Page.stopScreencast');
      } catch {
        // Ignore if not running
      }
    }

    const everyNthFrame =
      this.settings.turboFps === 60 ? 1 : this.settings.turboFps === 30 ? 2 : 4;

    await this.cdp.send('Page.startScreencast', {
      format: this.settings.codec,
      quality: this.settings.quality,
      maxWidth: this.settings.width,
      maxHeight: this.settings.height,
      everyNthFrame,
    });
    this.screencastActive = true;
  }

  public async navigate(rawUrl: string): Promise<void> {
    if (!this.page) return;
    const validation = normalizeAndValidateUrl(rawUrl);
    if (!validation.valid || !validation.url || !validation.hostname) {
      this.pageState.error = validation.error || 'Invalid URL.';
      this.pageState.isLoading = false;
      this.sendJson({ type: 'pageState', pageState: this.pageState });
      return;
    }

    // Async DNS resolution SSRF check before navigating
    try {
      const records = await dns.lookup(validation.hostname, { all: true });
      if (records.some((r) => isBlockedIp(r.address))) {
        this.pageState.error = `Blocked internal IP resolution for ${validation.hostname}.`;
        this.pageState.isLoading = false;
        this.sendJson({ type: 'pageState', pageState: this.pageState });
        return;
      }
      if (records.length > 0) {
        this.telemetry.remoteIp = records[0].address;
      }
    } catch {
      // Allow Chromium to surface exact DNS resolution error cleanly if lookup fails
    }

    this.pageState.error = null;
    this.pageState.isLoading = true;
    this.pageState.url = validation.url;
    this.sendJson({ type: 'pageState', pageState: this.pageState });

    try {
      const response = await this.page.goto(validation.url, {
        waitUntil: 'domcontentloaded',
        timeout: 25000,
      });
      this.pageState.isLoading = false;
      const status = response?.status();
      if (status === 429) {
        this.pageState.error = `${validation.hostname} returned HTTP 429 (Too Many Requests) — its CDN is rate-limiting requests from this cloud server's shared IP address.`;
      }
      await this.syncPageMetadata();
    } catch (err) {
      this.pageState.isLoading = false;
      this.pageState.error =
        err instanceof Error ? err.message : 'Failed to load website in Chromium VM.';
      this.sendJson({ type: 'pageState', pageState: this.pageState });
    }
  }

  public async goBack(): Promise<void> {
    if (!this.page) return;
    try {
      await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 });
      await this.syncPageMetadata();
    } catch {}
  }

  public async goForward(): Promise<void> {
    if (!this.page) return;
    try {
      await this.page.goForward({ waitUntil: 'domcontentloaded', timeout: 15000 });
      await this.syncPageMetadata();
    } catch {}
  }

  public async reload(): Promise<void> {
    if (!this.page) return;
    this.pageState.isLoading = true;
    this.sendJson({ type: 'pageState', pageState: this.pageState });
    try {
      await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    } catch {}
    this.pageState.isLoading = false;
    await this.syncPageMetadata();
  }

  private async syncPointerLockDriver(): Promise<void> {
    if (!this.page || this.isClosing) return;
    const enabled = this.settings.pointerLock;
    for (const frame of this.page.frames()) {
      await frame
        .evaluate((isEnabled) => {
          const bridge = (
            window as unknown as {
              __sigmatorPointerBridge?: { setEnabled: (v: boolean) => void };
            }
          ).__sigmatorPointerBridge;
          bridge?.setEnabled(isEnabled);
        }, enabled)
        .catch(() => {});
    }
  }

  public async setPointerLock(enabled: boolean): Promise<void> {
    const nextEnabled = Boolean(enabled);
    this.settings = validateVmSettings({ pointerLock: nextEnabled }, this.settings);
    if (!nextEnabled) {
      this.vmPointerLocked = false;
      this.lockedMouseButtons = 0;
    }
    await this.syncPointerLockDriver();
    if (nextEnabled && this.page && !this.isClosing) {
      const cx = Math.round(this.settings.width / 2);
      const cy = Math.round(this.settings.height / 2);
      await this.page
        .evaluate(
          (px, py) => {
            const bridge = (
              window as unknown as {
                __sigmatorPointerBridge?: {
                  ensureLocked: (x: number, y: number) => boolean;
                };
              }
            ).__sigmatorPointerBridge;
            bridge?.ensureLocked(px, py);
          },
          cx,
          cy
        )
        .catch(() => {});
    }
    this.sendJson({ type: 'settingsUpdated', settings: this.settings });
  }

  public async dispatchMouse(msg: {
    action: 'move' | 'down' | 'up' | 'click';
    x: number;
    y: number;
    deltaX?: number;
    deltaY?: number;
    locked?: boolean;
    button?: 'left' | 'right' | 'middle';
    clickCount?: number;
  }): Promise<void> {
    if (!this.cdp || this.isClosing) return;
    const x = Math.max(0, Math.min(this.settings.width, Math.round(msg.x)));
    const y = Math.max(0, Math.min(this.settings.height, Math.round(msg.y)));
    const button = msg.button === 'right' ? 'right' : msg.button === 'middle' ? 'middle' : 'left';
    const buttonBit = button === 'right' ? 2 : button === 'middle' ? 4 : 1;

    try {
      if (msg.action === 'move') {
        if (
          msg.locked &&
          typeof msg.deltaX === 'number' &&
          typeof msg.deltaY === 'number' &&
          this.page
        ) {
          const dx = Math.round(msg.deltaX);
          const dy = Math.round(msg.deltaY);
          const buttons = this.lockedMouseButtons;
          const frames = this.page.frames();
          const lockedFrame = frames.find((f) => f === this.page?.mainFrame()) || frames[0];
          if (lockedFrame) {
            await lockedFrame
              .evaluate(
                (deltaX, deltaY, px, py, btns, allowAutoLock) => {
                  const bridge = (
                    window as unknown as {
                      __sigmatorPointerBridge?: {
                        ensureLocked: (cx: number, cy: number) => boolean;
                        dispatchMove: (
                          mx: number,
                          my: number,
                          cx: number,
                          cy: number,
                          b: number
                        ) => void;
                      };
                    }
                  ).__sigmatorPointerBridge;
                  if (!bridge) return;
                  if (allowAutoLock) {
                    bridge.ensureLocked(px, py);
                  }
                  bridge.dispatchMove(deltaX, deltaY, px, py, btns);
                },
                dx,
                dy,
                x,
                y,
                buttons,
                this.settings.pointerLock || this.vmPointerLocked
              )
              .catch(() => {});
          }
          return;
        }

        await this.cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x,
          y,
        });
      } else if (msg.action === 'down') {
        this.lockedMouseButtons |= buttonBit;
        await this.cdp.send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button,
          buttons: buttonBit,
          clickCount: msg.clickCount || 1,
        });
      } else if (msg.action === 'up') {
        this.lockedMouseButtons &= ~buttonBit;
        await this.cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button,
          buttons: 0,
          clickCount: msg.clickCount || 1,
        });
      }
    } catch {}
  }

  public async inspectContextTarget(x: number, y: number): Promise<void> {
    if (!this.page || this.isClosing) return;
    const vmX = Math.max(0, Math.min(this.settings.width, Math.round(x)));
    const vmY = Math.max(0, Math.min(this.settings.height, Math.round(y)));
    try {
      await new Promise((r) => setTimeout(r, 45));
      const info = await this.page.evaluate((px, py) => {
        const lastCtx = (window as unknown as { __sigmatorLastCtx?: { prevented: boolean; at: number } })
          .__sigmatorLastCtx;
        if (lastCtx && Date.now() - lastCtx.at < 800 && lastCtx.prevented) {
          return {
            handledByPage: true,
            linkHref: null,
            imageSrc: null,
            mediaSrc: null,
            selectionText: '',
            isEditable: false,
          };
        }

        const el = document.elementFromPoint(px, py) as HTMLElement | null;
        const anchor = el?.closest('a[href]') as HTMLAnchorElement | null;
        const img = (el?.tagName === 'IMG' ? el : el?.closest('img')) as HTMLImageElement | null;
        const media = (el?.tagName === 'VIDEO' || el?.tagName === 'AUDIO'
          ? el
          : el?.closest('video, audio')) as HTMLMediaElement | null;
        const isEditable = Boolean(
          el &&
            (el.isContentEditable ||
              el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA')
        );
        const selectionText = (window.getSelection()?.toString() || '').trim().slice(0, 1000);
        return {
          handledByPage: false,
          linkHref: anchor?.href || null,
          imageSrc: img?.currentSrc || img?.src || null,
          mediaSrc: media?.currentSrc || media?.src || null,
          selectionText,
          isEditable,
        };
      }, vmX, vmY);

      const target: ContextMenuTargetInfo = {
        ...info,
        x: vmX,
        y: vmY,
        canGoBack: this.pageState.canGoBack,
        canGoForward: this.pageState.canGoForward,
      };
      this.sendJson({ type: 'contextMenuTarget', target });
    } catch {}
  }

  public async saveToLambdafiles(rawUrl: string, suggestedName?: string): Promise<void> {
    if (this.isClosing || !rawUrl) return;
    const check = normalizeAndValidateUrl(rawUrl);
    if (!check.valid || !check.url || !check.hostname) {
      this.sendJson({
        type: 'downloadError',
        error: check.error || 'Invalid download URL.',
      });
      return;
    }

    try {
      const entry = await downloadRemoteUrlToStore(
        check.url,
        suggestedName,
        this.sessionId,
        this.pageState.url
      );
      this.sendJson({ type: 'downloadCompleted', file: entry });
    } catch (err) {
      // Fallback for CDN-protected assets: fetch inside the live Chromium VM session
      const msg = err instanceof Error ? err.message : 'Unable to save item to Lambdafiles.';
      if (this.page && /HTTP (401|403|429)/.test(msg)) {
        try {
          const triggered = await this.page.evaluate(
            async (targetUrl, fallbackName) => {
              const resp = await fetch(targetUrl, { credentials: 'include' });
              if (!resp.ok) return false;
              const blob = await resp.blob();
              const objUrl = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = objUrl;
              const urlName = new URL(targetUrl).pathname.split('/').pop() || 'download.bin';
              a.download = fallbackName || urlName;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
              return true;
            },
            check.url,
            suggestedName || ''
          );
          if (triggered) {
            return;
          }
        } catch {
          // Fall through to report original error
        }
      }
      this.sendJson({
        type: 'downloadError',
        error: msg,
      });
    }
  }

  public async dispatchWheel(msg: { x: number; y: number; deltaX: number; deltaY: number }): Promise<void> {
    if (!this.cdp || this.isClosing) return;
    try {
      await this.cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: Math.max(0, Math.min(this.settings.width, Math.round(msg.x))),
        y: Math.max(0, Math.min(this.settings.height, Math.round(msg.y))),
        deltaX: Number(msg.deltaX) || 0,
        deltaY: Number(msg.deltaY) || 0,
      });
    } catch {}
  }

  public async dispatchKey(msg: ClientKeyInput): Promise<void> {
    if (!this.cdp || !this.page || this.isClosing) return;
    try {
      const cdpPayload = buildCdpKeyEvent(msg);
      await this.cdp.send('Input.dispatchKeyEvent', cdpPayload);
    } catch {}
  }

  public async insertText(text: string): Promise<void> {
    if (!this.cdp || this.isClosing || !text) return;
    try {
      await this.cdp.send('Input.insertText', { text });
    } catch {}
  }

  public async acceptFileChooser(payload: {
    source: 'system' | 'lambdafiles';
    fileId?: string;
    filename?: string;
    mimeType?: string;
    contentBase64?: string;
  }): Promise<void> {
    if (this.isClosing) return;
    try {
      let diskPath: string | null = null;
      let fileEntry: DownloadedFileEntry | null = null;

      if (payload.source === 'system') {
        if (!payload.contentBase64) {
          throw new Error('No file content received for System import.');
        }
        fileEntry = saveImportedFile({
          sessionSubdir: this.sessionId,
          filename: payload.filename || 'import.bin',
          mimeType: payload.mimeType,
          contentBase64: payload.contentBase64,
        });
        const artifact = getStoredDownloadArtifact(fileEntry.serverFileId);
        diskPath = artifact?.diskPath || null;
        this.sendJson({ type: 'downloadCompleted', file: fileEntry });
      } else if (payload.source === 'lambdafiles') {
        if (payload.fileId) {
          const artifact = getStoredDownloadArtifact(payload.fileId);
          if (artifact && fs.existsSync(artifact.diskPath)) {
            diskPath = artifact.diskPath;
          }
        }
        if (!diskPath && payload.contentBase64) {
          fileEntry = saveImportedFile({
            sessionSubdir: this.sessionId,
            filename: payload.filename || 'lambdafile.bin',
            mimeType: payload.mimeType,
            contentBase64: payload.contentBase64,
          });
          const artifact = getStoredDownloadArtifact(fileEntry.serverFileId);
          diskPath = artifact?.diskPath || null;
        }
      }

      if (!diskPath || !fs.existsSync(diskPath)) {
        throw new Error('Unable to resolve file on disk for import.');
      }

      if (this.pendingFileChooserBackendNodeId !== null && this.cdp) {
        const backendNodeId = this.pendingFileChooserBackendNodeId;
        this.pendingFileChooserBackendNodeId = null;
        await this.cdp.send('DOM.setFileInputFiles', {
          files: [diskPath],
          backendNodeId,
        });
        this.sendJson({ type: 'fileChooserClosed' });
      } else if (this.page) {
        const fileInputs = await this.page.$$('input[type="file"]');
        if (fileInputs.length > 0) {
          await fileInputs[0].uploadFile(diskPath);
        }
        this.sendJson({ type: 'fileChooserClosed' });
      }
    } catch (err) {
      this.sendJson({
        type: 'downloadError',
        error: err instanceof Error ? err.message : 'Failed to import file.',
      });
      await this.cancelFileChooser();
    }
  }

  public async cancelFileChooser(): Promise<void> {
    this.pendingFileChooserBackendNodeId = null;
    this.sendJson({ type: 'fileChooserClosed' });
  }

  public async copySelection(): Promise<void> {
    if (!this.page || this.isClosing) return;
    try {
      const text = await this.page.evaluate(() => {
        const sel = window.getSelection()?.toString() || '';
        if (sel) return sel.slice(0, 50000);
        const active = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
        if (
          active &&
          (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
          typeof active.selectionStart === 'number' &&
          typeof active.selectionEnd === 'number' &&
          active.selectionEnd > active.selectionStart
        ) {
          return active.value.slice(active.selectionStart, active.selectionEnd).slice(0, 50000);
        }
        return '';
      });
      if (text) {
        this.sendJson({ type: 'clipboardText', text });
      }
    } catch {}
  }

  public async importFileToLambdafiles(payload: {
    filename: string;
    mimeType?: string;
    contentBase64: string;
  }): Promise<void> {
    if (this.isClosing || !payload.contentBase64) return;
    try {
      const entry = saveImportedFile({
        sessionSubdir: this.sessionId,
        filename: payload.filename || 'import.bin',
        mimeType: payload.mimeType,
        contentBase64: payload.contentBase64,
      });
      this.sendJson({ type: 'downloadCompleted', file: entry });
    } catch (err) {
      this.sendJson({
        type: 'downloadError',
        error: err instanceof Error ? err.message : 'Failed to import file into Lambdafiles.',
      });
    }
  }

  public async updateSettings(rawSettings: Partial<VmSettings>): Promise<void> {
    const prevAccel = this.settings.graphicsAcceleration;
    const prevBuf = this.settings.audioBufferSize;
    const prevPreset = this.settings.devicePreset;
    const prevPointerLock = this.settings.pointerLock;
    const prevFps = this.settings.turboFps;
    const prevCodec = this.settings.codec;
    const prevQuality = this.settings.quality;
    const prevWidth = this.settings.width;
    const prevHeight = this.settings.height;
    const prevNet = this.settings.networkProfile;

    const next = validateVmSettings(rawSettings, this.settings);
    this.settings = next;

    const currentUrl = this.pageState.url;

    // Graphics acceleration, device preset (User-Agent flag), or buffer size requires clean Chromium VM relaunch
    if (
      next.graphicsAcceleration !== prevAccel ||
      next.audioBufferSize !== prevBuf ||
      next.devicePreset !== prevPreset
    ) {
      this.pageState.isLoading = Boolean(currentUrl);
      this.sendJson({ type: 'settingsUpdated', settings: this.settings });
      await this.launchBrowser();
      if (currentUrl) {
        await this.navigate(currentUrl);
      }
      await this.syncPointerLockDriver();
      this.sendJson({ type: 'ready', settings: this.settings, pageState: this.pageState, telemetry: this.telemetry });
      return;
    }

    if (next.pointerLock !== prevPointerLock) {
      await this.syncPointerLockDriver();
      if (!next.pointerLock) {
        this.vmPointerLocked = false;
        this.lockedMouseButtons = 0;
      }
    }

    if (next.width !== prevWidth || next.height !== prevHeight) {
      await this.applyUserAgentAndViewport();
    }
    if (next.networkProfile !== prevNet) {
      await this.applyNetworkProfile();
    }
    if (
      next.turboFps !== prevFps ||
      next.codec !== prevCodec ||
      next.quality !== prevQuality ||
      next.width !== prevWidth ||
      next.height !== prevHeight
    ) {
      await this.startScreencast();
    }
    this.sendJson({ type: 'settingsUpdated', settings: this.settings });
    this.sendJson({ type: 'telemetry', telemetry: this.telemetry });
  }

  public async goHome(): Promise<void> {
    if (!this.page) return;
    try {
      await this.page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 5000 });
    } catch {}
    this.pageState = {
      url: '',
      title: 'Sigmator VM',
      favicon: null,
      isLoading: false,
      canGoBack: true,
      canGoForward: false,
      error: null,
    };
    this.sendJson({ type: 'pageState', pageState: this.pageState });
  }

  public async resetVm(): Promise<void> {
    this.pageState = {
      url: '',
      title: 'Sigmator VM',
      favicon: null,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
    };
    this.telemetry.httpStatus = null;
    this.telemetry.remoteIp = null;
    this.telemetry.audioContexts = 0;
    this.telemetry.mediaElements = 0;
    await this.launchBrowser();
    this.sendJson({ type: 'ready', settings: this.settings, pageState: this.pageState, telemetry: this.telemetry });
  }

  private async syncPageMetadata(): Promise<void> {
    if (!this.page || this.isClosing) return;
    try {
      const url = this.page.url();
      const title = await this.page.title();
      const navState = await this.page.evaluate(() => {
        const iconEl = document.querySelector(
          'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
        ) as HTMLLinkElement | null;
        return {
          favicon: iconEl?.href || null,
          domNodes: document.getElementsByTagName('*').length,
        };
      });

      this.pageState = {
        ...this.pageState,
        url: url === 'about:blank' ? '' : url,
        title: title || (url === 'about:blank' ? 'Sigmator VM' : url),
        favicon: navState.favicon,
        canGoBack: true,
        canGoForward: true,
      };
      this.telemetry.domNodes = navState.domNodes;
      this.sendJson({ type: 'pageState', pageState: this.pageState });
    } catch {}
  }

  private startTelemetryLoop(): void {
    if (this.telemetryTimer) clearInterval(this.telemetryTimer);
    this.telemetryTimer = setInterval(async () => {
      if (this.isClosing) return;

      this.telemetry.fps = this.framesInWindow;
      this.telemetry.bitrateKbps = Math.round((this.bytesInWindow * 8) / 1000);
      this.framesInWindow = 0;
      this.bytesInWindow = 0;

      if (this.cdp && this.page) {
        try {
          const perf = await this.cdp.send('Performance.getMetrics');
          const heapMetric = perf.metrics.find((m) => m.name === 'JSHeapUsedSize');
          const nodesMetric = perf.metrics.find((m) => m.name === 'Nodes');
          if (heapMetric) {
            this.telemetry.jsHeapMb = Number((heapMetric.value / (1024 * 1024)).toFixed(1));
          }
          if (nodesMetric) {
            this.telemetry.domNodes = Math.round(nodesMetric.value);
          }
        } catch {}
      }

      this.sendJson({ type: 'telemetry', telemetry: this.telemetry });
    }, 1000);
  }

  private sendJson(payload: Record<string, unknown>): void {
    if (this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private async teardownBrowser(): Promise<void> {
    this.screencastActive = false;
    this.pendingDownloads.clear();
    try {
      if (this.browserCdp) {
        await this.browserCdp.detach().catch(() => {});
        this.browserCdp = null;
      }
      if (this.cdp) {
        await this.cdp.detach().catch(() => {});
        this.cdp = null;
      }
      if (this.browser) {
        await this.browser.close().catch(() => {});
        this.browser = null;
      }
    } catch {}
    this.page = null;
  }

  public async close(): Promise<void> {
    this.isClosing = true;
    if (this.telemetryTimer) {
      clearInterval(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    await this.teardownBrowser();
  }
}
