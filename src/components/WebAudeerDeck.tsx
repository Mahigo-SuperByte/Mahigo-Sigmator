import { useEffect, useRef } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { WebAudeerClient } from '../audio/WebAudeerClient';
import type { VmSettings, VmTelemetry } from '../types/emulator';
import { formatDb } from '../utils/telemetry';

interface WebAudeerDeckProps {
  audioClient: WebAudeerClient;
  telemetry: VmTelemetry;
  settings: VmSettings;
  isMuted: boolean;
  volume: number;
  rmsLevel: number;
  onToggleMute: () => void;
  onChangeVolume: (vol: number) => void;
  onUnlockAudio: () => void;
  onUpdateSettings: (next: Partial<VmSettings>) => void;
}

export function WebAudeerDeck({
  audioClient,
  telemetry,
  settings,
  isMuted,
  volume,
  rmsLevel,
  onToggleMute,
  onChangeVolume,
  onUnlockAudio,
  onUpdateSettings,
}: WebAudeerDeckProps) {
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const state = audioClient.getState();

  useEffect(() => {
    const canvas = spectrumCanvasRef.current;
    if (!canvas) return;

    let rafId = 0;
    const bins = new Uint8Array(64);

    const draw = () => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        audioClient.getSpectrum(bins);
        const w = canvas.width;
        const h = canvas.height;
        ctx.fillStyle = '#090C12';
        ctx.fillRect(0, 0, w, h);

        const barCount = bins.length;
        const gap = 3;
        const barWidth = Math.max(2, (w - gap * (barCount - 1)) / barCount);

        for (let i = 0; i < barCount; i++) {
          const norm = bins[i] / 255;
          const barHeight = Math.max(2, norm * (h - 12));
          const x = i * (barWidth + gap);
          const y = h - barHeight;
          ctx.fillStyle = norm > 0.72 ? '#38BDF8' : '#22D3EE';
          ctx.fillRect(x, y, barWidth, barHeight);
        }
      }
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [audioClient]);

  return (
    <div className="flex-1 overflow-y-auto bg-[#090C12] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-50">
              WebAudeer Virtual Speakers
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Live stereo PCM audio tapped from Chromium VM AudioContexts and HTML5 media elements.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {state.contextState !== 'running' && (
              <button
                type="button"
                onClick={onUnlockAudio}
                className="px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
              >
                Enable Host Audio Output
              </button>
            )}
            <button
              type="button"
              onClick={onToggleMute}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-100 bg-[#10151F] hover:bg-slate-800 border border-slate-700 rounded-md transition-colors cursor-pointer"
            >
              {isMuted ? (
                <>
                  <VolumeX className="w-4 h-4 text-rose-400" aria-hidden="true" />
                  <span>Unmute Speakers</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                  <span>Mute Speakers</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Real-time FFT Spectrum Analyzer */}
        <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-200">
              Live Frequency Spectrum
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {formatDb(rmsLevel)} · {state.hostSampleRate} Hz
            </span>
          </div>
          <canvas
            ref={spectrumCanvasRef}
            width={920}
            height={180}
            className="w-full h-44 rounded border border-slate-800/80 block"
          />
        </section>

        {/* Controls & Telemetry Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-5">
            <h2 className="text-sm font-semibold text-slate-200">Speaker Mixer & Driver</h2>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="webaudeer-gain" className="text-slate-300 font-medium">
                  Master Output Gain
                </label>
                <span className="font-mono tabular-nums text-cyan-400">
                  {Math.round(volume * 100)}%
                </span>
              </div>
              <input
                id="webaudeer-gain"
                type="range"
                min={0}
                max={150}
                value={Math.round(volume * 100)}
                onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
              <div>
                <p className="text-sm font-medium text-slate-200">WebAudeer VM Audio Hook</p>
                <p className="text-xs text-slate-400">
                  Stream PCM audio from Chromium sites to local speakers
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.webAudeerEnabled}
                onClick={() =>
                  onUpdateSettings({ webAudeerEnabled: !settings.webAudeerEnabled })
                }
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  settings.webAudeerEnabled
                    ? 'bg-cyan-400 text-slate-950'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {settings.webAudeerEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          </section>

          <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-200 mb-4">VM Audio Stream Metrics</h2>
            <dl className="divide-y divide-slate-800/80 text-sm">
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-400">Driver Status</dt>
                <dd className="font-mono text-slate-100">
                  {state.contextState === 'running' ? 'Active' : state.contextState}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-400">VM Sample Rate</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {telemetry.audioSampleRate} Hz
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-400">Active AudioContexts</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {telemetry.audioContexts}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-400">Tapped Media Elements</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {telemetry.mediaElements}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <dt className="text-slate-400">PCM Packets Streamed</dt>
                <dd className="font-mono tabular-nums text-cyan-400">
                  {telemetry.audioPackets.toLocaleString()}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
