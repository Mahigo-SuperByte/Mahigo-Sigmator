import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  Check,
  FileArchive,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { formatFileSize } from '../services/lambdafilesService';
import type {
  DownloadedFileEntry,
  FileImportPayload,
  LambdaFileFolder,
} from '../types/emulator';
import {
  buildLocalFileEntry,
  classifyLocalFolder,
  computeBufferSha256,
  readFileAsBase64,
} from '../utils/fileImport';

interface ImportFileModalProps {
  open: boolean;
  mode: 'page-upload' | 'lambdafiles-only';
  targetTitle?: string;
  lambdafiles: DownloadedFileEntry[];
  onCancel: () => void;
  onSubmit: (payload: FileImportPayload, entry?: DownloadedFileEntry) => void;
}

function renderFileIcon(mimeType: string) {
  const lower = (mimeType || '').toLowerCase();
  if (lower.startsWith('image/') || lower.startsWith('audio/') || lower.startsWith('video/')) {
    return <ImageIcon className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />;
  }
  if (lower.includes('zip') || lower.includes('tar') || lower.includes('gzip') || lower.includes('sb3')) {
    return <FileArchive className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />;
  }
  return <FileText className="w-4 h-4 text-slate-300 shrink-0" aria-hidden="true" />;
}

