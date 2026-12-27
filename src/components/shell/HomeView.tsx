import { type DragEvent, useState } from 'react';
import {
  Clock,
  Combine,
  FileImage,
  FileOutput,
  FilePlus2,
  FileText,
  FileType2,
  FolderOpen,
  Gauge,
  GitCompareArrows,
  Minimize2,
  ScanText,
  Scissors,
  Shield,
  Sparkles,
  Stamp,
  Tags,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import { partitionDroppedFiles } from '@/components/tools/fileConvertUtils';
import type { ToolModalId } from '@/types/pdf';
import type { RecentFileEntry } from './types';
import { formatFileSize, formatRelativeTime } from './recentFiles';

export interface HomeViewProps {
  onOpenFile?: () => void;
  onDropFiles?: (files: File[]) => void;
  onNewBlankPdf?: () => void;
  onOpenDemoPdf?: () => void;
  onOpenStressTestPdf?: () => void;
  onOpenToolModal?: (modal: ToolModalId) => void;
  recentFiles: RecentFileEntry[];
  onOpenRecentFile?: (entry: RecentFileEntry) => void;
  onRemoveRecentFile?: (id: string) => void;
  onClearRecentFiles?: () => void;
}

interface QuickToolDef {
  id: ToolModalId;
  icon: typeof Combine;
  titleKey: keyof ReturnType<typeof useT>['quickTools'];
  descKey: keyof ReturnType<typeof useT>['quickTools'];
  tint: string;
}

const QUICK_TOOLS: QuickToolDef[] = [
  { id: 'merge', icon: Combine, titleKey: 'merge', descKey: 'mergeDesc', tint: '#2563eb' },
  { id: 'split', icon: Scissors, titleKey: 'split', descKey: 'splitDesc', tint: '#0891b2' },
  { id: 'compress', icon: Minimize2, titleKey: 'compress', descKey: 'compressDesc', tint: '#16a34a' },
  { id: 'encrypt', icon: Shield, titleKey: 'encrypt', descKey: 'encryptDesc', tint: '#7c3aed' },
  { id: 'watermark', icon: Stamp, titleKey: 'watermark', descKey: 'watermarkDesc', tint: '#d97706' },
  { id: 'ocr', icon: ScanText, titleKey: 'ocr', descKey: 'ocrDesc', tint: '#dc2626' },
  { id: 'diff', icon: GitCompareArrows, titleKey: 'diff', descKey: 'diffDesc', tint: '#0d9488' },
  { id: 'export_images', icon: FileOutput, titleKey: 'pdfToImages', descKey: 'pdfToImagesDesc', tint: '#0369a1' },
  { id: 'files_to_pdf', icon: FilePlus2, titleKey: 'filesToPdf', descKey: 'filesToPdfDesc', tint: '#2563eb' },
  { id: 'word_to_pdf', icon: FileType2, titleKey: 'wordToPdf', descKey: 'wordToPdfDesc', tint: '#1d4ed8' },
  { id: 'images_to_pdf', icon: FileImage, titleKey: 'imagesToPdf', descKey: 'imagesToPdfDesc', tint: '#4f46e5' },
  { id: 'export_markdown', icon: FileText, titleKey: 'exportMarkdown', descKey: 'exportMarkdownDesc', tint: '#475569' },
  { id: 'metadata', icon: Tags, titleKey: 'metadata', descKey: 'metadataDesc', tint: '#0284c7' },
];

export function HomeView({
  onOpenFile,
  onDropFiles,
  onNewBlankPdf,
  onOpenDemoPdf,
  onOpenStressTestPdf,
  onOpenToolModal,
  recentFiles,
  onOpenRecentFile,
  onRemoveRecentFile,
  onClearRecentFiles,
}: HomeViewProps) {
  const locale = useAppStore((s) => s.locale);
  const openModal = useAppStore((s) => s.openModal);
  const t = useT(locale);

  const [isDragging, setIsDragging] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
    if (dropError) setDropError(null);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    const { pdfs, convertibles } = partitionDroppedFiles(files);
    if (pdfs.length === 0 && convertibles.length === 0) {
      setDropError(t.empty.invalidFile);
      return;
    }
    setDropError(null);
    onDropFiles?.([...pdfs, ...convertibles.map((c) => c.file)]);
  };

  const triggerTool = (id: ToolModalId) => {
    if (onOpenToolModal) {
      onOpenToolModal(id);
    } else {
      openModal(id);
    }
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-y-auto px-6 py-8"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
      data-testid="home-view"
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        {/* Drop Zone Hero Card */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="flex flex-col items-center rounded-2xl border px-8 py-9 text-center transition-all"
          style={{
            backgroundColor: isDragging ? 'var(--accent-soft)' : 'var(--bg-surface)',
            borderColor: isDragging ? 'var(--accent)' : 'var(--border-subtle)',
            borderStyle: isDragging ? 'dashed' : 'solid',
            boxShadow: 'var(--shadow-page)',
          }}
          data-testid="home-dropzone"
        >
          <div
            className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl transition-transform"
            style={{
              backgroundColor: isDragging ? 'var(--accent)' : 'var(--accent-soft)',
              color: isDragging ? '#ffffff' : 'var(--accent)',
              transform: isDragging ? 'scale(1.06)' : 'scale(1)',
            }}
          >
            {isDragging ? <Upload size={22} /> : <FileText size={22} />}
          </div>

          <h1 className="mb-1.5 text-lg font-semibold tracking-tight">
            {isDragging ? t.empty.dropHint : t.empty.title}
          </h1>
          <p className="mb-6 max-w-md text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            {t.empty.subtitle}
          </p>

          {dropError && (
            <p
              className="mb-4 rounded-md px-3 py-1.5 text-xs font-medium"
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
              role="alert"
            >
              {dropError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onOpenFile}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
              data-testid="home-open-btn"
            >
              <FolderOpen size={14} />
              {t.actions.open}
            </button>
            <button
              type="button"
              onClick={onNewBlankPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
              data-testid="home-blank-btn"
            >
              <FilePlus2 size={14} />
              {t.actions.newBlank}
            </button>
            <button
              type="button"
              onClick={onOpenDemoPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
              data-testid="home-demo-btn"
            >
              <Sparkles size={14} />
              {t.actions.generateSample}
            </button>
            <button
              type="button"
              onClick={onOpenStressTestPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-secondary)',
              }}
              data-testid="home-stress-btn"
            >
              <Gauge size={14} />
              {t.actions.generateStress}
            </button>
          </div>

          <p className="mt-4 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {t.app.localPrivacy}
          </p>
        </div>

        {/* Quick Tools Grid */}
        <section className="flex flex-col gap-2.5">
          <h2 className="text-xs font-semibold tracking-tight" style={{ color: 'var(--text-secondary)' }}>
            {t.empty.quickToolsTitle}
          </h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5">
            {QUICK_TOOLS.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => triggerTool(tool.id)}
                  className="group flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    boxShadow: 'var(--shadow-xs)',
                  }}
                  data-testid={`quick-tool-${tool.id}`}
                >
                  <div
                    className="flex h-7 w-7 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: `${tool.tint}18`,
                      color: tool.tint,
                    }}
                  >
                    <Icon size={15} strokeWidth={1.9} />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium">{t.quickTools[tool.titleKey]}</div>
                    <div
                      className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {t.quickTools[tool.descKey]}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Recent Files */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h2
              className="flex items-center gap-1.5 text-xs font-semibold tracking-tight"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Clock size={13} />
              {t.empty.recentTitle}
            </h2>
            {recentFiles.length > 0 && onClearRecentFiles && (
              <button
                type="button"
                onClick={onClearRecentFiles}
                className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={{ color: 'var(--text-muted)' }}
              >
                <Trash2 size={11} />
                {t.empty.clearRecent}
              </button>
            )}
          </div>

          <div
            className="overflow-hidden rounded-xl border"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {recentFiles.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                {t.empty.recentEmpty}
              </div>
            ) : (
              <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {recentFiles.map((entry) => (
                  <li
                    key={entry.id}
                    className="group flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      <FileText size={15} />
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenRecentFile?.(entry)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-medium">{entry.name}</div>
                      <div
                        className="mt-0.5 flex items-center gap-2 text-[10.5px] tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <span>
                          {entry.pageCount} {t.status.pagesUnit}
                        </span>
                        <span>·</span>
                        <span>{formatFileSize(entry.fileSizeBytes)}</span>
                        <span>·</span>
                        <span>{formatRelativeTime(entry.lastOpenedAt, locale)}</span>
                      </div>
                    </button>
                    {onRemoveRecentFile && (
                      <button
                        type="button"
                        onClick={() => onRemoveRecentFile(entry.id)}
                        className="shell-icon-btn h-6 w-6 opacity-0 transition-opacity group-hover:opacity-100"
                        title={t.empty.removeRecent}
                        aria-label={t.empty.removeRecent}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
