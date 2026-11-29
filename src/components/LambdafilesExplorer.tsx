import { useMemo, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Cloud,
  Download,
  FileArchive,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  LogIn,
  LogOut,
  Pencil,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  formatFileSize,
  triggerLocalSave,
} from '../services/lambdafilesService';
import type {
  DownloadProgressInfo,
  DownloadedFileEntry,
  LambdaFileFolder,
} from '../types/emulator';

interface LambdafilesExplorerProps {
  files: DownloadedFileEntry[];
  activeTransfer: DownloadProgressInfo | null;
  authUser: User | null;
  wsConnected: boolean;
  syncError: string | null;
  onDownloadUrl: (url: string) => void;
  onRenameFile: (fileId: string, nextName: string, nextFolder: LambdaFileFolder) => void;
  onDeleteFile: (fileId: string) => void;
  onOpenImportModal?: () => void;
  onOpenAuth: () => void;
  onSignOut: () => void;
}

const FOLDERS: Array<'All' | LambdaFileFolder> = [
  'All',
  'Downloads',
  'Documents',
  'Media',
  'Archives',
];

function renderFileIcon(mimeType: string) {
  const lower = mimeType.toLowerCase();
  if (lower.startsWith('image/') || lower.startsWith('audio/') || lower.startsWith('video/')) {
    return <ImageIcon className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />;
  }
  if (lower.includes('zip') || lower.includes('tar') || lower.includes('gzip') || lower.includes('sb3')) {
    return <FileArchive className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />;
  }
  return <FileText className="w-4 h-4 text-slate-300 shrink-0" aria-hidden="true" />;
}

