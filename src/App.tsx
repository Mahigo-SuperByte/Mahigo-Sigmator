import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { WebAudeerClient } from './audio/WebAudeerClient';
import { BrowserToolbar } from './components/BrowserToolbar';
import { EmulatorViewport } from './components/EmulatorViewport';
import { ImportFileModal } from './components/ImportFileModal';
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
  type FileChooserEventInfo,
  type FileImportPayload,
  type LambdaFileFolder,
  type PageStateInfo,
  type VmSettings,
  type VmTelemetry,
  type WorkspaceTab,
  type WsConnectionState,
} from './types/emulator';
import {
  BACKEND_STORAGE_KEY,
  buildBackendApiUrl,
  isLoopbackHost,
  normalizeBackendUrl,
  probeBackendHealth,
  resolveEmulatorWsUrl,
  sanitizeStoredBackendUrl,
  shouldAttemptAutoConnect,
} from './utils/wsEndpoint';

const SETTINGS_STORAGE_KEY = 'sigmator.vmSettings';
const MAX_INITIAL_WS_RETRIES = 2;
const MAX_DROP_WS_RETRIES = 6;

function loadSavedSettings(): VmSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_VM_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VmSettings>;
    return {
      ...DEFAULT_VM_SETTINGS,
      ...parsed,
      pointerLock: typeof parsed.pointerLock === 'boolean' ? parsed.pointerLock : false,
    };
  } catch {
    return DEFAULT_VM_SETTINGS;
  }
}

function loadStoredBackend(): string | null {
  try {
    const raw = window.localStorage.getItem(BACKEND_STORAGE_KEY);
    if (!raw) return null;
    const sanitized = sanitizeStoredBackendUrl(raw, window.location.host);
    if (!sanitized) {
      window.localStorage.removeItem(BACKEND_STORAGE_KEY);
    }
    return sanitized;
  } catch {
    return null;
  }
}

