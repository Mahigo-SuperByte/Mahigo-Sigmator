import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type MutableRefObject,
  type WheelEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  ClipboardPaste,
  Copy,
  Crosshair,
  Download,
  FolderOpen,
  MonitorPlay,
  RotateCw,
  ServerOff,
  Volume2,
} from 'lucide-react';
import type {
  ContextMenuTargetInfo,
  DownloadedFileEntry,
  PageStateInfo,
  VmSettings,
  VmTelemetry,
  WsConnectionState,
} from '../types/emulator';
import { advanceVirtualCursor, scalePointerDelta } from '../utils/pointerLock';
import {
  computeViewportScale,
  getRateLimitFallback,
  QUICK_LAUNCH_SITES,
} from '../utils/telemetry';
import { normalizeBackendUrl } from '../utils/wsEndpoint';

interface EmulatorViewportProps {
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  pageState: PageStateInfo;
  settings: VmSettings;
  telemetry: VmTelemetry;
  wsConnected: boolean;
  connectionState: WsConnectionState;
  wsUrl: string;
  configuredBackendUrl: string | null;
  isPointerLocked: boolean;
  latestFrameRef: MutableRefObject<ImageBitmap | null>;
  frameVersion: number;
  contextMenuTarget: ContextMenuTargetInfo | null;
  contextMenuScreenPos: { x: number; y: number } | null;
  recentDownload: DownloadedFileEntry | null;
  onNavigate: (url: string) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onMouse: (msg: {
    action: 'move' | 'down' | 'up';
    x: number;
    y: number;
    deltaX?: number;
    deltaY?: number;
    locked?: boolean;
    button: 'left' | 'right' | 'middle';
  }) => void;
  onWheel: (msg: { x: number; y: number; deltaX: number; deltaY: number }) => void;
  onKey: (msg: {
    action: 'down' | 'up';
    key: string;
    code: string;
    keyCode: number;
    location: number;
    repeat: boolean;
    modifiers: number;
  }) => void;
  onPasteText: (text: string) => void;
  onCopyVmSelection?: () => void;
  onPasteFromClipboard?: () => void;
  onRecordCopiedText?: (text: string) => void;
  onUnlockAudio: () => void;
  onPointerLockChange: (locked: boolean) => void;
  onUpdateBackendUrl: (url: string | null) => void;
  onReconnectWs: () => void;
  onOpenSettings: () => void;
  onContextInspect: (vmX: number, vmY: number, clientX: number, clientY: number) => void;
  onDismissContextMenu: () => void;
  onSaveToLambdafiles: (url: string, filename?: string) => void;
  onOpenLambdafiles: () => void;
  onDismissRecentDownload: () => void;
}

function getButtonName(btn: number): 'left' | 'right' | 'middle' {
  if (btn === 2) return 'right';
  if (btn === 1) return 'middle';
  return 'left';
}

function getKeyModifiers(e: KeyboardEvent): number {
  let mod = 0;
  if (e.altKey) mod |= 1;
  if (e.ctrlKey) mod |= 2;
  if (e.metaKey) mod |= 4;
  if (e.shiftKey) mod |= 8;
  return mod;
}

