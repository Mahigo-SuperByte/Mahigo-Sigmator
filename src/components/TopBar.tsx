import { RotateCcw } from 'lucide-react';
import type { WorkspaceTab } from '../types/emulator';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onResetVm: () => void;
  wsConnected: boolean;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'emulator', label: 'Emulator' },
  { id: 'lambdafiles', label: 'Lambdafiles' },
  { id: 'webaudeer', label: 'WebAudeer' },
  { id: 'telemetry', label: 'Network & GPU' },
  { id: 'settings', label: 'Settings' },
];

export function TopBar({ activeTab, onSelectTab, onResetVm, wsConnected }: TopBarProps) {
  return (
    <header className="h-14 shrink-0 border-b border-slate-800/90 bg-[#0D1119] px-4 md:px-6 flex items-center justify-between gap-8">
      {/* Zone 1: Single-element Brand Wordmark */}
      <button
        type="button"
        onClick={() => onSelectTab('emulator')}
        className="font-display text-lg font-bold tracking-tight text-slate-50 hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-400 rounded"
      >
        Sigmator
      </button>

      {/* Zone 2: 4 single-line workspace links */}
      <nav aria-label="Workspace navigation" className="flex items-center gap-1 sm:gap-5 overflow-x-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`px-2.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                isActive
                  ? 'border-cyan-400 text-slate-50'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: 1 Primary Action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onResetVm}
          disabled={!wsConnected}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Reset VM</span>
        </button>
      </div>
    </header>
  );
}
