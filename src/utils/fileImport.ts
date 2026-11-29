import type { DownloadedFileEntry, LambdaFileFolder } from '../types/emulator';

export function classifyLocalFolder(filename: string, mimeType: string): LambdaFileFolder {
  const lowerMime = (mimeType || '').toLowerCase();
  const lowerName = (filename || '').toLowerCase();
  const ext = lowerName.includes('.') ? lowerName.slice(lowerName.lastIndexOf('.')) : '';

  if (
    lowerMime.startsWith('image/') ||
    lowerMime.startsWith('audio/') ||
    lowerMime.startsWith('video/') ||
    ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp3', '.wav', '.ogg', '.mp4', '.webm'].includes(ext)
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
    ['.pdf', '.txt', '.md', '.csv', '.json', '.doc', '.docx', '.ts', '.js', '.html'].includes(ext)
  ) {
    return 'Documents';
  }

  return 'Downloads';
}

export async function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIndex = result.indexOf(',');
        resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
      } else {
        reject(new Error('Failed to read file as data string'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(file);
  });
}

export async function computeBufferSha256(arrayBuffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return '';
}

export function buildLocalFileEntry(params: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  contentBase64: string;
  sha256?: string;
  folder?: LambdaFileFolder;
}): DownloadedFileEntry {
  const id = `lf_sys_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const folder = params.folder || classifyLocalFolder(params.filename, params.mimeType);
  const canEmbed = params.contentBase64.length <= 800000;

  return {
    id,
    name: params.filename,
    folder,
    mimeType: params.mimeType || 'application/octet-stream',
    sizeBytes: params.sizeBytes,
    sourceUrl: 'System File Import',
    sha256: params.sha256 || '',
    storageMode: canEmbed ? 'firestore' : 'vm-cache',
    contentBase64: params.contentBase64,
    serverFileId: id,
    downloadUrl: `/api/downloads/${id}`,
    persisted: false,
    createdAtMs: Date.now(),
  };
}
