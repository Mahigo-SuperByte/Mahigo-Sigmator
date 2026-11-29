import { useEffect, useState, type FormEvent } from 'react';
import { Check, Cpu, Crosshair, Gauge, Monitor, Server, Volume2, Wifi } from 'lucide-react';
import type {
  AudioBufferSize,
  DevicePreset,
  NetworkProfile,
  StreamCodec,
  TurboFpsMode,
  VmSettings,
  WsConnectionState,
} from '../types/emulator';
import { normalizeBackendUrl } from '../utils/wsEndpoint';

interface SettingsViewProps {
  settings: VmSettings;
  wsConnected: boolean;
  connectionState: WsConnectionState;
  wsUrl: string;
  configuredBackendUrl: string | null;
  onApplySettings: (next: VmSettings) => void;
  onUpdateBackendUrl: (url: string | null) => void;
  onReconnectWs: () => void;
}

const RESOLUTION_PRESETS: Array<{
  label: string;
  width: number;
  height: number;
  devicePreset: DevicePreset;
}> = [
  { label: '1280×720 HD', width: 1280, height: 720, devicePreset: 'desktop' },
  { label: '1440×900 WXGA+', width: 1440, height: 900, devicePreset: 'desktop' },
  { label: '1920×1080 Full HD', width: 1920, height: 1080, devicePreset: 'desktop' },
  { label: '390×844 Mobile', width: 390, height: 844, devicePreset: 'mobile' },
];

const NETWORK_PRESETS: Array<{
  id: NetworkProfile;
  label: string;
  detail: string;
}> = [
  { id: 'fast4g', label: 'Fast 4G', detail: '165ms RTT · Turnstile Ready' },
  { id: 'slow4g', label: 'Slow 4G', detail: '562ms RTT · 1.4 Mbps' },
  { id: 'fast3g', label: 'Fast 3G', detail: '562ms RTT · Cellular 3G' },
  { id: 'unlimited', label: 'Direct', detail: '0ms Emulated · Unthrottled' },
];

