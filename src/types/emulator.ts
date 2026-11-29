export type TurboFpsMode = 60 | 30 | 15;
export type StreamCodec = 'jpeg' | 'png';
export type DevicePreset = 'desktop' | 'laptop' | 'mobile';
export type AudioBufferSize = 1024 | 2048 | 4096;
export type NetworkProfile = 'fast4g' | 'slow4g' | 'fast3g' | 'unlimited';

export type WsConnectionState = 'connecting' | 'connected' | 'offline';

export interface VmSettings {
  graphicsAcceleration: boolean;
  turboFps: TurboFpsMode;
  codec: StreamCodec;
  quality: number; // 40..95
  width: number;
  height: number;
  devicePreset: DevicePreset;
  webAudeerEnabled: boolean;
  audioBufferSize: AudioBufferSize;
  networkProfile: NetworkProfile;
  pointerLock: boolean;
}

export const DEFAULT_VM_SETTINGS: VmSettings = {
  graphicsAcceleration: true,
  turboFps: 60,
  codec: 'jpeg',
  quality: 80,
  width: 1280,
  height: 720,
  devicePreset: 'desktop',
  webAudeerEnabled: true,
  audioBufferSize: 1024,
  networkProfile: 'fast4g',
  pointerLock: false,
};

export interface GpuInfo {
  webgl: boolean;
  version: string;
  renderer: string;
  vendor: string;
  accelerated: boolean;
}

export interface VmTelemetry {
  fps: number;
  bitrateKbps: number;
  frameLatencyMs: number;
  totalFrames: number;
  audioPackets: number;
  audioSampleRate: number;
  audioContexts: number;
  mediaElements: number;
  domNodes: number;
  jsHeapMb: number;
  httpStatus: number | null;
  remoteIp: string | null;
  gpu: GpuInfo | null;
}

export interface DnsRecordInfo {
  domain: string;
  ips: string[];
  cname: string | null;
  ttl: number | null;
  provider: string;
  resolvedAt: string;
}

export interface PageStateInfo {
  url: string;
  title: string;
  favicon: string | null;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
}

export interface QuickLaunchSite {
  id: string;
  name: string;
  domain: string;
  category: string;
  description: string;
}

export type WorkspaceTab = 'emulator' | 'lambdafiles' | 'webaudeer' | 'telemetry' | 'settings';

export type LambdaFileFolder = 'Downloads' | 'Documents' | 'Media' | 'Archives';

export interface DownloadedFileEntry {
  id: string;
  name: string;
  folder: LambdaFileFolder;
  mimeType: string;
  sizeBytes: number;
  sourceUrl: string;
  sha256: string;
  storageMode: 'firestore' | 'vm-cache';
  contentBase64: string;
  serverFileId: string;
  downloadUrl: string;
  persisted: boolean;
  createdAtMs: number;
}

export interface DownloadProgressInfo {
  guid: string;
  filename: string;
  receivedBytes: number;
  totalBytes: number;
  state: 'inProgress' | 'completed' | 'canceled';
}

export interface ContextMenuTargetInfo {
  handledByPage: boolean;
  x: number;
  y: number;
  linkHref: string | null;
  imageSrc: string | null;
  mediaSrc: string | null;
  selectionText: string;
  isEditable: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export type FileImportSource = 'system' | 'lambdafiles';

export interface FileChooserEventInfo {
  isOpen: boolean;
  isMultiple: boolean;
  targetTitle?: string;
}

export interface FileImportPayload {
  source: FileImportSource;
  fileId?: string;
  filename?: string;
  mimeType?: string;
  contentBase64?: string;
  folder?: LambdaFileFolder;
}

// WebSocket Binary Frame Tags
export const WS_FRAME_VIDEO = 0x01;
export const WS_FRAME_AUDIO = 0x02;
