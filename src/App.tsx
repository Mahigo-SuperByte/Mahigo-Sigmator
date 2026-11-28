import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { WebAudeerClient } from './audio/WebAudeerClient';
import { BrowserToolbar } from './components/BrowserToolbar';
import { EmulatorViewport } from './components/EmulatorViewport';
import { LambdafilesExplorer } from './components/LambdafilesExplorer';
import { NetworkGpuInspector } from './components/NetworkGpuInspector';
import { SettingsView } from './components/SettingsView';
import { TopBar } from './components/TopBar';
import { WebAudeerDeck } from './components/WebAudeerDeck';
import { ZetammationsAuthModal } from './components/ZetammationsAuthModal';
import { auth } from './firebase';
import {
  ensureZetammationsAccount,
  persistLambdaFile,
  removeLambdaFile,
  renameLambdaFile,
  subscribeLambdafiles,
} from './services/lambdafilesService';
import {
  DEFAULT_VM_SETTINGS,
  WS_FRAME_AUDIO,
  WS_FRAME_VIDEO,
  type ContextMenuTargetInfo,
  type DownloadProgressInfo,
  type DownloadedFileEntry,
  type LambdaFileFolder,
  type PageStateInfo,
  type VmSettings,
  type VmTelemetry,
  type WorkspaceTab,
} from './types/emulator';

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('emulator');
  const [wsConnected, setWsConnected] = useState(false);
  const [settings, setSettings] = useState<VmSettings>(DEFAULT_VM_SETTINGS);
  const [pageState, setPageState] = useState<PageStateInfo>({
    url: '',
    title: 'Sigmator VM',
    favicon: null,
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
  });
  const [telemetry, setTelemetry] = useState<VmTelemetry>({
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
  });

  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1.0);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [frameVersion, setFrameVersion] = useState(0);

  // Zetammations Authorization + Lambdafiles state
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cloudFiles, setCloudFiles] = useState<DownloadedFileEntry[]>([]);
  const [sessionFiles, setSessionFiles] = useState<DownloadedFileEntry[]>([]);
  const [activeTransfer, setActiveTransfer] = useState<DownloadProgressInfo | null>(null);
  const [recentDownload, setRecentDownload] = useState<DownloadedFileEntry | null>(null);
  const [lambdaSyncError, setLambdaSyncError] = useState<string | null>(null);

  // Emulated VM Right-Click Context Menu state
  const [contextMenuTarget, setContextMenuTarget] = useState<ContextMenuTargetInfo | null>(null);
  const [contextMenuScreenPos, setContextMenuScreenPos] = useState<{ x: number; y: number } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioClientRef = useRef<WebAudeerClient | null>(null);
  const latestFrameRef = useRef<ImageBitmap | null>(null);
  const decodingFrameRef = useRef(false);
  const authUserRef = useRef<User | null>(null);
  const sessionFilesRef = useRef<DownloadedFileEntry[]>([]);

  useEffect(() => {
    authUserRef.current = authUser;
  }, [authUser]);

  useEffect(() => {
    sessionFilesRef.current = sessionFiles;
  }, [sessionFiles]);

  if (!audioClientRef.current) {
    audioClientRef.current = new WebAudeerClient();
  }

  // Firebase Auth listener + Cloud Firestore Lambdafiles subscription
  useEffect(() => {
    let unsubFiles: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setLambdaSyncError(null);

      if (unsubFiles) {
        unsubFiles();
        unsubFiles = null;
      }

      if (user && user.emailVerified) {
        const provider = user.providerData.some((p) => p.providerId === 'google.com')
          ? 'google'
          : 'password';
        void ensureZetammationsAccount(user, provider).catch((err) => {
          setLambdaSyncError(err instanceof Error ? err.message : 'Unable to sync account.');
        });

        // Flush any files downloaded earlier in this session into Firestore
        const pending = sessionFilesRef.current.filter((f) => !f.persisted);
        if (pending.length > 0) {
          void Promise.all(pending.map((f) => persistLambdaFile(user.uid, f)))
            .then(() => {
              setSessionFiles([]);
            })
            .catch(() => {});
        }

        unsubFiles = subscribeLambdafiles(
          user.uid,
          (files) => setCloudFiles(files),
          (msg) => setLambdaSyncError(msg)
        );
      } else {
        setCloudFiles([]);
      }
    });

    return () => {
      unsubAuth();
      if (unsubFiles) unsubFiles();
    };
  }, []);

  const combinedLambdafiles = useMemo(() => {
    const byId = new Map<string, DownloadedFileEntry>();
    for (const f of cloudFiles) {
      byId.set(f.id, f);
    }
    for (const f of sessionFiles) {
      if (!byId.has(f.id)) {
        byId.set(f.id, f);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [cloudFiles, sessionFiles]);

  // Poll miniature WebAudeer RMS level for toolbar indicator at ~15Hz
  useEffect(() => {
    const timer = setInterval(() => {
      if (audioClientRef.current) {
        setRmsLevel(audioClientRef.current.getRms());
      }
    }, 65);
    return () => clearInterval(timer);
  }, []);

  // Auto-dismiss completed download toast after 6s
  useEffect(() => {
    if (!recentDownload) return;
    const t = setTimeout(() => setRecentDownload(null), 6000);
    return () => clearTimeout(t);
  }, [recentDownload]);

  // Connect WebSocket to Sigmator Puppeteer VM backend
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/emulator`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        if (!disposed) setWsConnected(true);
      };

      ws.onclose = () => {
        if (!disposed) {
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 1500);
        }
      };

      ws.onmessage = async (event) => {
        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'ready') {
              if (msg.settings) setSettings(msg.settings);
              if (msg.pageState) setPageState(msg.pageState);
              if (msg.telemetry) setTelemetry(msg.telemetry);
            } else if (msg.type === 'pageState' && msg.pageState) {
              setPageState(msg.pageState);
            } else if (msg.type === 'telemetry' && msg.telemetry) {
              setTelemetry(msg.telemetry);
            } else if (msg.type === 'settingsUpdated' && msg.settings) {
              setSettings(msg.settings);
            } else if (msg.type === 'contextMenuTarget' && msg.target) {
              setContextMenuTarget(msg.target as ContextMenuTargetInfo);
            } else if (msg.type === 'downloadProgress' && msg.progress) {
              const prog = msg.progress as DownloadProgressInfo;
              setActiveTransfer(prog.state === 'inProgress' ? prog : null);
            } else if (msg.type === 'downloadCompleted' && msg.file) {
              const entry = msg.file as DownloadedFileEntry;
              setActiveTransfer(null);
              setRecentDownload(entry);
              const u = authUserRef.current;
              if (u && u.emailVerified) {
                void persistLambdaFile(u.uid, entry).catch((err) => {
                  setLambdaSyncError(
                    err instanceof Error ? err.message : 'Unable to save download to cloud.'
                  );
                  setSessionFiles((prev) => [entry, ...prev]);
                });
              } else {
                setSessionFiles((prev) => [entry, ...prev]);
              }
            } else if (msg.type === 'downloadError' && msg.error) {
              setActiveTransfer(null);
              setLambdaSyncError(String(msg.error));
            } else if (msg.type === 'error' && msg.error) {
              setPageState((prev) => ({ ...prev, error: msg.error, isLoading: false }));
            }
          } catch {}
          return;
        }

        if (event.data instanceof ArrayBuffer && event.data.byteLength > 1) {
          const view = new Uint8Array(event.data);
          const frameType = view[0];

          if (frameType === WS_FRAME_AUDIO) {
            audioClientRef.current?.pushPcmPacket(event.data);
          } else if (frameType === WS_FRAME_VIDEO && !decodingFrameRef.current) {
            decodingFrameRef.current = true;
            try {
              const payload = event.data.slice(9);
              const blob = new Blob([payload]);
              const bmp = await createImageBitmap(blob);
              const prevUnused = latestFrameRef.current;
              latestFrameRef.current = bmp;
              if (prevUnused) {
                prevUnused.close();
              }
              setFrameVersion((v) => v + 1);
            } catch {
              // Drop corrupted/stale frame cleanly
            } finally {
              decodingFrameRef.current = false;
            }
          }
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      audioClientRef.current?.dispose();
      latestFrameRef.current?.close();
    };
  }, []);

  const sendControl = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const unlockAudio = useCallback(() => {
    void audioClientRef.current?.unlock();
  }, []);

  const handleNavigate = useCallback(
    (url: string) => {
      unlockAudio();
      setContextMenuTarget(null);
      setActiveTab('emulator');
      sendControl({ type: 'navigate', url });
    },
    [sendControl, unlockAudio]
  );

  const handleToggleMute = useCallback(() => {
    unlockAudio();
    setIsMuted((prev) => {
      const next = !prev;
      audioClientRef.current?.setMuted(next);
      return next;
    });
  }, [unlockAudio]);

  const handleChangeVolume = useCallback(
    (vol: number) => {
      unlockAudio();
      setVolume(vol);
      audioClientRef.current?.setVolume(vol);
      if (vol > 0 && isMuted) {
        setIsMuted(false);
        audioClientRef.current?.setMuted(false);
      }
    },
    [isMuted, unlockAudio]
  );

  const handleUpdateSettings = useCallback(
    (next: Partial<VmSettings>) => {
      setSettings((prev) => {
        const merged = { ...prev, ...next };
        sendControl({ type: 'updateSettings', settings: merged });
        return merged;
      });
    },
    [sendControl]
  );

  const handleRenameLambdaFile = useCallback(
    (fileId: string, nextName: string, nextFolder: LambdaFileFolder) => {
      const target = combinedLambdafiles.find((f) => f.id === fileId);
      if (target?.persisted && authUser && authUser.emailVerified) {
        void renameLambdaFile(authUser.uid, fileId, nextName, nextFolder);
      } else {
        setSessionFiles((prev) =>
          prev.map((f) => (f.id === fileId ? { ...f, name: nextName, folder: nextFolder } : f))
        );
      }
    },
    [authUser, combinedLambdafiles]
  );

  const handleDeleteLambdaFile = useCallback(
    (fileId: string) => {
      const target = combinedLambdafiles.find((f) => f.id === fileId);
      if (target?.persisted && authUser && authUser.emailVerified) {
        void removeLambdaFile(authUser.uid, fileId);
      }
      setSessionFiles((prev) => prev.filter((f) => f.id !== fileId));
    },
    [authUser, combinedLambdafiles]
  );

  return (
    <div className="h-screen flex flex-col bg-[#090C12] text-slate-100 overflow-hidden">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onResetVm={() => sendControl({ type: 'resetVm' })}
        wsConnected={wsConnected}
      />

      <BrowserToolbar
        pageState={pageState}
        settings={settings}
        telemetry={telemetry}
        wsConnected={wsConnected}
        isMuted={isMuted}
        volume={volume}
        rmsLevel={rmsLevel}
        onNavigate={handleNavigate}
        onBack={() => sendControl({ type: 'back' })}
        onForward={() => sendControl({ type: 'forward' })}
        onReload={() => sendControl({ type: 'reload' })}
        onHome={() => {
          setActiveTab('emulator');
          setContextMenuTarget(null);
          sendControl({ type: 'goHome' });
        }}
        onToggleMute={handleToggleMute}
        onChangeVolume={handleChangeVolume}
        onOpenSettings={() => setActiveTab('settings')}
      />

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === 'emulator' && (
          <EmulatorViewport
            pageState={pageState}
            settings={settings}
            telemetry={telemetry}
            wsConnected={wsConnected}
            latestFrameRef={latestFrameRef}
            frameVersion={frameVersion}
            contextMenuTarget={contextMenuTarget}
            contextMenuScreenPos={contextMenuScreenPos}
            recentDownload={recentDownload}
            onNavigate={handleNavigate}
            onBack={() => sendControl({ type: 'back' })}
            onForward={() => sendControl({ type: 'forward' })}
            onReload={() => sendControl({ type: 'reload' })}
            onMouse={(msg) => sendControl({ type: 'mouse', ...msg })}
            onWheel={(msg) => sendControl({ type: 'wheel', ...msg })}
            onKey={(msg) => sendControl({ type: 'key', ...msg })}
            onPasteText={(text) => sendControl({ type: 'paste', text })}
            onUnlockAudio={unlockAudio}
            onContextInspect={(x, y, clientX, clientY) => {
              setContextMenuScreenPos({ x: clientX, y: clientY });
              sendControl({ type: 'contextInspect', x, y });
            }}
            onDismissContextMenu={() => setContextMenuTarget(null)}
            onSaveToLambdafiles={(url, filename) =>
              sendControl({ type: 'saveToLambdafiles', url, filename })
            }
            onOpenLambdafiles={() => setActiveTab('lambdafiles')}
            onDismissRecentDownload={() => setRecentDownload(null)}
          />
        )}

        {activeTab === 'lambdafiles' && (
          <LambdafilesExplorer
            files={combinedLambdafiles}
            activeTransfer={activeTransfer}
            authUser={authUser}
            wsConnected={wsConnected}
            syncError={lambdaSyncError}
            onDownloadUrl={(url) => sendControl({ type: 'saveToLambdafiles', url })}
            onRenameFile={handleRenameLambdaFile}
            onDeleteFile={handleDeleteLambdaFile}
            onOpenAuth={() => setAuthModalOpen(true)}
            onSignOut={() => void signOut(auth)}
          />
        )}

        {activeTab === 'webaudeer' && audioClientRef.current && (
          <WebAudeerDeck
            audioClient={audioClientRef.current}
            telemetry={telemetry}
            settings={settings}
            isMuted={isMuted}
            volume={volume}
            rmsLevel={rmsLevel}
            onToggleMute={handleToggleMute}
            onChangeVolume={handleChangeVolume}
            onUnlockAudio={unlockAudio}
            onUpdateSettings={handleUpdateSettings}
          />
        )}

        {activeTab === 'telemetry' && (
          <NetworkGpuInspector
            pageState={pageState}
            settings={settings}
            telemetry={telemetry}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            wsConnected={wsConnected}
            onApplySettings={(next) => {
              setSettings(next);
              sendControl({ type: 'updateSettings', settings: next });
            }}
          />
        )}
      </main>

      <ZetammationsAuthModal
        open={authModalOpen}
        user={authUser}
        onClose={() => setAuthModalOpen(false)}
      />
    </div>
  );
}
