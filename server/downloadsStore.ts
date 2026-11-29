import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DownloadedFileEntry, LambdaFileFolder } from '../src/types/emulator';
import { isBlockedIp, normalizeAndValidateUrl } from './urlGuard';

export const VM_DOWNLOADS_ROOT = path.resolve(os.tmpdir(), 'sigmator-vm-downloads');
export const MAX_FIRESTORE_EMBED_BYTES = 600 * 1024; // 600 KB raw -> ~800 KB base64 (< 1MB Firestore cap)
export const MAX_DOWNLOAD_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

export interface StoredDownloadArtifact {
  id: string;
  diskPath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

const storedArtifacts = new Map<string, StoredDownloadArtifact>();

export function ensureDownloadsBaseDir(subdir?: string): string {
  fs.mkdirSync(VM_DOWNLOADS_ROOT, { recursive: true });
  if (!subdir) return VM_DOWNLOADS_ROOT;
  const safeSubdir = subdir.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'session';
  const target = path.resolve(VM_DOWNLOADS_ROOT, safeSubdir);
  if (!target.startsWith(VM_DOWNLOADS_ROOT + path.sep)) {
    throw new Error('Invalid download directory path.');
  }
  fs.mkdirSync(target, { recursive: true });
  return target;
}

export function sanitizeDownloadFilename(rawName: string): string {
  const base = path.basename((rawName || '').trim().replace(/\\/g, '/'));
  const cleaned = base
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 200);
  return cleaned || 'download.bin';
}

export function inferMimeType(filename: string, headerType?: string | null): string {
  const cleanHeader = (headerType || '').split(';')[0].trim().toLowerCase();
  if (cleanHeader && cleanHeader !== 'application/octet-stream') {
    return cleanHeader.slice(0, 120);
  }
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.svg':
      return 'image/svg+xml';
    case '.pdf':
      return 'application/pdf';
    case '.json':
      return 'application/json';
    case '.txt':
    case '.log':
    case '.md':
      return 'text/plain';
    case '.csv':
      return 'text/csv';
    case '.html':
    case '.htm':
      return 'text/html';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.ogg':
      return 'audio/ogg';
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.zip':
      return 'application/zip';
    case '.tar':
      return 'application/x-tar';
    case '.gz':
    case '.tgz':
      return 'application/gzip';
    case '.sb3':
      return 'application/x.scratch.sb3';
    default:
      return cleanHeader || 'application/octet-stream';
  }
}

export function classifyLambdaFolder(filename: string, mimeType: string): LambdaFileFolder {
  const lowerMime = mimeType.toLowerCase();
  const ext = path.extname(filename).toLowerCase();
  if (
    lowerMime.startsWith('image/') ||
    lowerMime.startsWith('audio/') ||
    lowerMime.startsWith('video/') ||
    ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp3', '.wav', '.mp4', '.webm'].includes(ext)
  ) {
    return 'Media';
  }
  if (
    lowerMime.includes('zip') ||
    lowerMime.includes('tar') ||
    lowerMime.includes('gzip') ||
    lowerMime.includes('compressed') ||
    ['.zip', '.tar', '.gz', '.tgz', '.7z', '.rar', '.sb3'].includes(ext)
  ) {
    return 'Archives';
  }
  if (
    lowerMime.startsWith('text/') ||
    lowerMime.includes('pdf') ||
    lowerMime.includes('json') ||
    ['.pdf', '.txt', '.md', '.csv', '.json', '.doc', '.docx'].includes(ext)
  ) {
    return 'Documents';
  }
  return 'Downloads';
}

export function registerCompletedDownload(params: {
  baseDir: string;
  filePath: string;
  suggestedFilename: string;
  sourceUrl: string;
  mimeTypeHeader?: string | null;
}): DownloadedFileEntry {
  const resolvedBase = path.resolve(params.baseDir);
  const resolvedFile = path.resolve(params.filePath);
  if (!resolvedFile.startsWith(resolvedBase + path.sep)) {
    throw new Error('Blocked out-of-bounds download path.');
  }

  const stat = fs.statSync(resolvedFile);
  if (stat.size > MAX_DOWNLOAD_FILE_BYTES) {
    throw new Error('Downloaded file exceeds the 25 MB safety limit.');
  }

  const bytes = fs.readFileSync(resolvedFile);
  const filename = sanitizeDownloadFilename(params.suggestedFilename);
  const mimeType = inferMimeType(filename, params.mimeTypeHeader);
  const folder = classifyLambdaFolder(filename, mimeType);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const id = `lf_${crypto.randomBytes(8).toString('hex')}`;

  const canEmbedInFirestore = bytes.length <= MAX_FIRESTORE_EMBED_BYTES;
  const contentBase64 = canEmbedInFirestore ? bytes.toString('base64') : '';

  storedArtifacts.set(id, {
    id,
    diskPath: resolvedFile,
    filename,
    mimeType,
    sizeBytes: bytes.length,
  });

  return {
    id,
    name: filename,
    folder,
    mimeType,
    sizeBytes: bytes.length,
    sourceUrl: (params.sourceUrl || '').slice(0, 2048),
    sha256,
    storageMode: canEmbedInFirestore ? 'firestore' : 'vm-cache',
    contentBase64,
    serverFileId: id,
    downloadUrl: `/api/downloads/${id}`,
    persisted: false,
    createdAtMs: Date.now(),
  };
}