export function EmulatorViewport({
  canvasRef,
  pageState,
  settings,
  telemetry,
  wsConnected,
  connectionState,
  wsUrl,
  configuredBackendUrl,
  isPointerLocked,
  latestFrameRef,
  frameVersion,
  contextMenuTarget,
  contextMenuScreenPos,
  recentDownload,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onMouse,
  onWheel,
  onKey,
  onPasteText,
  onCopyVmSelection,
  onPasteFromClipboard,
  onRecordCopiedText,
  onUnlockAudio,
  onPointerLockChange,
  onUpdateBackendUrl,
  onReconnectWs,
  onOpenSettings,
  onContextInspect,
  onDismissContextMenu,
  onSaveToLambdafiles,
  onOpenLambdafiles,
  onDismissRecentDownload,
}: EmulatorViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const lastMoveSentRef = useRef(0);
  const prevUrlRef = useRef(pageState.url);
  const virtualCursorRef = useRef({ x: settings.width / 2, y: settings.height / 2 });
  const deltaRemRef = useRef({ x: 0, y: 0 });
  const pendingDeltaRef = useRef({ x: 0, y: 0 });
  const nativePasteHandledRef = useRef(false);

  const [displaySize, setDisplaySize] = useState({ width: settings.width, height: settings.height });
  const [hasFocusedCanvas, setHasFocusedCanvas] = useState(false);
  const [backendDraft, setBackendDraft] = useState(configuredBackendUrl || '');
  const [backendErr, setBackendErr] = useState<string | null>(null);

  useEffect(() => {
    setBackendDraft(configuredBackendUrl || '');
  }, [configuredBackendUrl]);

  // Listen to browser Pointer Lock API transitions
  useEffect(() => {
    const syncLockState = () => {
      const locked = Boolean(canvasRef.current && document.pointerLockElement === canvasRef.current);
      onPointerLockChange(locked);
      deltaRemRef.current = { x: 0, y: 0 };
      pendingDeltaRef.current = { x: 0, y: 0 };
    };
    const handleLockError = () => {
      onPointerLockChange(false);
    };

    document.addEventListener('pointerlockchange', syncLockState);
    document.addEventListener('pointerlockerror', handleLockError);
    return () => {
      document.removeEventListener('pointerlockchange', syncLockState);
      document.removeEventListener('pointerlockerror', handleLockError);
    };
  }, [canvasRef, onPointerLockChange]);

  // Exit browser pointer lock automatically if settings.pointerLock is disabled
  useEffect(() => {
    if (!settings.pointerLock && canvasRef.current && document.pointerLockElement === canvasRef.current) {
      try {
        document.exitPointerLock?.();
      } catch {}
    }
  }, [canvasRef, settings.pointerLock]);

  // Focus canvas automatically when navigating to a new site unless user is typing in an input
  useEffect(() => {
    if (pageState.url && pageState.url !== prevUrlRef.current) {
      const activeTag = document.activeElement?.tagName;
      if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
        canvasRef.current?.focus();
      }
    }
    prevUrlRef.current = pageState.url;
  }, [canvasRef, pageState.url]);

  const showLaunchpad = !pageState.url && !pageState.isLoading;

  // Maintain crisp aspect ratio fitting inside available canvas stage space
  useEffect(() => {
    const el = canvasStageRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const scaled = computeViewportScale(
        Math.max(320, rect.width - 16),
        Math.max(200, rect.height - 36),
        settings.width,
        settings.height
      );
      setDisplaySize(scaled);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [settings.width, settings.height, showLaunchpad, pageState.error]);

  // Draw incoming CDP ImageBitmap onto canvas via requestAnimationFrame
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !latestFrameRef.current) return;

    const rafId = requestAnimationFrame(() => {
      const bmp = latestFrameRef.current;
      if (!bmp) return;
      latestFrameRef.current = null;
      try {
        if (canvas.width !== settings.width || canvas.height !== settings.height) {
          canvas.width = settings.width;
          canvas.height = settings.height;
        }
        const ctx = canvas.getContext('2d', { alpha: false });
        if (ctx) {
          ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        }
      } finally {
        bmp.close();
      }
    });

    return () => cancelAnimationFrame(rafId);
  }, [canvasRef, frameVersion, latestFrameRef, settings.width, settings.height]);

  const requestCanvasPointerLock = () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.requestPointerLock !== 'function') return;
    try {
      const maybePromise = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
      }
    } catch {}
  };

  const toVmCoords = (e: MouseEvent | WheelEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    if (document.pointerLockElement === canvas) {
      return virtualCursorRef.current;
    }
    const rect = canvas.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(settings.width, relX * settings.width)),
      y: Math.max(0, Math.min(settings.height, relY * settings.height)),
    };
  };

  const handleMouseMove = (e: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const locked = Boolean(canvas && document.pointerLockElement === canvas);

    if (locked && canvas) {
      const rect = canvas.getBoundingClientRect();
      const scaled = scalePointerDelta(
        e.movementX,
        e.movementY,
        deltaRemRef.current.x,
        deltaRemRef.current.y,
        rect.width,
        rect.height,
        settings.width,
        settings.height
      );
      deltaRemRef.current = { x: scaled.remX, y: scaled.remY };
      pendingDeltaRef.current = {
        x: pendingDeltaRef.current.x + scaled.deltaX,
        y: pendingDeltaRef.current.y + scaled.deltaY,
      };

      const now = performance.now();
      if (now - lastMoveSentRef.current < 16) return;
      lastMoveSentRef.current = now;

      const dx = pendingDeltaRef.current.x;
      const dy = pendingDeltaRef.current.y;
      pendingDeltaRef.current = { x: 0, y: 0 };
      if (dx === 0 && dy === 0) return;

      virtualCursorRef.current = advanceVirtualCursor(
        virtualCursorRef.current,
        dx,
        dy,
        settings.width,
        settings.height
      );

      onMouse({
        action: 'move',
        x: virtualCursorRef.current.x,
        y: virtualCursorRef.current.y,
        deltaX: dx,
        deltaY: dy,
        locked: true,
        button: 'left',
      });
      return;
    }

    const now = performance.now();
    if (now - lastMoveSentRef.current < 16) return; // Cap move events at ~60Hz
    lastMoveSentRef.current = now;
    const coords = toVmCoords(e);
    virtualCursorRef.current = coords;
    onMouse({ action: 'move', x: coords.x, y: coords.y, button: 'left' });
  };

  const handleMouseDown = (e: MouseEvent<HTMLCanvasElement>) => {
    onUnlockAudio();
    if (e.button !== 2) {
      onDismissContextMenu();
    }
    canvasRef.current?.focus();
    const coords = toVmCoords(e);
    if (settings.pointerLock && e.button === 0 && document.pointerLockElement !== canvasRef.current) {
      virtualCursorRef.current = coords;
      requestCanvasPointerLock();
    }
    onMouse({ action: 'down', x: coords.x, y: coords.y, button: getButtonName(e.button) });
  };

  const handleMouseUp = (e: MouseEvent<HTMLCanvasElement>) => {
    const coords = toVmCoords(e);
    onMouse({ action: 'up', x: coords.x, y: coords.y, button: getButtonName(e.button) });
  };

  const handleContextMenu = (e: MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (document.pointerLockElement === canvasRef.current) {
      return;
    }
    const { x, y } = toVmCoords(e);
    onContextInspect(x, y, e.clientX, e.clientY);
  };

  const handleWheel = (e: WheelEvent<HTMLCanvasElement>) => {
    const { x, y } = toVmCoords(e);
    onWheel({ x, y, deltaX: e.deltaX, deltaY: e.deltaY });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === 'Escape') {
      onDismissContextMenu();
      if (canvasRef.current && document.pointerLockElement === canvasRef.current) {
        try {
          document.exitPointerLock?.();
        } catch {}
      }
    }

    const isMod = (e.ctrlKey || e.metaKey) && !e.altKey;
    const lowerKey = e.key.toLowerCase();
    const isPasteShortcut = isMod && lowerKey === 'v';
    const isCopyOrCutShortcut = isMod && (lowerKey === 'c' || lowerKey === 'x');

    if (isCopyOrCutShortcut) {
      onCopyVmSelection?.();
    }

    if (isPasteShortcut) {
      nativePasteHandledRef.current = false;
      e.stopPropagation();
      onUnlockAudio();
      setTimeout(() => {
        if (!nativePasteHandledRef.current) {
          onPasteFromClipboard?.();
        }
      }, 30);
      return;
    }

    if (e.key !== 'F12') {
      e.preventDefault();
      e.stopPropagation();
    }
    onUnlockAudio();
    onKey({
      action: 'down',
      key: e.key,
      code: e.code,
      keyCode: e.keyCode || e.which || 0,
      location: e.location || 0,
      repeat: e.repeat,
      modifiers: getKeyModifiers(e),
    });
  };

  const handleKeyUp = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const isPasteShortcut = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v';
    if (isPasteShortcut) {
      e.stopPropagation();
      return;
    }
    if (e.key !== 'F12') {
      e.preventDefault();
      e.stopPropagation();
    }
    onKey({
      action: 'up',
      key: e.key,
      code: e.code,
      keyCode: e.keyCode || e.which || 0,
      location: e.location || 0,
      repeat: false,
      modifiers: getKeyModifiers(e),
    });
  };

  const handlePaste = (e: ClipboardEvent<HTMLCanvasElement>) => {
    nativePasteHandledRef.current = true;
    const pasted = e.clipboardData?.getData('text');
    if (pasted) {
      e.preventDefault();
      onPasteText(pasted);
    } else {
      onPasteFromClipboard?.();
    }
  };

  const handleBackendFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = backendDraft.trim();
    if (!trimmed) {
      setBackendErr(null);
      onUpdateBackendUrl(null);
      return;
    }
    const normalized = normalizeBackendUrl(trimmed);
    if (!normalized) {
      setBackendErr('Enter a valid http(s):// or ws(s):// Sigmator VM server URL.');
      return;
    }
    setBackendErr(null);
    onUpdateBackendUrl(normalized);
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-h-0 flex flex-col items-center bg-[#090C12] overflow-hidden p-3"
    >
      {/* Top thin loading progress indicator */}
      {pageState.isLoading && (
        <div
          role="progressbar"
          aria-label="Loading website in Chromium VM"
          className="absolute top-0 inset-x-0 h-0.5 bg-slate-800 z-20 overflow-hidden"
        >
          <div className="h-full w-1/3 bg-cyan-400 animate-[pulse_1s_ease-in-out_infinite]" />
        </div>
      )}

      {/* Error / Rate-Limit Banner */}
      {pageState.error && (() => {
        const fallback = getRateLimitFallback(pageState.url);
        return (
          <div
            role="alert"
            className="shrink-0 mb-2 max-w-5xl w-full flex flex-wrap items-center justify-between gap-3 px-4 py-2 bg-rose-950/70 border border-rose-500/40 rounded-lg text-sm text-rose-200 z-20"
          >
            <div className="flex items-center gap-2.5 flex-1 min-w-[240px]">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
              <span>{pageState.error}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {pageState.url && (
                <button
                  type="button"
                  onClick={() => onNavigate(pageState.url)}
                  className="px-3 py-1 text-xs font-medium text-rose-100 bg-rose-900/60 hover:bg-rose-800/70 border border-rose-500/40 rounded transition-colors cursor-pointer"
                >
                  Retry
                </button>
              )}
              {fallback && (
                <button
                  type="button"
                  onClick={() => onNavigate(fallback.url)}
                  className="px-3 py-1 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded transition-colors cursor-pointer"
                >
                  {fallback.label}
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {showLaunchpad ? (
        <div className="w-full max-w-5xl mx-auto px-4 py-6 overflow-y-auto">
          {connectionState === 'offline' && (
            <section
              role="region"
              aria-label="VM Backend Connection Required"
              className="mb-6 bg-[#10151F] border border-amber-500/40 rounded-lg p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <ServerOff className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-100">
                      Puppeteer Chromium VM Server Offline
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                      Static CDN hosts (such as EdgeOne Pages) serve only the frontend UI and cannot host Chromium or WebSocket <span className="font-mono text-slate-300">{wsUrl}</span>. Start Sigmator&apos;s Node backend (<code className="font-mono text-slate-300">npm start</code>) locally or on a container host and connect below.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onReconnectWs}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-md transition-colors cursor-pointer"
                  >
                    Retry Connection
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors cursor-pointer"
                  >
                    Settings
                  </button>
                </div>
              </div>

              <form onSubmit={handleBackendFormSubmit} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={backendDraft}
                  onChange={(e) => setBackendDraft(e.target.value)}
                  placeholder="Enter Sigmator VM server URL (e.g. https://your-vm-server.example.com)"
                  aria-label="Remote VM server URL"
                  className="flex-1 min-w-[220px] px-3 py-1.5 bg-[#090C12] border border-slate-700 rounded-md text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
                >
                  Connect VM
                </button>
                {configuredBackendUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setBackendDraft('');
                      setBackendErr(null);
                      onUpdateBackendUrl(null);
                    }}
                    className="px-3 py-1.5 text-xs text-slate-300 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
                  >
                    Reset URL
                  </button>
                )}
              </form>
              {backendErr && <p className="text-xs text-rose-400">{backendErr}</p>}
            </section>
          )}

          <div className="max-w-2xl mb-8">
            <p className="text-xs font-mono text-cyan-400 mb-2">
              Puppeteer Chromium VM · Fast 4G Network · WebAudeer Audio · Graphics Acceleration Enabled
            </p>
            <h1
              className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-50 mb-3"
              style={{ textWrap: 'balance' }}
            >
              Type any website domain and emulate it live at Turbo FPS
            </h1>
            <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
              Every page renders inside a dedicated Chromium virtual machine with WebGL 2.0 graphics
              acceleration and live stereo audio routed through WebAudeer speakers.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {QUICK_LAUNCH_SITES.map((site) => (
              <button
                key={site.id}
                type="button"
                disabled={!wsConnected}
                onClick={() => {
                  onUnlockAudio();
                  onNavigate(site.domain);
                }}
                className="group text-left p-4 bg-[#10151F] hover:bg-[#151C29] border border-slate-800/90 hover:border-cyan-400/50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-medium text-cyan-400">{site.category}</span>
                  <ArrowUpRight
                    className="w-4 h-4 text-slate-500 group-hover:text-cyan-400 transition-colors"
                    aria-hidden="true"
                  />
                </div>
                <h2 className="font-display text-base font-semibold text-slate-100 mb-1">
                  {site.name}
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed mb-2.5">{site.description}</p>
                <span className="block text-xs font-mono text-slate-500 truncate">
                  {site.domain}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div
          ref={canvasStageRef}
          className="w-full flex-1 min-h-0 flex flex-col items-center justify-center"
        >
          <div
            className={`relative rounded-lg overflow-hidden border transition-colors bg-black ${
              isPointerLocked
                ? 'border-cyan-400'
                : hasFocusedCanvas
                  ? 'border-cyan-400/70'
                  : 'border-slate-800'
            }`}
            style={{ width: displaySize.width, height: displaySize.height }}
          >
            <canvas
              ref={canvasRef}
              data-testid="emulator-canvas"
              tabIndex={0}
              width={settings.width}
              height={settings.height}
              aria-label={`Emulated Chromium screen for ${pageState.title || 'website'}`}
              onMouseMove={handleMouseMove}
              onMouseDown={handleMouseDown}
              onMouseUp={handleMouseUp}
              onWheel={handleWheel}
              onKeyDown={handleKeyDown}
              onKeyUp={handleKeyUp}
              onPaste={handlePaste}
              onFocus={() => setHasFocusedCanvas(true)}
              onBlur={() => setHasFocusedCanvas(false)}
              onContextMenu={handleContextMenu}
              className={`w-full h-full block focus:outline-none ${
                settings.pointerLock ? 'cursor-crosshair' : 'cursor-default'
              }`}
            />

            {!wsConnected && (
              <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-300">
                {connectionState === 'offline' ? (
                  <>
                    <ServerOff className="w-8 h-8 text-amber-400" aria-hidden="true" />
                    <p className="text-sm font-semibold text-slate-100">
                      Sigmator Chromium VM Disconnected
                    </p>
                    <p className="text-xs text-slate-400 max-w-md">
                      Could not reach <span className="font-mono text-slate-300">{wsUrl}</span>. Configure a running VM backend in Settings or retry.
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      <button
                        type="button"
                        onClick={onReconnectWs}
                        className="px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md cursor-pointer"
                      >
                        Retry Connection
                      </button>
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="px-3.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md cursor-pointer"
                      >
                        Configure Server
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <MonitorPlay className="w-8 h-8 text-cyan-400" aria-hidden="true" />
                    <p className="text-sm font-medium">Connecting to Sigmator Chromium VM...</p>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between w-full text-xs text-slate-400 px-1 gap-3">
            <span className="truncate max-w-md font-medium text-slate-300">
              {pageState.title || 'Sigmator Chromium VM'}
            </span>
            <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
              {settings.pointerLock && (
                <span
                  className={`inline-flex items-center gap-1 ${
                    isPointerLocked ? 'text-cyan-300' : 'text-amber-300'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                  {isPointerLocked ? 'Pointer Locked · Esc to release' : 'Pointer Lock Ready · Click screen'}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <Volume2 className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                WebAudeer {telemetry.audioSampleRate / 1000} kHz
              </span>
              <span>{telemetry.frameLatencyMs} ms</span>
            </div>
          </div>
        </div>
      )}

      {/* Emulated Right-Click Context Menu (when page does not render its own JS context menu) */}
      {contextMenuTarget && !contextMenuTarget.handledByPage && contextMenuScreenPos && (
        <div
          role="menu"
          aria-label="Chromium VM context menu"
          style={{
            left: Math.min(contextMenuScreenPos.x, Math.max(16, window.innerWidth - 250)),
            top: Math.min(contextMenuScreenPos.y, Math.max(16, window.innerHeight - 260)),
          }}
          className="fixed z-40 w-60 bg-[#10151F] border border-slate-700 rounded-md shadow-2xl py-1.5 text-xs text-slate-200"
        >
          {contextMenuTarget.linkHref && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSaveToLambdafiles(contextMenuTarget.linkHref!);
                onDismissContextMenu();
              }}
              className="w-full px-3 py-2 flex items-center gap-2 text-left text-cyan-300 hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Save Link to Lambdafiles</span>
            </button>
          )}
          {contextMenuTarget.imageSrc && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSaveToLambdafiles(contextMenuTarget.imageSrc!);
                onDismissContextMenu();
              }}
              className="w-full px-3 py-2 flex items-center gap-2 text-left text-cyan-300 hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Save Image to Lambdafiles</span>
            </button>
          )}
          {contextMenuTarget.mediaSrc && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSaveToLambdafiles(contextMenuTarget.mediaSrc!);
                onDismissContextMenu();
              }}
              className="w-full px-3 py-2 flex items-center gap-2 text-left text-cyan-300 hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Save Media to Lambdafiles</span>
            </button>
          )}
          {contextMenuTarget.selectionText && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRecordCopiedText?.(contextMenuTarget.selectionText);
                void navigator.clipboard?.writeText(contextMenuTarget.selectionText).catch(() => {});
                onDismissContextMenu();
              }}
              className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-slate-800 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Copy Selected Text</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onPasteFromClipboard?.();
              onDismissContextMenu();
            }}
            className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-slate-800 cursor-pointer"
          >
            <ClipboardPaste className="w-3.5 h-3.5 shrink-0 text-cyan-400" aria-hidden="true" />
            <span>Paste</span>
          </button>
          <div className="my-1 border-t border-slate-800" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onBack();
              onDismissContextMenu();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-slate-800 cursor-pointer"
          >
            Back
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onForward();
              onDismissContextMenu();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-slate-800 cursor-pointer"
          >
            Forward
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onReload();
              onDismissContextMenu();
            }}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left hover:bg-slate-800 cursor-pointer"
          >
            <RotateCw className="w-3 h-3" aria-hidden="true" />
            <span>Reload Page</span>
          </button>
        </div>
      )}

      {/* Completed VM Download Notification */}
      {recentDownload && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 max-w-sm bg-[#10151F] border border-cyan-400/50 rounded-lg px-4 py-3 shadow-2xl flex items-center gap-3 text-xs"
        >
          <FolderOpen className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-slate-100 truncate">{recentDownload.name}</p>
            <p className="text-slate-400">Saved to Lambdafiles ({recentDownload.folder})</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onDismissRecentDownload();
              onOpenLambdafiles();
            }}
            className="px-2.5 py-1 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded cursor-pointer shrink-0"
          >
            Open
          </button>
        </div>
      )}
    </div>
  );
}
