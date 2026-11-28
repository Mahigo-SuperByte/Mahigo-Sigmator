import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import type { DownloadedFileEntry, LambdaFileFolder } from '../types/emulator';

const VALID_FOLDERS: LambdaFileFolder[] = ['Downloads', 'Documents', 'Media', 'Archives'];
const accountSyncInFlight = new Map<string, Promise<void>>();

function normalizeId(rawId: string): string {
  const clean = (rawId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return clean || `lf_${Date.now()}`;
}

function normalizeFolder(folder: string): LambdaFileFolder {
  return (VALID_FOLDERS as string[]).includes(folder)
    ? (folder as LambdaFileFolder)
    : 'Downloads';
}

export async function ensureZetammationsAccount(
  user: User,
  provider: 'google' | 'password'
): Promise<void> {
  if (!user.emailVerified) return;

  const existingPromise = accountSyncInFlight.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const path = `users/${user.uid}/private/account`;
  const accountRef = doc(db, 'users', user.uid, 'private', 'account');
  const displayName =
    (user.displayName || user.email?.split('@')[0] || 'Zetammations User')
      .trim()
      .slice(0, 100) || 'Zetammations User';
  const email = (user.email || 'user@zetammations.local').trim().slice(0, 254);

  const task = (async () => {
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(accountRef);
        if (!snap.exists()) {
          tx.set(accountRef, {
            uid: user.uid,
            displayName,
            email,
            provider,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(accountRef, {
            displayName,
            provider,
            updatedAt: serverTimestamp(),
          });
        }
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    } finally {
      accountSyncInFlight.delete(user.uid);
    }
  })();

  accountSyncInFlight.set(user.uid, task);
  return task;
}

export function subscribeLambdafiles(
  uid: string,
  onFiles: (files: DownloadedFileEntry[]) => void,
  onSyncError?: (message: string) => void
): Unsubscribe {
  const path = `users/${uid}/lambdafiles`;
  const q = query(collection(db, 'users', uid, 'lambdafiles'), where('ownerId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const rows: DownloadedFileEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        const createdTs = data.createdAt as Timestamp | undefined;
        const createdAtMs = createdTs?.toMillis ? createdTs.toMillis() : Date.now();
        const serverFileId = typeof data.serverFileId === 'string' ? data.serverFileId : d.id;
        return {
          id: typeof data.id === 'string' ? data.id : d.id,
          name: typeof data.name === 'string' ? data.name : 'file.bin',
          folder: normalizeFolder(String(data.folder || 'Downloads')),
          mimeType: typeof data.mimeType === 'string' ? data.mimeType : 'application/octet-stream',
          sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
          sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : '',
          sha256: typeof data.sha256 === 'string' ? data.sha256 : '',
          storageMode: data.storageMode === 'vm-cache' ? 'vm-cache' : 'firestore',
          contentBase64: typeof data.contentBase64 === 'string' ? data.contentBase64 : '',
          serverFileId,
          downloadUrl: `/api/downloads/${serverFileId}`,
          persisted: true,
          createdAtMs,
        };
      });
      rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onFiles(rows);
    },
    (error) => {
      if (onSyncError) {
        onSyncError(error.message);
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function persistLambdaFile(uid: string, file: DownloadedFileEntry): Promise<void> {
  const fileId = normalizeId(file.id);
  const path = `users/${uid}/lambdafiles/${fileId}`;
  const docRef = doc(db, 'users', uid, 'lambdafiles', fileId);

  const safeBase64 =
    file.storageMode === 'firestore' && file.contentBase64.length <= 850000
      ? file.contentBase64
      : '';
  const storageMode = safeBase64 ? 'firestore' : 'vm-cache';
  const cleanName = (file.name || 'download.bin').trim().slice(0, 255) || 'download.bin';
  const cleanFolder = normalizeFolder(file.folder);

  try {
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(docRef);
      if (!existingSnap.exists()) {
        tx.set(docRef, {
          id: fileId,
          ownerId: uid,
          name: cleanName,
          folder: cleanFolder,
          mimeType: (file.mimeType || 'application/octet-stream').slice(0, 120),
          sizeBytes: Math.max(0, Math.min(52428800, Math.trunc(file.sizeBytes || 0))),
          sourceUrl: (file.sourceUrl || '').slice(0, 2048),
          sha256: (file.sha256 || '').slice(0, 64),
          storageMode,
          contentBase64: safeBase64,
          serverFileId: (file.serverFileId || fileId).slice(0, 128),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(docRef, {
          name: cleanName,
          folder: cleanFolder,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renameLambdaFile(
  uid: string,
  fileId: string,
  nextName: string,
  nextFolder: LambdaFileFolder
): Promise<void> {
  const cleanId = normalizeId(fileId);
  const path = `users/${uid}/lambdafiles/${cleanId}`;
  const cleanName = nextName.trim().slice(0, 255);
  if (!cleanName) return;

  try {
    await updateDoc(doc(db, 'users', uid, 'lambdafiles', cleanId), {
      name: cleanName,
      folder: normalizeFolder(nextFolder),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeLambdaFile(uid: string, fileId: string): Promise<void> {
  const cleanId = normalizeId(fileId);
  const path = `users/${uid}/lambdafiles/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'lambdafiles', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerLocalSave(file: DownloadedFileEntry): void {
  if (file.contentBase64) {
    const raw = atob(file.contentBase64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: file.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  const a = document.createElement('a');
  a.href = file.downloadUrl || `/api/downloads/${file.serverFileId}`;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