export function getStoredDownloadArtifact(fileId: string): StoredDownloadArtifact | null {
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(fileId)) {
    return null;
  }
  const artifact = storedArtifacts.get(fileId);
  if (!artifact) return null;
  const resolved = path.resolve(artifact.diskPath);
  if (!resolved.startsWith(VM_DOWNLOADS_ROOT + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return artifact;
}

export async function downloadRemoteUrlToStore(
  rawUrl: string,
  suggestedName?: string,
  sessionSubdir: string = 'manual',
  refererUrl?: string
): Promise<DownloadedFileEntry> {
  const check = normalizeAndValidateUrl(rawUrl);
  if (!check.valid || !check.url || !check.hostname) {
    throw new Error(check.error || 'Invalid download URL.');
  }

  const records = await dns.lookup(check.hostname, { all: true });
  if (records.some((r) => isBlockedIp(r.address))) {
    throw new Error(`Blocked internal IP address for ${check.hostname}.`);
  }

  const headers: Record<string, string> = {
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'User-Agent':
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
  };
  if (refererUrl && /^https?:\/\//i.test(refererUrl)) {
    headers.Referer = refererUrl;
  }

  const resp = await fetch(check.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers,
  });

  if (!resp.ok) {
    throw new Error(`Remote server returned HTTP ${resp.status} while downloading.`);
  }

  // Re-validate final redirected URL host
  const finalCheck = normalizeAndValidateUrl(resp.url || check.url);
  if (!finalCheck.valid || !finalCheck.hostname) {
    throw new Error('Blocked unsafe redirect target.');
  }
  const finalDns = await dns.lookup(finalCheck.hostname, { all: true }).catch(() => []);
  if (finalDns.some((r) => isBlockedIp(r.address))) {
    throw new Error('Blocked redirect to private IP address.');
  }

  const arrayBuf = await resp.arrayBuffer();
  if (arrayBuf.byteLength > MAX_DOWNLOAD_FILE_BYTES) {
    throw new Error('Remote file exceeds 25 MB limit.');
  }

  const disposition = resp.headers.get('content-disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
  const urlBaseName = path.basename(new URL(resp.url || check.url).pathname) || 'download.bin';
  const rawFilename = suggestedName || (match ? decodeURIComponent(match[1]) : urlBaseName);
  const safeName = sanitizeDownloadFilename(rawFilename);

  const sessionDir = ensureDownloadsBaseDir(sessionSubdir);
  const diskFilename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName}`;
  const diskPath = path.resolve(sessionDir, diskFilename);
  if (!diskPath.startsWith(sessionDir + path.sep)) {
    throw new Error('Blocked unsafe download output path.');
  }

  fs.writeFileSync(diskPath, Buffer.from(arrayBuf));

  return registerCompletedDownload({
    baseDir: sessionDir,
    filePath: diskPath,
    suggestedFilename: safeName,
    sourceUrl: resp.url || check.url,
    mimeTypeHeader: resp.headers.get('content-type'),
  });
}

export function saveImportedFile(params: {
  sessionSubdir?: string;
  filename: string;
  mimeType?: string | null;
  contentBase64: string;
}): DownloadedFileEntry {
  const sessionDir = ensureDownloadsBaseDir(params.sessionSubdir || 'imports');
  const safeName = sanitizeDownloadFilename(params.filename);
  const diskFilename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName}`;
  const diskPath = path.resolve(sessionDir, diskFilename);
  if (!diskPath.startsWith(sessionDir + path.sep)) {
    throw new Error('Blocked unsafe import output path.');
  }

  const buffer = Buffer.from(params.contentBase64, 'base64');
  if (buffer.length > MAX_DOWNLOAD_FILE_BYTES) {
    throw new Error('Imported file exceeds the 25 MB safety limit.');
  }

  fs.writeFileSync(diskPath, buffer);

  return registerCompletedDownload({
    baseDir: sessionDir,
    filePath: diskPath,
    suggestedFilename: safeName,
    sourceUrl: 'System File Import',
    mimeTypeHeader: params.mimeType,
  });
}
