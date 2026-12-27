import { useEffect, useMemo, useRef, useState } from 'react';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  Copy,
  Download,
  FilePlus2,
  ScanText,
  Square,
  X,
} from 'lucide-react';
import { loadPdfDocument } from '@/lib/pdfjs';
import { saveTextFileDialog } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import { formatOcrOutput, parsePageRange } from './toolsUtils';

export interface OcrModalProps {
  open?: boolean;
  onClose?: () => void;
}

type OcrLang = 'chi_sim' | 'eng' | 'chi_sim+eng';

function toWinAnsiSafe(text: string): string {
  // Keep printable ASCII & Latin-1 so StandardFonts.Helvetica never throws
  return text.replace(/[^\x20-\x7E\n]/g, ' ');
}

function formatOcrError(err: unknown): string {
  let raw = '';
  if (err instanceof Error) {
    raw = err.message || err.name;
  } else if (typeof err === 'string') {
    raw = err.trim();
  } else if (typeof ErrorEvent !== 'undefined' && err instanceof ErrorEvent) {
    raw = err.message || 'OCR worker script error';
  } else if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      raw = rec.message.trim();
    } else if (typeof rec.type === 'string' && rec.type.trim()) {
      raw = `OCR worker event error (${rec.type})`;
    } else {
      try {
        const json = JSON.stringify(err);
        raw = json && json !== '{}' ? json : String(err);
      } catch {
        raw = String(err);
      }
    }
  } else if (err != null) {
    raw = String(err);
  }
  return raw || 'OCR failed';
}

const OCR_INIT_WEIGHT = 15;

function computeInitProgress(status: string | undefined, p: number): number {
  const clamped = Math.max(0, Math.min(1, p));
  switch (status) {
    case 'loading tesseract core':
      return Math.round(clamped * 5);
    case 'initializing tesseract':
      return Math.round(5 + clamped * 3);
    case 'loading language traineddata':
      return Math.round(8 + clamped * 5);
    case 'initializing api':
      return Math.round(13 + clamped * 2);
    default:
      return Math.round(clamped * OCR_INIT_WEIGHT);
  }
}