export function SettingsView({
  settings,
  wsConnected,
  connectionState,
  wsUrl,
  configuredBackendUrl,
  onApplySettings,
  onUpdateBackendUrl,
  onReconnectWs,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<VmSettings>({ ...settings });
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [backendInput, setBackendInput] = useState(configuredBackendUrl || '');
  const [backendError, setBackendError] = useState<string | null>(null);

  useEffect(() => {
    setDraft({ ...settings });
  }, [settings]);

  useEffect(() => {
    setBackendInput(configuredBackendUrl || '');
  }, [configuredBackendUrl]);

  const handleSave = () => {
    onApplySettings(draft);
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 1800);
  };

  const handleBackendSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = backendInput.trim();
    if (!trimmed) {
      setBackendError(null);
      onUpdateBackendUrl(null);
      return;
    }
    const normalized = normalizeBackendUrl(trimmed);
    if (!normalized) {
      setBackendError('Enter a valid http(s):// or ws(s):// Sigmator VM server URL.');
      return;
    }
    setBackendError(null);
    onUpdateBackendUrl(normalized);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#090C12] p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-50">
              Chromium VM & Graphics Settings
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Configure hardware acceleration, Pointer Lock, Turbo FPS capture cadence, viewport dimensions, and WebAudeer audio driver.
            </p>
          </div>

          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
          >
            {savedFeedback ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>{wsConnected ? 'Applied to VM' : 'Saved Locally'}</span>
              </>
            ) : (
              <span>{wsConnected ? 'Apply Settings' : 'Save Settings'}</span>
            )}
          </button>
        </div>

        {/* Sigmator VM Backend Endpoint Card */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Server className="w-5 h-5 text-cyan-400 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Puppeteer VM Backend Server
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  Active WebSocket target:{' '}
                  <span className="font-mono text-xs text-slate-200 break-all">{wsUrl}</span>
                  {' · '}
                  <span
                    className={
                      connectionState === 'connected'
                        ? 'text-emerald-400 font-medium'
                        : connectionState === 'connecting'
                          ? 'text-amber-300 font-medium'
                          : 'text-rose-400 font-medium'
                    }
                  >
                    {connectionState === 'connected'
                      ? 'Connected'
                      : connectionState === 'connecting'
                        ? 'Connecting...'
                        : 'Disconnected'}
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onReconnectWs}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors cursor-pointer shrink-0"
            >
              Reconnect
            </button>
          </div>

          <form onSubmit={handleBackendSubmit} className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="text"
              value={backendInput}
              onChange={(e) => setBackendInput(e.target.value)}
              placeholder="Optional remote VM URL (e.g. https://your-sigmator-server.example.com)"
              aria-label="Sigmator VM backend server URL"
              className="flex-1 min-w-[240px] px-3 py-2 bg-[#090C12] border border-slate-700 rounded-md text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              className="px-3.5 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
            >
              Connect Endpoint
            </button>
            {configuredBackendUrl && (
              <button
                type="button"
                onClick={() => {
                  setBackendInput('');
                  setBackendError(null);
                  onUpdateBackendUrl(null);
                }}
                className="px-3 py-2 text-xs text-slate-300 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
              >
                Use Current Origin
              </button>
            )}
          </form>
          {backendError && <p className="text-xs text-rose-400">{backendError}</p>}
        </section>

        {/* Pointer Lock Card */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5">
          <div className="flex items-start justify-between gap-6">
            <div className="flex items-start gap-3">
              <Crosshair className="w-5 h-5 text-cyan-400 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Lock Pointer in Puppeteer Emulator
                </h2>
                <p className="text-sm text-slate-400 mt-1 max-w-xl">
                  Captures raw relative mouse deltas (movementX / movementY) and enables document.pointerLockElement inside the Chromium VM for 3D games, WebGL worlds, and FPS controls. Click the emulated screen to lock; press Esc to release.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={draft.pointerLock}
              aria-label="Toggle Lock Pointer in Puppeteer Emulator"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  pointerLock: !prev.pointerLock,
                }))
              }
              className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors shrink-0 cursor-pointer ${
                draft.pointerLock
                  ? 'bg-cyan-400 text-slate-950'
                  : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}
            >
              {draft.pointerLock ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </section>

        {/* Graphics Acceleration Card */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5">
          <div className="flex items-start justify-between gap-6">
            <div className="flex items-start gap-3">
              <Cpu className="w-5 h-5 text-cyan-400 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Graphics Acceleration
                </h2>
                <p className="text-sm text-slate-400 mt-1 max-w-xl">
                  Enables WebGL 2.0, GPU rasterization, accelerated 2D canvas, and ANGLE Vulkan rendering inside the Puppeteer Chromium VM. Toggling this cleanly relaunches the VM.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={draft.graphicsAcceleration}
              aria-label="Toggle Graphics Acceleration"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  graphicsAcceleration: !prev.graphicsAcceleration,
                }))
              }
              className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors shrink-0 cursor-pointer ${
                draft.graphicsAcceleration
                  ? 'bg-cyan-400 text-slate-950'
                  : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}
            >
              {draft.graphicsAcceleration ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </section>

        {/* Turbo FPS & Stream Codec */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-cyan-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-100">
              Turbo FPS & Video Stream
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <p className="text-xs font-medium text-slate-300 mb-2">Frame Rate Target</p>
              <div className="grid grid-cols-3 gap-2">
                {([60, 30, 15] as TurboFpsMode[]).map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, turboFps: fps }))}
                    className={`py-2 px-3 text-xs font-mono font-semibold rounded-md border transition-colors cursor-pointer ${
                      draft.turboFps === fps
                        ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                        : 'bg-[#090C12] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {fps} FPS
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-300 mb-2">CDP Frame Codec</p>
              <div className="grid grid-cols-2 gap-2">
                {(['jpeg', 'png'] as StreamCodec[]).map((codec) => (
                  <button
                    key={codec}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, codec }))}
                    className={`py-2 px-3 text-xs font-mono uppercase font-semibold rounded-md border transition-colors cursor-pointer ${
                      draft.codec === codec
                        ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                        : 'bg-[#090C12] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {codec}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <label htmlFor="stream-quality" className="text-slate-300 font-medium">
                Compression Quality
              </label>
              <span className="font-mono tabular-nums text-cyan-400">{draft.quality}%</span>
            </div>
            <input
              id="stream-quality"
              type="range"
              min={40}
              max={95}
              value={draft.quality}
              onChange={(e) => setDraft((p) => ({ ...p, quality: Number(e.target.value) }))}
              className="w-full accent-cyan-400 cursor-pointer"
            />
          </div>
        </section>

        {/* Display Resolution & Device Preset */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Monitor className="w-4 h-4 text-cyan-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-100">
              Virtual Viewport Resolution
            </h2>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {RESOLUTION_PRESETS.map((preset) => {
              const selected =
                draft.width === preset.width && draft.height === preset.height;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setDraft((p) => ({
                      ...p,
                      width: preset.width,
                      height: preset.height,
                      devicePreset: preset.devicePreset,
                    }))
                  }
                  className={`py-2.5 px-3 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                      : 'bg-[#090C12] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* VM Network & Captcha Compatibility Profile */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-start gap-3">
            <Wifi className="w-4 h-4 text-cyan-400 mt-1 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                VM Network Profile
              </h2>
              <p className="text-sm text-slate-400 mt-1">
                Fast 4G emulates realistic cellular4g latency and throughput alongside matched Chrome Client Hints for smoother Cloudflare Turnstile and CAPTCHA verification.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {NETWORK_PRESETS.map((preset) => {
              const selected = draft.networkProfile === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, networkProfile: preset.id }))}
                  className={`p-3 text-left rounded-md border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                      : 'bg-[#090C12] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span className="block text-xs font-mono font-semibold">{preset.label}</span>
                  <span className="block text-[11px] text-slate-400 mt-1">{preset.detail}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* WebAudeer Audio Driver Settings */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-100">
                WebAudeer Virtual Speaker Driver
              </h2>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={draft.webAudeerEnabled}
              aria-label="Toggle WebAudeer Audio Driver"
              onClick={() =>
                setDraft((p) => ({ ...p, webAudeerEnabled: !p.webAudeerEnabled }))
              }
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                draft.webAudeerEnabled
                  ? 'bg-cyan-400 text-slate-950'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {draft.webAudeerEnabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-300 mb-2">PCM Capture Buffer Size</p>
            <div className="grid grid-cols-3 gap-2">
              {([
                { size: 1024 as AudioBufferSize, label: '1024 (Low Latency)' },
                { size: 2048 as AudioBufferSize, label: '2048 (Balanced)' },
                { size: 4096 as AudioBufferSize, label: '4096 (Smooth)' },
              ]).map((item) => (
                <button
                  key={item.size}
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, audioBufferSize: item.size }))}
                  className={`py-2 px-3 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                    draft.audioBufferSize === item.size
                      ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                      : 'bg-[#090C12] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