function getQueryBackend(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('backend');
  } catch {
    return null;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('emulator');
  const [connectionState, setConnectionState] = useState<WsConnectionState>('connecting');
  const [configuredBackendUrl, setConfiguredBackendUrl] = useState<string | null>(() =>
    loadStoredBackend()
  );
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [settings, setSettings] = useState<VmSettings>(() => loadSavedSettings());
  const [isPointerLocked, setIsPointerLocked] = useState(false);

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
  const [contextMenuScreenPos, setContextMenuScreenPos] = useState<{ x: number; y: number } | null>(
    null
  );

  // Puppeteer File Chooser & Import Modal state
  const [fileChooserRequest, setFileChooserRequest] = useState<FileChooserEventInfo | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importModalMode, setImportModalMode] = useState<'page-upload' | 'lambdafiles-only'>(
    'page-upload'
  );

  const wsRef = useRef<WebSocket | null>(null);
  const audioClientRef = useRef<WebAudeerClient | null>(null);
  const latestFrameRef = useRef<ImageBitmap | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const decodingFrameRef = useRef(false);
  const authUserRef = useRef<User | null>(null);
  const sessionFilesRef = useRef<DownloadedFileEntry[]>([]);
  const settingsRef = useRef<VmSettings>(settings);
  const lastClipboardTextRef = useRef('');

  const wsConnected = connectionState === 'connected';

  const endpoint = useMemo(
    () =>
      resolveEmulatorWsUrl({
        locationProtocol: window.location.protocol,
        locationHost: window.location.host,
        configuredBackend: configuredBackendUrl,
        envBackend: import.meta.env.VITE_BACKEND_URL as string | undefined,
        queryBackend: getQueryBackend(),
      }),
    [configuredBackendUrl]
  );

  const apiOriginRef = useRef(endpoint.apiOrigin);
  useEffect(() => {
    apiOriginRef.current = endpoint.apiOrigin;
  }, [endpoint.apiOrigin]);

  useEffect(() => {
    settingsRef.current = settings;
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {}
  }, [settings]);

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

  // Connect WebSocket to Sigmator Puppeteer VM backend after probing /api/health
  useEffect(() => {
    const manualRetry = reconnectNonce > 0;
    if (
      !shouldAttemptAutoConnect({
        endpoint,
        locationHost: window.location.host,
        manualRetry,
      })
    ) {
      setConnectionState('offline');
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let hadSuccessfulOpen = false;
    let consecutiveFailures = 0;
    const probeController = new AbortController();

    const scheduleRetry = () => {
      if (disposed) return;
      consecutiveFailures += 1;
      const limit = hadSuccessfulOpen ? MAX_DROP_WS_RETRIES : MAX_INITIAL_WS_RETRIES;

      if (consecutiveFailures > limit) {
        setConnectionState('offline');
        return;
      }

      setConnectionState('connecting');
      const delayMs = Math.min(8000, 1500 * Math.pow(2, consecutiveFailures - 1));
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delayMs);
    };

    const connect = async () => {
      if (disposed) return;
      setConnectionState('connecting');

      const health = await probeBackendHealth(endpoint.apiOrigin, probeController.signal);
      if (disposed) return;

      if (health === 'static-or-wrong-service') {
        setConnectionState('offline');
        return;
      }

      if (health === 'unreachable') {
        if (endpoint.isCustomBackend) {
          setConnectionState('offline');
          return;
        }
        scheduleRetry();
        return;
      }

      let ws: WebSocket;
      try {
        ws = new WebSocket(endpoint.wsUrl);
      } catch {
        setConnectionState('offline');
        return;
      }

      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        hadSuccessfulOpen = true;
        consecutiveFailures = 0;
        setConnectionState('connected');

        // Sync any saved preferences (such as Pointer Lock or Network Profile) to fresh VM
        const local = settingsRef.current;
        if (JSON.stringify(local) !== JSON.stringify(DEFAULT_VM_SETTINGS)) {
          ws.send(JSON.stringify({ type: 'updateSettings', settings: local }));
        }
      };

      ws.onclose = () => {
        scheduleRetry();
      };

      ws.onerror = () => {
        // Handled cleanly via onclose retry loop without surfacing uncaught socket noise
      };

      ws.onmessage = async (event) => {
        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'ready') {
              setFileChooserRequest(null);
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
            } else if (msg.type === 'fileChooserOpened') {
              setFileChooserRequest({
                isOpen: true,
                isMultiple: Boolean(msg.isMultiple),
                targetTitle: typeof msg.targetTitle === 'string' ? msg.targetTitle : undefined,
              });
            } else if (msg.type === 'fileChooserClosed') {
              setFileChooserRequest(null);
            } else if (msg.type === 'clipboardText' && typeof msg.text === 'string' && msg.text) {
              lastClipboardTextRef.current = msg.text;
              void navigator.clipboard?.writeText(msg.text).catch(() => {});
            } else if (msg.type === 'downloadProgress' && msg.progress) {
              const prog = msg.progress as DownloadProgressInfo;
              setActiveTransfer(prog.state === 'inProgress' ? prog : null);
            } else if (msg.type === 'downloadCompleted' && msg.file) {
              const rawEntry = msg.file as DownloadedFileEntry;
              const entry: DownloadedFileEntry = {
                ...rawEntry,
                downloadUrl: buildBackendApiUrl(
                  rawEntry.downloadUrl || `/api/downloads/${rawEntry.serverFileId}`,
                  apiOriginRef.current
                ),
              };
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

    void connect();

    return () => {
      disposed = true;
      probeController.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const activeWs = wsRef.current;
      wsRef.current = null;
      if (activeWs) {
        activeWs.onmessage = null;
        activeWs.onclose = null;
        activeWs.onerror = null;
        if (activeWs.readyState === WebSocket.OPEN) {
          activeWs.close();
        } else if (activeWs.readyState === WebSocket.CONNECTING) {
          activeWs.onopen = () => {
            activeWs.close();
          };
        }
      }
    };
  }, [endpoint, reconnectNonce]);

  useEffect(() => {
    return () => {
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

  const handleTogglePointerLock = useCallback(() => {
    const currentlyActive = settings.pointerLock || isPointerLocked;
    const nextEnabled = !currentlyActive;

    setSettings((prev) => ({ ...prev, pointerLock: nextEnabled }));
    sendControl({ type: 'pointerLock', enabled: nextEnabled });

    if (nextEnabled) {
      const canvas = canvasRef.current;
      if (canvas && typeof canvas.requestPointerLock === 'function') {
        try {
          canvas.focus();
          const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {}
      }
    } else if (document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {}
    }
  }, [isPointerLocked, sendControl, settings.pointerLock]);

  const handleUpdateBackendUrl = useCallback((rawUrl: string | null) => {
    try {
      const currentUrl = new URL(window.location.href);
      if (currentUrl.searchParams.has('backend')) {
        currentUrl.searchParams.delete('backend');
        window.history.replaceState({}, '', currentUrl.toString());
      }
    } catch {}

    if (!rawUrl) {
      try {
        window.localStorage.removeItem(BACKEND_STORAGE_KEY);
      } catch {}
      setConfiguredBackendUrl(null);
      setReconnectNonce((n) => n + 1);
      return;
    }

    const normalized = normalizeBackendUrl(rawUrl);
    if (!normalized) return;
    try {
      if (!isLoopbackHost(normalized) || isLoopbackHost(window.location.host)) {
        window.localStorage.setItem(BACKEND_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(BACKEND_STORAGE_KEY);
      }
    } catch {}
    setConfiguredBackendUrl(normalized);
    setReconnectNonce((n) => n + 1);
  }, []);

  const handleReconnectWs = useCallback(() => {
    setReconnectNonce((n) => n + 1);
  }, []);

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

  const handleCopyUrl = useCallback(() => {
    if (!pageState.url) return;
    lastClipboardTextRef.current = pageState.url;
    void navigator.clipboard?.writeText(pageState.url).catch(() => {});
  }, [pageState.url]);

  const handleRecordCopiedText = useCallback((text: string) => {
    if (text) {
      lastClipboardTextRef.current = text;
    }
  }, []);

  const handleCopyVmSelection = useCallback(() => {
    sendControl({ type: 'copySelection' });
  }, [sendControl]);

  const handlePasteFromClipboard = useCallback(async () => {
    let text = '';
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        text = await navigator.clipboard.readText();
      }
    } catch {
      text = '';
    }
    if (!text) {
      text = lastClipboardTextRef.current;
    } else {
      lastClipboardTextRef.current = text;
    }
    if (text) {
      sendControl({ type: 'paste', text });
    }
  }, [sendControl]);

  const handleOpenImportModal = useCallback((mode: 'page-upload' | 'lambdafiles-only') => {
    setImportModalMode(mode);
    setImportModalOpen(true);
  }, []);

  const handleImportSubmit = useCallback(
    (payload: FileImportPayload, localEntry?: DownloadedFileEntry) => {
      const saveOfflineEntry = (entry: DownloadedFileEntry) => {
        setRecentDownload(entry);
        const u = authUserRef.current;
        if (u && u.emailVerified) {
          void persistLambdaFile(u.uid, entry).catch((err) => {
            setLambdaSyncError(
              err instanceof Error ? err.message : 'Unable to save file to Lambdafiles.'
            );
            setSessionFiles((prev) => [entry, ...prev]);
          });
        } else {
          setSessionFiles((prev) => [entry, ...prev]);
        }
      };

      if (fileChooserRequest?.isOpen || (importModalMode === 'page-upload' && wsConnected)) {
        if (wsConnected) {
          sendControl({
            type: 'fileChooserAccept',
            source: payload.source,
            fileId: payload.fileId,
            filename: payload.filename,
            mimeType: payload.mimeType,
            contentBase64: payload.contentBase64,
          });
        } else if (localEntry && payload.source === 'system') {
          saveOfflineEntry(localEntry);
        }
        setFileChooserRequest(null);
        setImportModalOpen(false);
        return;
      }

      if (wsConnected && payload.source === 'system' && payload.contentBase64) {
        sendControl({
          type: 'importToLambdafiles',
          filename: payload.filename,
          mimeType: payload.mimeType,
          contentBase64: payload.contentBase64,
        });
      } else if (localEntry && payload.source === 'system') {
        saveOfflineEntry(localEntry);
      }

      setImportModalOpen(false);
    },
    [fileChooserRequest, importModalMode, sendControl, wsConnected]
  );

  const handleImportCancel = useCallback(() => {
    if (fileChooserRequest?.isOpen) {
      sendControl({ type: 'fileChooserCancel' });
    }
    setFileChooserRequest(null);
    setImportModalOpen(false);
  }, [fileChooserRequest, sendControl]);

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
        isPointerLocked={isPointerLocked}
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
        onTogglePointerLock={handleTogglePointerLock}
        onOpenImportModal={() => handleOpenImportModal('page-upload')}
        onPasteFromClipboard={() => void handlePasteFromClipboard()}
        onCopyUrl={handleCopyUrl}
        onOpenSettings={() => setActiveTab('settings')}
      />

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === 'emulator' && (
          <EmulatorViewport
            canvasRef={canvasRef}
            pageState={pageState}
            settings={settings}
            telemetry={telemetry}
            wsConnected={wsConnected}
            connectionState={connectionState}
            wsUrl={endpoint.wsUrl}
            configuredBackendUrl={configuredBackendUrl}
            isPointerLocked={isPointerLocked}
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
            onPasteText={(text) => {
              lastClipboardTextRef.current = text;
              sendControl({ type: 'paste', text });
            }}
            onCopyVmSelection={handleCopyVmSelection}
            onPasteFromClipboard={() => void handlePasteFromClipboard()}
            onRecordCopiedText={handleRecordCopiedText}
            onUnlockAudio={unlockAudio}
            onPointerLockChange={setIsPointerLocked}
            onUpdateBackendUrl={handleUpdateBackendUrl}
            onReconnectWs={handleReconnectWs}
            onOpenSettings={() => setActiveTab('settings')}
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
            onOpenImportModal={() => handleOpenImportModal('lambdafiles-only')}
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
            apiOrigin={endpoint.apiOrigin}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            wsConnected={wsConnected}
            connectionState={connectionState}
            wsUrl={endpoint.wsUrl}
            configuredBackendUrl={configuredBackendUrl}
            onApplySettings={(next) => {
              setSettings(next);
              sendControl({ type: 'updateSettings', settings: next });
            }}
            onUpdateBackendUrl={handleUpdateBackendUrl}
            onReconnectWs={handleReconnectWs}
          />
        )}
      </main>

      <ImportFileModal
        open={Boolean(fileChooserRequest?.isOpen || importModalOpen)}
        mode={fileChooserRequest?.isOpen ? 'page-upload' : importModalMode}
        targetTitle={fileChooserRequest?.targetTitle}
        lambdafiles={combinedLambdafiles}
        onCancel={handleImportCancel}
        onSubmit={handleImportSubmit}
      />

      <ZetammationsAuthModal
        open={authModalOpen}
        user={authUser}
        onClose={() => setAuthModalOpen(false)}
      />
    </div>
  );
}