export function ImportFileModal({
  open,
  mode,
  targetTitle,
  lambdafiles,
  onCancel,
  onSubmit,
}: ImportFileModalProps) {
  const [activeTab, setActiveTab] = useState<'system' | 'lambdafiles'>('system');
  const [dragActive, setDragActive] = useState(false);
  const [selectedSystemFile, setSelectedSystemFile] = useState<File | null>(null);
  const [selectedSystemBase64, setSelectedSystemBase64] = useState<string | null>(null);
  const [selectedSystemSha, setSelectedSystemSha] = useState<string>('');
  const [selectedFolder, setSelectedFolder] = useState<LambdaFileFolder>('Downloads');
  const [selectedLambdafileId, setSelectedLambdafileId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [lambdaFilterFolder, setLambdaFilterFolder] = useState<'All' | LambdaFileFolder>('All');
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedSystemFile(null);
      setSelectedSystemBase64(null);
      setSelectedSystemSha('');
      setSelectedLambdafileId(null);
      setErrorMsg(null);
      setProcessing(false);
      setDragActive(false);
    }
  }, [open]);

  const handleSystemFilePicked = async (file: File) => {
    setErrorMsg(null);
    if (file.size > 25 * 1024 * 1024) {
      setErrorMsg('Selected file exceeds the 25 MB size limit.');
      return;
    }
    setProcessing(true);
    try {
      const base64 = await readFileAsBase64(file);
      const arrayBuf = await file.arrayBuffer();
      const sha = await computeBufferSha256(arrayBuf);
      const inferred = classifyLocalFolder(file.name, file.type);
      setSelectedSystemFile(file);
      setSelectedSystemBase64(base64);
      setSelectedSystemSha(sha);
      setSelectedFolder(inferred);
    } catch {
      setErrorMsg('Failed to process file from your system.');
    } finally {
      setProcessing(false);
    }
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleSystemFilePicked(e.dataTransfer.files[0]);
    }
  };

  const filteredLambdafiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return lambdafiles.filter((f) => {
      if (lambdaFilterFolder !== 'All' && f.folder !== lambdaFilterFolder) return false;
      if (q && !f.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lambdafiles, lambdaFilterFolder, searchQuery]);

  const selectedLambdafile = useMemo(
    () => lambdafiles.find((f) => f.id === selectedLambdafileId) || null,
    [lambdafiles, selectedLambdafileId]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (activeTab === 'system') {
      if (!selectedSystemFile || !selectedSystemBase64) {
        setErrorMsg('Please select a file from your system.');
        return;
      }
      const entry = buildLocalFileEntry({
        filename: selectedSystemFile.name,
        mimeType: selectedSystemFile.type || 'application/octet-stream',
        sizeBytes: selectedSystemFile.size,
        contentBase64: selectedSystemBase64,
        sha256: selectedSystemSha,
        folder: selectedFolder,
      });

      onSubmit(
        {
          source: 'system',
          filename: selectedSystemFile.name,
          mimeType: selectedSystemFile.type || 'application/octet-stream',
          contentBase64: selectedSystemBase64,
          folder: selectedFolder,
        },
        entry
      );
      return;
    }

    if (activeTab === 'lambdafiles') {
      if (!selectedLambdafile) {
        setErrorMsg('Please choose a file from your Lambdafiles vault.');
        return;
      }

      onSubmit(
        {
          source: 'lambdafiles',
          fileId: selectedLambdafile.serverFileId || selectedLambdafile.id,
          filename: selectedLambdafile.name,
          mimeType: selectedLambdafile.mimeType,
          contentBase64: selectedLambdafile.contentBase64,
          folder: selectedLambdafile.folder,
        },
        selectedLambdafile
      );
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-file-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div className="relative w-full max-w-2xl bg-[#10151F] border border-slate-700 rounded-xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden text-slate-100 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-cyan-400/10 border border-cyan-400/30 rounded-lg text-cyan-400">
              <Upload className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="import-file-title" className="text-base font-semibold text-slate-100">
                {mode === 'page-upload'
                  ? 'Import File to Emulated Page'
                  : 'Import File into Lambdafiles'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {mode === 'page-upload'
                  ? targetTitle
                    ? `Page "${targetTitle}" requested a file upload`
                    : 'Choose a file from your local System or Lambdafiles vault'
                  : 'Add a file from your computer or choose from saved files'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Source Switcher Tabs */}
        <div className="px-6 pt-4 pb-2 border-b border-slate-800/80 flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setActiveTab('system');
              setErrorMsg(null);
            }}
            className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              activeTab === 'system'
                ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                : 'bg-[#090C12] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Choose from System</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('lambdafiles');
              setErrorMsg(null);
            }}
            className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              activeTab === 'lambdafiles'
                ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                : 'bg-[#090C12] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Choose from Lambdafiles ({lambdafiles.length})</span>
          </button>
        </div>

        {/* Content Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="p-3 bg-rose-950/60 border border-rose-500/40 rounded-lg text-xs text-rose-300"
            >
              {errorMsg}
            </div>
          )}

          {activeTab === 'system' && (
            <div className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void handleSystemFilePicked(e.target.files[0]);
                  }
                }}
              />

              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-xl transition-colors ${
                  dragActive
                    ? 'border-cyan-400 bg-cyan-950/20'
                    : selectedSystemFile
                      ? 'border-cyan-500/60 bg-[#090C12]'
                      : 'border-slate-700 hover:border-slate-600 bg-[#090C12]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Choose file from System"
                  className="w-full p-8 text-center cursor-pointer flex flex-col items-center justify-center gap-2 focus:outline-none focus:ring-2 focus:ring-cyan-400 rounded-xl"
                >
                  <div className="p-3 bg-slate-800 rounded-full text-cyan-400">
                    <Upload className="w-6 h-6" aria-hidden="true" />
                  </div>
                  {selectedSystemFile ? (
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-cyan-300">
                        {selectedSystemFile.name}
                      </p>
                      <p className="text-xs text-slate-400">
                        {formatFileSize(selectedSystemFile.size)} ·{' '}
                        {selectedSystemFile.type || 'application/octet-stream'}
                      </p>
                      <p className="text-[11px] text-cyan-400/80 pt-1">
                        Click or drag another file to replace
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-slate-200">
                        Drag and drop a file here, or{' '}
                        <span className="text-cyan-400 underline underline-offset-2">browse</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        Upload any file from your computer (Images, Audio, Documents, Archives, up to 25 MB)
                      </p>
                    </div>
                  )}
                </button>
              </div>

              {selectedSystemFile && (
                <div className="bg-[#090C12] border border-slate-800 rounded-lg p-3.5 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Assign to Lambdafiles Folder:</span>
                    <select
                      value={selectedFolder}
                      onChange={(e) => setSelectedFolder(e.target.value as LambdaFileFolder)}
                      aria-label="Destination folder"
                      className="px-2.5 py-1 bg-[#10151F] border border-slate-700 rounded text-xs text-slate-200 focus:outline-none focus:border-cyan-400"
                    >
                      {(['Downloads', 'Documents', 'Media', 'Archives'] as LambdaFileFolder[]).map(
                        (f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                  {selectedSystemSha && (
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                      <span>SHA-256 Checksum:</span>
                      <span className="truncate max-w-[260px]">{selectedSystemSha}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'lambdafiles' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search saved Lambdafiles..."
                    aria-label="Search Lambdafiles"
                    className="w-full pl-8 pr-3 py-1.5 bg-[#090C12] border border-slate-700 rounded-md text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
                  />
                </div>
                <div className="flex items-center gap-1">
                  {(['All', 'Downloads', 'Documents', 'Media', 'Archives'] as const).map(
                    (folder) => (
                      <button
                        key={folder}
                        type="button"
                        onClick={() => setLambdaFilterFolder(folder)}
                        className={`px-2 py-1 text-[11px] rounded transition-colors cursor-pointer ${
                          lambdaFilterFolder === folder
                            ? 'bg-cyan-400/20 text-cyan-300 font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {folder}
                      </button>
                    )
                  )}
                </div>
              </div>

              {filteredLambdafiles.length === 0 ? (
                <div className="p-8 text-center bg-[#090C12] border border-slate-800 rounded-lg space-y-2">
                  <FolderOpen className="w-6 h-6 text-slate-500 mx-auto" />
                  <p className="text-xs text-slate-400">No files found in Lambdafiles.</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('system')}
                    className="text-xs text-cyan-400 hover:underline cursor-pointer"
                  >
                    Switch to &ldquo;Choose from System&rdquo; to import from your computer
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-slate-800 max-h-64 overflow-y-auto bg-[#090C12] border border-slate-800 rounded-lg">
                  {filteredLambdafiles.map((file) => {
                    const isSelected = selectedLambdafileId === file.id;
                    return (
                      <li key={file.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedLambdafileId(file.id)}
                          className={`w-full flex items-center justify-between p-3 text-left transition-colors cursor-pointer ${
                            isSelected ? 'bg-cyan-400/15' : 'hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {renderFileIcon(file.mimeType)}
                            <div className="min-w-0">
                              <p
                                className={`text-xs font-mono truncate ${
                                  isSelected ? 'text-cyan-300 font-semibold' : 'text-slate-100'
                                }`}
                              >
                                {file.name}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {formatFileSize(file.sizeBytes)} · {file.folder}
                              </p>
                            </div>
                          </div>
                          {isSelected && (
                            <Check className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
            <span className="text-xs text-slate-400">
              {activeTab === 'system'
                ? selectedSystemFile
                  ? `${selectedSystemFile.name} ready`
                  : 'Select a file above'
                : selectedLambdafile
                  ? `${selectedLambdafile.name} selected`
                  : 'Select a Lambdafile above'}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={
                  processing ||
                  (activeTab === 'system' ? !selectedSystemFile : !selectedLambdafile)
                }
                className="px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
              >
                {mode === 'page-upload' ? 'Import to Website' : 'Import to Lambdafiles'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
