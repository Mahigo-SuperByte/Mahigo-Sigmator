import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type WheelEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Copy,
  Download,
  FolderOpen,
  MonitorPlay,
  RotateCw,
  Volume2,
} from 'lucide-react';
import type {
  ContextMenuTargetInfo,
  DownloadedFileEntry,
  PageStateInfo,
  VmSettings,
  VmTelemetry,
} from '../types/emulator';
import {
  computeViewportScale,
  getRateLimitFallback,
  QUICK_LAUNCH_SITES,
} from '../utils/telemetry';

interface EmulatorViewportProps {
  pageState: PageStateInfo;
  settings: VmSettings;
  telemetry: VmTelemetry;
  wsConnected: boolean;
  latestFrameRef: React.MutableRefObject<ImageBitmap | null>;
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
  onUnlockAudio: () => void;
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
  pageState,
  settings,
  telemetry,
  wsConnected,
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
  onUnlockAudio,
  onContextInspect,
  onDismissContextMenu,
  onSaveToLambdafiles,
  onOpenLambdafiles,
  onDismissRecentDownload,
}: EmulatorViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastMoveSentRef = useRef(0);
  const prevUrlRef = useRef(pageState.url);
  const [displaySize, setDisplaySize] = useState({ width: settings.width, height: settings.height });
  const [hasFocusedCanvas, setHasFocusedCanvas] = useState(false);

  // Focus canvas automatically when navigating to a new site unless user is typing in an input
  useEffect(() => {
    if (pageState.url && pageState.url !== prevUrlRef.current) {
      const activeTag = document.activeElement?.tagName;
      if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
        canvasRef.current?.focus();
      }
    }
    prevUrlRef.current = pageState.url;
  }, [pageState.url]);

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
  }, [frameVersion, latestFrameRef, settings.width, settings.height]);

  const toVmCoords = (e: MouseEvent | WheelEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(settings.width, relX * settings.width)),
      y: Math.max(0, Math.min(settings.height, relY * settings.height)),
    };
  };

  const handleMouseMove = (e: MouseEvent<HTMLCanvasElement>) => {
    const now = performance.now();
    if (now - lastMoveSentRef.current < 16) return; // Cap move events at ~60Hz
    lastMoveSentRef.current = now;
    const { x, y } = toVmCoords(e);
    onMouse({ action: 'move', x, y, button: 'left' });
  };

  const handleMouseDown = (e: MouseEvent<HTMLCanvasElement>) => {
    onUnlockAudio();
    if (e.button !== 2) {
      onDismissContextMenu();
    }
    canvasRef.current?.focus();
    const { x, y } = toVmCoords(e);
    onMouse({ action: 'down', x, y, button: getButtonName(e.button) });
  };

  const handleMouseUp = (e: MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = toVmCoords(e);
    onMouse({ action: 'up', x, y, button: getButtonName(e.button) });
  };

  const handleContextMenu = (e: MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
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
    const pasted = e.clipboardData?.getData('text');
    if (pasted) {
      e.preventDefault();
      onPasteText(pasted);
    }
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
              hasFocusedCanvas ? 'border-cyan-400/70' : 'border-slate-800'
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
              className="w-full h-full block cursor-default focus:outline-none"
            />

            {!wsConnected && (
              <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-2 text-slate-300">
                <MonitorPlay className="w-8 h-8 text-cyan-400" aria-hidden="true" />
                <p className="text-sm font-medium">Connecting to Sigmator Chromium VM...</p>
              </div>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between w-full text-xs text-slate-400 px-1">
            <span className="truncate max-w-md font-medium text-slate-300">
              {pageState.title || 'Sigmator Chromium VM'}
            </span>
            <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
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
                void navigator.clipboard?.writeText(contextMenuTarget.selectionText).catch(() => {});
                onDismissContextMenu();
              }}
              className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-slate-800 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Copy Selected Text</span>
            </button>
          )}
          {(contextMenuTarget.linkHref ||
            contextMenuTarget.imageSrc ||
            contextMenuTarget.mediaSrc ||
            contextMenuTarget.selectionText) && <div className="my-1 border-t border-slate-800" />}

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