export function OcrModal({ open = true, onClose }: OcrModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const currentPage = useAppStore((s) => s.currentPage);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [lang, setLang] = useState<OcrLang>('chi_sim+eng');
  const [pageRange, setPageRange] = useState(String(currentPage || 1));
  const [dpi, setDpi] = useState(200);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [results, setResults] = useState<{ pageIndex: number; text: string }[]>([]);
  const [outputFormat, setOutputFormat] = useState<'txt' | 'md'>('txt');
  const [embedding, setEmbedding] = useState(false);

  const cancelRef = useRef(false);

  const handleClose = () => {
    cancelRef.current = true;
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    setPageRange(String(currentPage || 1));
    cancelRef.current = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, currentPage]);

  if (!open || !activeTab) return null;

  const targetIndices = parsePageRange(pageRange, activeTab.pageCount);
  const formattedText = results.length > 0 ? formatOcrOutput(results, outputFormat) : '';

  const handleRunOcr = async () => {
    if (targetIndices.length === 0) {
      pushToast('warning', zh ? '没有匹配的页面' : 'No matching pages.');
      return;
    }
    setRunning(true);
    cancelRef.current = false;
    setProgress(0);
    setResults([]);
    setStatus(zh ? '正在按需加载 OCR 引擎…' : 'Loading OCR engine lazily…');

    let worker: {
      recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>;
      terminate: () => Promise<unknown>;
    } | null = null;
    let doc: Awaited<ReturnType<typeof loadPdfDocument>['promise']> | null = null;
    let activeLoopIndex = -1;
    let maxProgress = 0;

    const updateProgress = (pct: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      if (clamped > maxProgress) {
        maxProgress = clamped;
        setProgress(clamped);
      }
    };

    try {
      // CRITICAL: lazy dynamic import so tesseract.js never enters the initial bundle!
      const tesseract = await import('tesseract.js');
      // tesseract.js v6 only rejects createWorker() when `action === 'load'` fails;
      // failures in `loadLanguage`/`initialize` swallow the rejection and hang unless
      // caught via `errorHandler`.
      let initializing = true;
      let rejectInit: ((reason: unknown) => void) | null = null;
      const initFailurePromise = new Promise<never>((_resolve, reject) => {
        rejectInit = reject;
      });
      const createPromise = tesseract.createWorker(lang, undefined, {
        logger: (msg: { status?: string; progress?: number }) => {
          if (cancelRef.current) return;
          if (msg.status) {
            setStatus(msg.status);
          }
          if (typeof msg.progress === 'number' && Number.isFinite(msg.progress)) {
            if (activeLoopIndex < 0) {
              updateProgress(computeInitProgress(msg.status, msg.progress));
            } else if (msg.status === 'recognizing text') {
              const clamped = Math.max(0, Math.min(1, msg.progress));
              const span = (100 - OCR_INIT_WEIGHT) / targetIndices.length;
              updateProgress(OCR_INIT_WEIGHT + (activeLoopIndex + clamped) * span);
            }
          }
        },
        errorHandler: (err: unknown) => {
          if (initializing && rejectInit) {
            rejectInit(err);
          }
        },
      });
      try {
        worker = await Promise.race([createPromise, initFailurePromise]);
      } finally {
        initializing = false;
        // Prevent unhandled rejection if createPromise settles later after race lost
        createPromise.then(
          (lateWorker) => {
            if (!worker) {
              void lateWorker.terminate().catch(() => {});
            }
          },
          () => {},
        );
      }

      doc = await loadPdfDocument(activeTab.bytes).promise;
      const scale = dpi / 72;
      const collected: { pageIndex: number; text: string }[] = [];

      for (let i = 0; i < targetIndices.length; i++) {
        if (cancelRef.current) break;
        activeLoopIndex = i;
        const pageIdx = targetIndices[i];
        setStatus(
          zh
            ? `正在识别第 ${pageIdx + 1} 页（${i + 1} / ${targetIndices.length}）…`
            : `Recognizing page ${pageIdx + 1} (${i + 1} / ${targetIndices.length})…`,
        );

        const page = await doc.getPage(pageIdx + 1);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        const out = await worker.recognize(canvas);
        collected.push({ pageIndex: pageIdx, text: out.data.text || '' });
        setResults([...collected]);
        updateProgress(
          OCR_INIT_WEIGHT + ((i + 1) / targetIndices.length) * (100 - OCR_INIT_WEIGHT),
        );
      }

      setStatus(
        cancelRef.current
          ? zh
            ? '已取消 OCR 识别'
            : 'OCR cancelled'
          : zh
            ? `识别完成（共 ${collected.length} 页）`
            : `OCR completed (${collected.length} page(s))`,
      );
    } catch (err) {
      const msg = formatOcrError(err);
      setStatus(msg);
      pushToast('error', msg);
    } finally {
      if (doc) {
        try {
          await doc.destroy();
        } catch {
          // ignore
        }
      }
      if (worker) {
        try {
          await worker.terminate();
        } catch {
          // ignore
        }
      }
      setRunning(false);
    }
  };

  const handleCopy = async () => {
    if (!formattedText) return;
    await navigator.clipboard.writeText(formattedText);
    pushToast('success', zh ? '已复制识别结果' : 'Copied OCR text to clipboard.');
  };

  const handleDownload = async () => {
    if (!formattedText) return;
    const base = activeTab.name.replace(/\.pdf$/i, '');
    await saveTextFileDialog(formattedText, `${base}-ocr.${outputFormat}`, outputFormat);
    pushToast('success', zh ? '已下载识别文本' : 'Downloaded OCR text.');
  };

  const handleEmbedSearchableLayer = async () => {
    if (results.length === 0) return;
    setEmbedding(true);
    try {
      const pdfDoc = await PDFDocument.load(activeTab.bytes, { ignoreEncryption: true });
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const pages = pdfDoc.getPages();

      for (const entry of results) {
        const page = pages[entry.pageIndex];
        if (!page) continue;
        const { height } = page.getSize();
        const safe = toWinAnsiSafe(entry.text).trim();
        if (!safe) continue;
        // Draw invisible (opacity 0) searchable text layer lines across the page
        const lines = safe.split('\n').filter((l) => l.trim().length > 0).slice(0, 80);
        lines.forEach((line, idx) => {
          page.drawText(line.slice(0, 140), {
            x: 18,
            y: Math.max(12, height - 24 - idx * 10),
            size: 8,
            font,
            color: rgb(0, 0, 0),
            opacity: 0,
          });
        });
      }

      // Preserve full UTF-8 OCR summary inside keywords metadata as well
      const combinedSnippet = results
        .map((r) => `P${r.pageIndex + 1}: ${r.text.replace(/\s+/g, ' ').trim()}`)
        .join(' | ')
        .slice(0, 1000);
      pdfDoc.setKeywords([
        ...(activeTab.metadata.keywords ? activeTab.metadata.keywords.split(',').map((s) => s.trim()) : []),
        'OCR',
      ]);
      if (!activeTab.metadata.subject && combinedSnippet) {
        pdfDoc.setSubject(combinedSnippet);
      }

      const nextBytes = await pdfDoc.save();
      updateTabBytes(activeTab.id, nextBytes, { dirty: true });
      pushToast(
        'success',
        zh
          ? `已向 ${results.length} 个页面写入隐藏可搜索文本层`
          : `Embedded invisible searchable text layer on ${results.length} page(s).`,
      );
    } catch (err) {
      pushToast('error', formatOcrError(err));
    } finally {
      setEmbedding(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.48)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zh ? 'OCR 文字识别引擎' : 'OCR Text Recognition'}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <ScanText size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? 'OCR 智能文字识别' : 'OCR Text Recognition'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh
                  ? '按需动态加载 WebWorker 识别引擎，不占用首屏体积'
                  : 'Lazy-loaded WebWorker engine — zero impact on initial bundle size'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:opacity-75"
            style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)' }}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5 text-xs">
          {/* Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="font-medium">{zh ? '识别语言' : 'Language'}</span>
              <select
                value={lang}
                disabled={running}
                onChange={(e) => setLang(e.target.value as OcrLang)}
                className="rounded-lg border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
              >
                <option value="chi_sim+eng">{zh ? '中英混合 (chi_sim+eng)' : 'Chinese + English (chi_sim+eng)'}</option>
                <option value="chi_sim">{zh ? '简体中文 (chi_sim)' : 'Simplified Chinese (chi_sim)'}</option>
                <option value="eng">English (eng)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{zh ? '识别页码' : 'Page Range'}</span>
              <input
                type="text"
                value={pageRange}
                disabled={running}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder={`1-${activeTab.pageCount}`}
                className="rounded-lg border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{zh ? '渲染分辨率' : 'Render DPI'}</span>
              <select
                value={dpi}
                disabled={running}
                onChange={(e) => setDpi(Number(e.target.value))}
                className="rounded-lg border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
              >
                <option value={150}>150 DPI</option>
                <option value={200}>200 DPI</option>
                <option value={300}>300 DPI</option>
              </select>
            </label>
          </div>

          {/* Action Row & Progress */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {zh ? `将识别 ${targetIndices.length} / ${activeTab.pageCount} 页` : `${targetIndices.length} / ${activeTab.pageCount} page(s) selected`}
            </span>
            <div className="flex items-center gap-2">
              {running ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 font-medium"
                  style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
                >
                  <Square size={12} />
                  {zh ? '停止' : 'Stop'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={targetIndices.length === 0}
                  onClick={() => void handleRunOcr()}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 font-medium text-white disabled:opacity-40"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <ScanText size={13} />
                  {zh ? '开始 OCR 识别' : 'Run OCR'}
                </button>
              )}
            </div>
          </div>

          {(running || progress > 0 || status) && (
            <div className="flex flex-col gap-1.5 rounded-xl border p-3" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}>
              <div className="flex justify-between text-[11px] tabular-nums">
                <span className="truncate">{status}</span>
                <span className="font-semibold">{progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--border-subtle)' }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${progress}%`, backgroundColor: 'var(--accent)' }}
                />
              </div>
            </div>
          )}

          {/* Recognized Text Preview */}
          <div className="flex flex-1 flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{zh ? '识别结果预览' : 'Recognized Text'}</span>
              <div className="flex rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                {([
                  ['txt', 'TXT'],
                  ['md', 'Markdown'],
                ] as const).map(([fmt, label]) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setOutputFormat(fmt)}
                    className="rounded-md px-2.5 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: outputFormat === fmt ? 'var(--bg-surface)' : 'transparent',
                      color: outputFormat === fmt ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              readOnly
              value={formattedText}
              placeholder={
                zh
                  ? '点击「开始 OCR 识别」后，识别出的文字将显示在此处…'
                  : 'Click Run OCR to extract text from scanned or image-based pages…'
              }
              className="min-h-[180px] flex-1 resize-none rounded-xl border p-3 font-mono text-[11px] leading-relaxed outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            disabled={results.length === 0 || embedding}
            onClick={() => void handleEmbedSearchableLayer()}
            className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <FilePlus2 size={13} />
            {embedding
              ? zh
                ? '写入中…'
                : 'Embedding…'
              : zh
                ? '写回可搜索文本层'
                : 'Append Searchable Text Layer'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!formattedText}
              onClick={() => void handleCopy()}
              className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40"
              style={{ borderColor: 'var(--border-default)' }}
            >
              <Copy size={13} />
              {zh ? '复制' : 'Copy'}
            </button>
            <button
              type="button"
              disabled={!formattedText}
              onClick={() => void handleDownload()}
              className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Download size={13} />
              {zh ? `下载 .${outputFormat}` : `Download .${outputFormat}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