export function LambdafilesExplorer({
  files,
  activeTransfer,
  authUser,
  wsConnected,
  syncError,
  onDownloadUrl,
  onRenameFile,
  onDeleteFile,
  onOpenImportModal,
  onOpenAuth,
  onSignOut,
}: LambdafilesExplorerProps) {
  const [selectedFolder, setSelectedFolder] = useState<'All' | LambdaFileFolder>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [fetchUrl, setFetchUrl] = useState('');
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editFolder, setEditFolder] = useState<LambdaFileFolder>('Downloads');

  const folderCounts = useMemo(() => {
    const counts: Record<'All' | LambdaFileFolder, number> = {
      All: files.length,
      Downloads: 0,
      Documents: 0,
      Media: 0,
      Archives: 0,
    };
    for (const f of files) {
      counts[f.folder] = (counts[f.folder] || 0) + 1;
    }
    return counts;
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      if (selectedFolder !== 'All' && f.folder !== selectedFolder) return false;
      if (q && !f.name.toLowerCase().includes(q) && !f.sourceUrl.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [files, selectedFolder, searchQuery]);

  const selectedFile = useMemo(
    () => files.find((f) => f.id === selectedFileId) || filteredFiles[0] || null,
    [files, filteredFiles, selectedFileId]
  );

  const previewText = useMemo(() => {
    if (!selectedFile || !selectedFile.contentBase64) return null;
    const isTextLike =
      selectedFile.mimeType.startsWith('text/') ||
      selectedFile.mimeType.includes('json') ||
      selectedFile.mimeType.includes('svg');
    if (!isTextLike) return null;
    try {
      return atob(selectedFile.contentBase64).slice(0, 4000);
    } catch {
      return null;
    }
  }, [selectedFile]);

  const isVerifiedAccount = Boolean(authUser && authUser.emailVerified);

  const handleFetchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = fetchUrl.trim();
    if (!trimmed) return;
    onDownloadUrl(trimmed);
    setFetchUrl('');
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#090C12] p-5">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Header & Zetammations Auth Status */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-50">
              Lambdafiles Explorer
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Persistent Chromium VM file explorer powered by Zetammations authorization.
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {onOpenImportModal && (
              <button
                type="button"
                onClick={onOpenImportModal}
                aria-label="Import File to Lambdafiles"
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                <span>Import File</span>
              </button>
            )}
            {authUser ? (
              <div className="flex items-center gap-3 bg-[#10151F] border border-slate-800 rounded-md px-3.5 py-2">
                <div className="text-right">
                  <p className="text-xs font-semibold text-slate-100">
                    {authUser.displayName || authUser.email}
                  </p>
                  <p className="text-[11px] font-mono text-cyan-400">
                    {isVerifiedAccount
                      ? 'Zetammations Cloud Synced'
                      : 'Verify Email for Cloud Sync'}
                  </p>
                </div>
                {!isVerifiedAccount && (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded cursor-pointer"
                  >
                    Verify
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSignOut}
                  aria-label="Sign out of Zetammations"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-300 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 rounded transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Zetammations Sign In / Sign Up</span>
              </button>
            )}
          </div>
        </div>

        {/* Auth Notice when Guest */}
        {!isVerifiedAccount && (
          <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-3 bg-[#10151F] border border-cyan-500/30 rounded-lg px-4 py-2.5 text-xs text-slate-300">
            <div className="flex items-center gap-2.5 min-w-0">
              <Cloud className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Session downloads appear live below. Sign in or sign up with{' '}
                <strong className="text-slate-100">Zetammations (Zeta Gammations)</strong> to
                persist Lambdafiles across sessions.
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:text-cyan-200 border border-cyan-400/50 rounded-md transition-colors cursor-pointer shrink-0"
            >
              Authorize Zetammations
            </button>
          </div>
        )}

        {syncError && (
          <div
            role="alert"
            className="text-xs text-rose-300 bg-rose-950/50 border border-rose-500/40 rounded-md px-4 py-2.5"
          >
            {syncError}
          </div>
        )}

        {/* Active Transfer Progress Bar */}
        {activeTransfer && activeTransfer.state === 'inProgress' && (
          <div className="bg-[#10151F] border border-cyan-500/40 rounded-lg px-4 py-3 flex items-center justify-between gap-4 text-xs">
            <span className="font-mono text-cyan-300 truncate">
              Downloading in Chromium VM: {activeTransfer.filename}
            </span>
            <span className="font-mono tabular-nums text-slate-300 shrink-0">
              {formatFileSize(activeTransfer.receivedBytes)}
              {activeTransfer.totalBytes > 0
                ? ` / ${formatFileSize(activeTransfer.totalBytes)}`
                : ''}
            </span>
          </div>
        )}

        {/* Direct Download to Lambdafiles + Filter Bar */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <form onSubmit={handleFetchSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={fetchUrl}
              onChange={(e) => setFetchUrl(e.target.value)}
              placeholder="Save direct file URL into Lambdafiles (e.g. https://.../file.json)"
              aria-label="Direct download URL for Lambdafiles"
              className="flex-1 px-3 py-2 bg-[#10151F] border border-slate-700 rounded-md text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={!wsConnected || !fetchUrl.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-40 rounded-md transition-colors cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Fetch to Lambdafiles</span>
            </button>
          </form>

          <div className="relative flex items-center">
            <Search
              className="w-3.5 h-3.5 text-slate-500 absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter Lambdafiles by filename or origin URL..."
              aria-label="Filter Lambdafiles"
              className="w-full pl-9 pr-3 py-2 bg-[#10151F] border border-slate-800 rounded-md text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
            />
          </div>
        </div>

        {/* Explorer Grid: Folders | File List | Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Folder Tree */}
          <aside className="lg:col-span-3 bg-[#10151F] border border-slate-800 rounded-lg p-3 space-y-1 self-start">
            <p className="px-2.5 py-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-500">
              Directories
            </p>
            {FOLDERS.map((folder) => {
              const active = selectedFolder === folder;
              return (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setSelectedFolder(folder)}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-md transition-colors cursor-pointer ${
                    active
                      ? 'bg-cyan-400/15 text-cyan-300 font-semibold'
                      : 'text-slate-300 hover:bg-slate-800/70'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{folder}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-400">
                    {folderCounts[folder]}
                  </span>
                </button>
              );
            })}
          </aside>

          {/* File Listing */}
          <section className="lg:col-span-5 bg-[#10151F] border border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-200">
                {selectedFolder} ({filteredFiles.length})
              </h2>
              <span className="text-[11px] font-mono text-slate-500">VM Download Vault</span>
            </div>

            {filteredFiles.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-300">No files in {selectedFolder}</p>
                <p className="text-xs text-slate-500">
                  Trigger any download inside the Chromium Emulator, right-click a link/image and
                  choose Save to Lambdafiles, or paste a URL above.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-800/80 max-h-[460px] overflow-y-auto">
                {filteredFiles.map((file) => {
                  const isSelected = selectedFile?.id === file.id;
                  const isEditing = editingId === file.id;

                  return (
                    <li
                      key={file.id}
                      className={`px-4 py-3 transition-colors ${
                        isSelected ? 'bg-cyan-400/10' : 'hover:bg-slate-900/60'
                      }`}
                    >
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            onRenameFile(file.id, editName, editFolder);
                            setEditingId(null);
                          }}
                          className="space-y-2"
                        >
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            aria-label="Edit filename"
                            className="w-full px-2.5 py-1.5 bg-[#090C12] border border-cyan-400 rounded text-xs font-mono text-slate-100 focus:outline-none"
                          />
                          <div className="flex items-center gap-2">
                            <select
                              value={editFolder}
                              onChange={(e) => setEditFolder(e.target.value as LambdaFileFolder)}
                              aria-label="Target folder"
                              className="px-2 py-1 bg-[#090C12] border border-slate-700 rounded text-xs text-slate-200"
                            >
                              {(['Downloads', 'Documents', 'Media', 'Archives'] as LambdaFileFolder[]).map(
                                (dir) => (
                                  <option key={dir} value={dir}>
                                    {dir}
                                  </option>
                                )
                              )}
                            </select>
                            <button
                              type="submit"
                              className="px-2.5 py-1 text-xs font-semibold bg-cyan-400 text-slate-950 rounded cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="px-2.5 py-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => setSelectedFileId(file.id)}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                          >
                            {renderFileIcon(file.mimeType)}
                            <div className="min-w-0">
                              <p className="text-xs font-mono font-medium text-slate-100 truncate">
                                {file.name}
                              </p>
                              <p className="text-[11px] font-mono text-slate-400">
                                {formatFileSize(file.sizeBytes)} · {file.folder} ·{' '}
                                <span className={file.persisted ? 'text-emerald-400' : 'text-amber-400'}>
                                  {file.persisted ? 'Cloud Saved' : 'Session'}
                                </span>
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => triggerLocalSave(file)}
                              aria-label={`Download ${file.name} to local device`}
                              className="p-1.5 rounded text-cyan-400 hover:bg-slate-800 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(file.id);
                                setEditName(file.name);
                                setEditFolder(file.folder);
                              }}
                              aria-label={`Rename ${file.name}`}
                              className="p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteFile(file.id)}
                              aria-label={`Delete ${file.name}`}
                              className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Inspector & Live File Preview */}
          <section className="lg:col-span-4 bg-[#10151F] border border-slate-800 rounded-lg p-4 space-y-3 self-start">
            <h2 className="text-xs font-semibold text-slate-200">File Inspector</h2>

            {selectedFile ? (
              <div className="space-y-3">
                {selectedFile.mimeType.startsWith('image/') && selectedFile.contentBase64 && (
                  <div className="bg-[#090C12] border border-slate-800 rounded p-2 flex items-center justify-center max-h-36 overflow-hidden">
                    <img
                      src={`data:${selectedFile.mimeType};base64,${selectedFile.contentBase64}`}
                      alt={selectedFile.name}
                      className="max-h-32 object-contain"
                    />
                  </div>
                )}

                {previewText !== null && (
                  <pre className="bg-[#090C12] border border-slate-800 rounded p-2.5 text-[11px] font-mono text-slate-300 max-h-36 overflow-auto whitespace-pre-wrap break-words">
                    {previewText}
                  </pre>
                )}

                <dl className="divide-y divide-slate-800/80 text-xs">
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <dt className="text-slate-400">Filename</dt>
                    <dd className="font-mono text-slate-100 truncate max-w-[200px]">
                      {selectedFile.name}
                    </dd>
                  </div>
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <dt className="text-slate-400">Folder</dt>
                    <dd className="font-mono text-cyan-300">{selectedFile.folder}</dd>
                  </div>
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <dt className="text-slate-400">MIME Type</dt>
                    <dd className="font-mono text-slate-200">{selectedFile.mimeType}</dd>
                  </div>
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <dt className="text-slate-400">Size</dt>
                    <dd className="font-mono tabular-nums text-slate-200">
                      {formatFileSize(selectedFile.sizeBytes)}
                    </dd>
                  </div>
                  <div className="py-1.5 flex items-center justify-between gap-2">
                    <dt className="text-slate-400">Persistence</dt>
                    <dd className="font-mono text-slate-200">
                      {selectedFile.persisted ? 'Zetammations Firestore' : 'Session Buffer'}
                    </dd>
                  </div>
                  <div className="py-1.5 flex flex-col gap-0.5">
                    <dt className="text-slate-400">SHA-256</dt>
                    <dd className="font-mono text-[11px] text-slate-400 break-all">
                      {selectedFile.sha256 || '—'}
                    </dd>
                  </div>
                  <div className="py-1.5 flex flex-col gap-0.5">
                    <dt className="text-slate-400">Origin URL</dt>
                    <dd className="font-mono text-[11px] text-slate-400 break-all line-clamp-2">
                      {selectedFile.sourceUrl || 'VM Download'}
                    </dd>
                  </div>
                </dl>

                <button
                  type="button"
                  onClick={() => triggerLocalSave(selectedFile)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save to Local Computer</span>
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Select any downloaded file to inspect checksums, origin URL, preview, or export to
                your computer.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
