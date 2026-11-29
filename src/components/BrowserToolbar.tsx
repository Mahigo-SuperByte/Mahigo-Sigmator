import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ClipboardPaste,
  Copy,
  Crosshair,
  Globe,
  Home,
  Lock,
  RotateCw,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { PageStateInfo, VmSettings, VmTelemetry } from '../types/emulator';

interface BrowserToolbarProps {
  pageState: PageStateInfo;
  settings: VmSettings;
  telemetry: VmTelemetry;
  wsConnected: boolean;
  isMuted: boolean;
  volume: number;
  rmsLevel: number;
  isPointerLocked: boolean;
  onNavigate: (url: string) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onHome: () => void;
  onToggleMute: () => void;
  onChangeVolume: (vol: number) => void;
  onTogglePointerLock: () => void;
  onOpenImportModal: () => void;
  onPasteFromClipboard: () => void;
  onCopyUrl: () => void;
  onOpenSettings: () => void;
}

export function BrowserToolbar({
  pageState,
  settings,
  telemetry,
  wsConnected,
  isMuted,
  volume,
  rmsLevel,
  isPointerLocked,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onHome,
  onToggleMute,
  onChangeVolume,
  onTogglePointerLock,
  onOpenImportModal,
  onPasteFromClipboard,
  onCopyUrl,
  onOpenSettings,
}: BrowserToolbarProps) {
  const [address, setAddress] = useState(pageState.url || '');
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [pastedFeedback, setPastedFeedback] = useState(false);

  const handleCopyUrl = () => {
    if (!pageState.url) return;
    onCopyUrl();
    setCopiedFeedback(true);
    setTimeout(() => setCopiedFeedback(false), 1500);
  };

  const handlePaste = () => {
    onPasteFromClipboard();
    setPastedFeedback(true);
    setTimeout(() => setPastedFeedback(false), 1500);
  };

  useEffect(() => {
    setAddress(pageState.url || '');
  }, [pageState.url]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!address.trim()) return;
    onNavigate(address.trim());
  };

  const isHttps = pageState.url.startsWith('https://');
  const rmsPercent = Math.min(100, Math.round(rmsLevel * 180));

  return (
    <div className="shrink-0 border-b border-slate-800/90 bg-[#10151F] px-3 md:px-5 py-2.5 flex flex-wrap items-center gap-3">
      {/* History Navigation Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onBack}
          disabled={!wsConnected || !pageState.url}
          aria-label="Back"
          className="p-2 rounded-md text-slate-300 hover:text-slate-50 hover:bg-slate-800/80 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onForward}
          disabled={!wsConnected || !pageState.url}
          aria-label="Forward"
          className="p-2 rounded-md text-slate-300 hover:text-slate-50 hover:bg-slate-800/80 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onReload}
          disabled={!wsConnected || !pageState.url}
          aria-label="Reload page"
          className="p-2 rounded-md text-slate-300 hover:text-slate-50 hover:bg-slate-800/80 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <RotateCw
            className={`w-4 h-4 ${pageState.isLoading ? 'animate-spin text-cyan-400' : ''}`}
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          onClick={onHome}
          disabled={!wsConnected}
          aria-label="Launchpad home"
          className="p-2 rounded-md text-slate-300 hover:text-slate-50 hover:bg-slate-800/80 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <Home className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Address Omnibox */}
      <form onSubmit={handleSubmit} className="flex-1 min-w-[240px] flex items-center gap-2">
        <div className="relative flex-1 flex items-center bg-[#090C12] border border-slate-700/80 focus-within:border-cyan-400 rounded-md transition-colors">
          <span className="pl-3 pr-2 text-slate-400 shrink-0" aria-hidden="true">
            {isHttps ? (
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Globe className="w-3.5 h-3.5 text-slate-400" />
            )}
          </span>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Type any website domain (e.g. musiclab.chromeexperiments.com, threejs.org)"
            aria-label="Website domain or URL"
            className="w-full py-1.5 pr-3 bg-transparent text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={!wsConnected || !address.trim()}
          className="px-4 py-1.5 text-sm font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Emulate
        </button>
        {pageState.url && (
          <button
            type="button"
            onClick={handleCopyUrl}
            title={copiedFeedback ? 'URL Copied to Clipboard!' : 'Copy Website URL'}
            aria-label="Copy website URL to clipboard"
            className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <Copy className={`w-3.5 h-3.5 ${copiedFeedback ? 'text-cyan-400' : ''}`} aria-hidden="true" />
          </button>
        )}
      </form>

      {/* Live Stream & WebAudeer Quick Controls */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="hidden lg:flex items-center gap-2.5 text-xs font-mono tabular-nums text-slate-400">
          <span className={telemetry.fps > 0 ? 'text-cyan-300' : 'text-slate-400'}>
            {telemetry.fps} FPS
          </span>
          <span aria-hidden="true" className="text-slate-700">
            ·
          </span>
          <span>{settings.graphicsAcceleration ? 'GPU On' : 'GPU Off'}</span>
          <span aria-hidden="true" className="text-slate-700">
            ·
          </span>
          <span>
            {settings.networkProfile === 'fast4g'
              ? 'Fast 4G'
              : settings.networkProfile === 'slow4g'
                ? 'Slow 4G'
                : settings.networkProfile === 'fast3g'
                  ? 'Fast 3G'
                  : 'Direct'}
          </span>
          <span aria-hidden="true" className="text-slate-700">
            ·
          </span>
          <span>
            {settings.width}×{settings.height}
          </span>
        </div>

        {/* WebAudeer Speakers Quick Control */}
        <div className="flex items-center gap-2 border-l border-slate-800 pl-3">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Unmute WebAudeer speakers' : 'Mute WebAudeer speakers'}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              isMuted
                ? 'text-rose-400 hover:bg-slate-800'
                : 'text-cyan-400 hover:bg-slate-800'
            }`}
          >
            {isMuted ? (
              <VolumeX className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Volume2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={150}
            value={Math.round(volume * 100)}
            onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
            aria-label="WebAudeer speaker volume"
            className="w-20 accent-cyan-400 cursor-pointer"
          />

          {/* Real-time WebAudeer RMS level bar */}
          <div
            className="w-12 h-1.5 bg-slate-800 rounded-full overflow-hidden"
            title="Live WebAudeer output level"
          >
            <div
              className="h-full bg-cyan-400 transition-[width] duration-75"
              style={{ width: `${rmsPercent}%` }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenImportModal}
          disabled={!wsConnected}
          aria-label="Import File from System or Lambdafiles"
          title="Import file into website or Lambdafiles (Choose Lambdafiles or System)"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
        >
          <Upload className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
          <span>Import File</span>
        </button>

        <button
          type="button"
          onClick={handlePaste}
          disabled={!wsConnected}
          aria-label="Paste text from clipboard into website"
          title="Paste text from clipboard into active website input (Ctrl+V)"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
        >
          <ClipboardPaste className={`w-3.5 h-3.5 ${pastedFeedback ? 'text-emerald-400' : 'text-cyan-400'}`} aria-hidden="true" />
          <span>{pastedFeedback ? 'Pasted!' : 'Paste'}</span>
        </button>

        <button
          type="button"
          onClick={onTogglePointerLock}
          aria-pressed={settings.pointerLock || isPointerLocked}
          aria-label="Enable Lock Pointer in Puppeteer Emulator"
          title="Toggle relative mouse pointer lock for 3D WebGL & FPS games (Esc to unlock)"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            isPointerLocked
              ? 'bg-cyan-400 text-slate-950 border-cyan-300 font-semibold'
              : settings.pointerLock
                ? 'bg-cyan-400/15 text-cyan-300 border-cyan-400/60 hover:bg-cyan-400/25'
                : 'text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 border-slate-700/80'
          }`}
        >
          <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isPointerLocked ? 'Pointer Locked' : 'Lock Pointer'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open VM Settings"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Settings</span>
        </button>
      </div>
    </div>
  );
}
