import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Cpu, Globe, RefreshCw } from 'lucide-react';
import type { DnsRecordInfo, PageStateInfo, VmSettings, VmTelemetry } from '../types/emulator';
import { extractDomainLabel, formatBitrate } from '../utils/telemetry';
import { buildBackendApiUrl } from '../utils/wsEndpoint';
import { safeFetch } from '../utils/safeFetch';

interface NetworkGpuInspectorProps {
  pageState: PageStateInfo;
  settings: VmSettings;
  telemetry: VmTelemetry;
  apiOrigin: string;
}

export function NetworkGpuInspector({
  pageState,
  settings,
  telemetry,
  apiOrigin,
}: NetworkGpuInspectorProps) {
  const [lookupInput, setLookupInput] = useState(
    pageState.url ? extractDomainLabel(pageState.url) : 'wikipedia.org'
  );
  const [dnsInfo, setDnsInfo] = useState<DnsRecordInfo | null>(null);
  const [dnsError, setDnsError] = useState<string | null>(null);
  const [loadingDns, setLoadingDns] = useState(false);

  const runDnsLookup = useCallback(async (domain: string) => {
    const clean = domain.trim();
    if (!clean) return;
    setLoadingDns(true);
    setDnsError(null);
    try {
      const apiUrl = buildBackendApiUrl(`/api/dns?domain=${encodeURIComponent(clean)}`, apiOrigin);
      const resp = await safeFetch(apiUrl);
      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/json')) {
        const data = await resp.json();
        setDnsInfo(data as DnsRecordInfo);
        return;
      }
      if (resp.status >= 400 && resp.status < 500 && ct.includes('application/json')) {
        const data = await resp.json();
        setDnsError(data.error || 'DNS resolution failed');
        setDnsInfo(null);
        return;
      }
      throw new Error('Backend DNS endpoint unavailable');
    } catch {
      // Static CDN fallback: query Google Public DNS (DoH) directly from browser
      try {
        const hostOnly = clean.replace(/^https?:\/\//i, '').split('/')[0];
        const doh = await safeFetch(
          `https://dns.google/resolve?name=${encodeURIComponent(hostOnly)}&type=A`
        );
        if (!doh.ok) throw new Error('DoH request failed');
        const json = (await doh.json()) as {
          Answer?: Array<{ name: string; type: number; TTL: number; data: string }>;
        };
        const answers = json.Answer || [];
        const ips = answers.filter((a) => a.type === 1).map((a) => a.data);
        const cnameRecord = answers.find((a) => a.type === 5);
        const minTtl = answers.length > 0 ? Math.min(...answers.map((a) => a.TTL)) : null;
        setDnsInfo({
          domain: hostOnly,
          ips,
          cname: cnameRecord ? cnameRecord.data.replace(/\.$/, '') : null,
          ttl: minTtl,
          provider: 'Google Public DNS (Direct DoH)',
          resolvedAt: new Date().toISOString(),
        });
      } catch {
        setDnsError('Unable to reach DNS resolver endpoint.');
      }
    } finally {
      setLoadingDns(false);
    }
  }, [apiOrigin]);

  useEffect(() => {
    const domain = pageState.url ? extractDomainLabel(pageState.url) : 'wikipedia.org';
    setLookupInput(domain);
    void runDnsLookup(domain);
  }, [pageState.url, runDnsLookup]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runDnsLookup(lookupInput);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#090C12] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="border-b border-slate-800 pb-5">
          <h1 className="font-display text-2xl font-bold text-slate-50">
            Network & Graphics Telemetry
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Real-time Chromium CDP performance counters, WebGL renderer inspection, and DNS-over-HTTPS resolution.
          </p>
        </div>

        {/* Key Numeric Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#10151F] border border-slate-800 rounded-lg p-4">
            <p className="text-xs text-slate-400 mb-1">Stream Frame Rate</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-cyan-400">
              {telemetry.fps} FPS
            </p>
            <p className="text-xs text-slate-500 mt-1">Target: {settings.turboFps} FPS</p>
          </div>
          <div className="bg-[#10151F] border border-slate-800 rounded-lg p-4">
            <p className="text-xs text-slate-400 mb-1">Stream Bitrate</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-100">
              {formatBitrate(telemetry.bitrateKbps)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {settings.codec.toUpperCase()} · Q{settings.quality}
            </p>
          </div>
          <div className="bg-[#10151F] border border-slate-800 rounded-lg p-4">
            <p className="text-xs text-slate-400 mb-1">V8 JS Heap</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-100">
              {telemetry.jsHeapMb} MB
            </p>
            <p className="text-xs text-slate-500 mt-1">
              DOM Nodes: {telemetry.domNodes.toLocaleString()}
            </p>
          </div>
          <div className="bg-[#10151F] border border-slate-800 rounded-lg p-4">
            <p className="text-xs text-slate-400 mb-1">Total Streamed Frames</p>
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-100">
              {telemetry.totalFrames.toLocaleString()}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Latency: {telemetry.frameLatencyMs} ms
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* GPU & WebGL Hardware Acceleration Telemetry */}
          <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-100">
                Graphics Acceleration & WebGL
              </h2>
            </div>

            <dl className="divide-y divide-slate-800/80 text-sm">
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400 shrink-0">Acceleration Flag</dt>
                <dd
                  className={`font-mono font-medium ${
                    settings.graphicsAcceleration ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {settings.graphicsAcceleration ? 'Enabled' : 'Disabled'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400 shrink-0">WebGL Context</dt>
                <dd className="font-mono text-slate-100 text-right">
                  {telemetry.gpu?.webgl ? telemetry.gpu.version : 'Unavailable'}
                </dd>
              </div>
              <div className="py-2.5 flex flex-col gap-1">
                <dt className="text-slate-400">Active GPU Renderer</dt>
                <dd className="font-mono text-xs text-slate-200 break-words">
                  {telemetry.gpu?.renderer || 'Probing Chromium GPU...'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400 shrink-0">Last HTTP Status</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {telemetry.httpStatus ?? '—'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400 shrink-0">VM Network Profile</dt>
                <dd className="font-mono text-cyan-300">
                  {settings.networkProfile === 'fast4g'
                    ? 'Fast 4G (cellular4g · 165ms)'
                    : settings.networkProfile === 'slow4g'
                      ? 'Slow 4G (cellular4g · 562ms)'
                      : settings.networkProfile === 'fast3g'
                        ? 'Fast 3G (cellular3g · 562ms)'
                        : 'Direct (Unthrottled)'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-400 shrink-0">Remote Socket IP</dt>
                <dd className="font-mono tabular-nums text-slate-100">
                  {telemetry.remoteIp ?? '—'}
                </dd>
              </div>
            </dl>
          </section>

          {/* Real DNS-over-HTTPS Lookup */}
          <section className="bg-[#10151F] border border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-100">
                DNS-over-HTTPS Resolver
              </h2>
            </div>

            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="Enter domain (e.g. wikipedia.org)"
                aria-label="Domain for DNS lookup"
                className="flex-1 px-3 py-1.5 bg-[#090C12] border border-slate-700 rounded-md text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={loadingDns}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingDns ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Resolve</span>
              </button>
            </form>

            {dnsError && <p className="text-xs text-rose-400">{dnsError}</p>}

            {dnsInfo && (
              <dl className="divide-y divide-slate-800/80 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-400">Domain</dt>
                  <dd className="font-mono text-slate-100">{dnsInfo.domain}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-400">Provider</dt>
                  <dd className="text-slate-200">{dnsInfo.provider}</dd>
                </div>
                <div className="py-2.5 flex items-start justify-between gap-4">
                  <dt className="text-slate-400 shrink-0">A Records</dt>
                  <dd className="font-mono text-xs text-cyan-300 text-right">
                    {dnsInfo.ips.length > 0 ? dnsInfo.ips.join(', ') : 'None'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-400">CNAME</dt>
                  <dd className="font-mono text-xs text-slate-200">{dnsInfo.cname || '—'}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-400">Minimum TTL</dt>
                  <dd className="font-mono tabular-nums text-slate-200">
                    {dnsInfo.ttl !== null ? `${dnsInfo.ttl}s` : '—'}
                  </dd>
                </div>
              </dl>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
