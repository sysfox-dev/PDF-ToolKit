import { useEffect, useMemo, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FileImage,
  FileText,
  FolderOpen,
  ImagePlus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { loadPdfDocument } from '@/lib/pdfjs';
import {
  extractMarkdown,
  extractText,
  inspectPdf,
  isTauriEnvironment,
  openPdfDialog,
  pickDirectoryDialog,
  saveFilesToDirectory,
  saveImageFileDialog,
  savePdfDialog,
  saveTextFileDialog,
  stitchImagesVertical,
} from '@/lib/tauri-bridge';
import { loadPdfGeometries } from '@/components/organizer/organizeUtils';
import { useAppStore } from '@/store/useAppStore';
import { formatBytes, parsePageRange } from './toolsUtils';

export type ConvertTab = 'pdf_to_images' | 'images_to_pdf' | 'pdf_to_text' | 'print';

export interface ConvertExportModalProps {
  open?: boolean;
  initialTab?: ConvertTab;
  initialTextFormat?: 'txt' | 'md';
  onClose?: () => void;
}

interface ImageQueueItem {
  id: string;
  name: string;
  bytes: Uint8Array;
  mimeType: string;
  previewUrl: string;
}

interface OverridePdfSource {
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  sizes: Array<{ width: number; height: number }>;
}

let imgSeq = 1;

const LONG_BG_PRESETS = ['#ffffff', '#f1f5f9', '#000000'] as const;

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function canvasToBytes(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number,
): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, mime, quality));
  if (!blob) throw new Error('Image encoding failed');
  return new Uint8Array(await blob.arrayBuffer());
}

async function imageBytesToPng(bytes: Uint8Array, mimeType: string): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const bitmapUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = bitmapUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0);
    return canvasToBytes(canvas, 'image/png', 1);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function ConvertExportModal({
  open = true,
  initialTab = 'pdf_to_images',
  initialTextFormat = 'txt',
  onClose,
}: ConvertExportModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openTab = useAppStore((s) => s.openTab);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [tab, setTab] = useState<ConvertTab>(initialTab);
  const [busy, setBusy] = useState(false);

  // Tab 1: PDF -> Images (supports standalone override PDF)
  const [overridePdf, setOverridePdf] = useState<OverridePdfSource | null>(null);
  const [imgExportMode, setImgExportMode] = useState<'per_page' | 'long_image'>('per_page');
  const [imgFormat, setImgFormat] = useState<'png' | 'jpeg' | 'webp'>('png');
  const [imgDpi, setImgDpi] = useState(150);
  const [imgQuality, setImgQuality] = useState(92);
  const [imgRange, setImgRange] = useState('');
  const [longGap, setLongGap] = useState(16);
  const [longBgHex, setLongBgHex] = useState<string>('#ffffff');
  const [imgProgress, setImgProgress] = useState<{ done: number; total: number } | null>(null);

  // Tab 2: Images -> PDF
  const [imageQueue, setImageQueue] = useState<ImageQueueItem[]>([]);
  const [pdfPageSize, setPdfPageSize] = useState<'a4' | 'letter' | 'fit'>('a4');
  const [pdfOrientation, setPdfOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [pdfMargin, setPdfMargin] = useState(20);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageQueueRef = useRef<ImageQueueItem[]>([]);
  imageQueueRef.current = imageQueue;

  // Tab 3: PDF -> Text / Markdown
  const [textFormat, setTextFormat] = useState<'txt' | 'md'>(initialTextFormat);
  const [textRange, setTextRange] = useState('');
  const [extractedText, setExtractedText] = useState('');

  // Tab 4: Print
  const [printDpi, setPrintDpi] = useState(150);
  const [printRange, setPrintRange] = useState('');

  useEffect(() => {
    setTab(initialTab);
    setTextFormat(initialTextFormat);
  }, [initialTab, initialTextFormat, open]);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      imageQueueRef.current.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    };
  }, []);

  if (!open) return null;

  const imageSourcePdf: OverridePdfSource | null = overridePdf
    ? overridePdf
    : activeTab
      ? {
          name: activeTab.name,
          bytes: activeTab.bytes,
          pageCount: activeTab.pageCount,
          sizes: activeTab.geometries.map((g) => ({ width: g.width, height: g.height })),
        }
      : null;

  const baseName = activeTab ? activeTab.name.replace(/\.pdf$/i, '') : 'document';
  const imgBaseName = imageSourcePdf ? imageSourcePdf.name.replace(/\.pdf$/i, '') : 'document';

  const imgTargetIndices = imageSourcePdf
    ? parsePageRange(imgRange, imageSourcePdf.pageCount)
    : [];

  const estimatedPixelInfo = useMemo(() => {
    if (!imageSourcePdf || imgTargetIndices.length === 0) return null;
    const scale = imgDpi / 72;
    let maxW = 0;
    let totalH = 0;
    for (let i = 0; i < imgTargetIndices.length; i++) {
      const idx = imgTargetIndices[i];
      const sz = imageSourcePdf.sizes[idx] ?? { width: 595.28, height: 841.89 };
      const pw = Math.max(1, Math.floor(sz.width * scale));
      const ph = Math.max(1, Math.floor(sz.height * scale));
      if (pw > maxW) maxW = pw;
      totalH += ph + (i > 0 && imgExportMode === 'long_image' ? Math.max(0, longGap) : 0);
    }
    return { width: maxW, height: totalH };
  }, [imageSourcePdf, imgTargetIndices, imgDpi, imgExportMode, longGap]);

  const loadPdfOverride = async (name: string, bytes: Uint8Array) => {
    try {
      const info = await inspectPdf(bytes);
      let sizes: Array<{ width: number; height: number }> = Array.from(
        { length: info.pageCount },
        () => ({ width: 595.28, height: 841.89 }),
      );
      try {
        const geos = await loadPdfGeometries(bytes);
        if (geos.length > 0) {
          sizes = geos.map((g) => ({ width: g.width, height: g.height }));
        }
      } catch {
        // Fallback to A4
      }
      setOverridePdf({ name, bytes, pageCount: info.pageCount, sizes });
      setImgRange('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : zh ? '无法读取 PDF' : 'Could not read PDF');
    }
  };

  const handlePickPdfForImages = async () => {
    const files = await openPdfDialog(false);
    if (files.length === 0) return;
    await loadPdfOverride(files[0].name, files[0].bytes);
  };

  const handleDropPdfForImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const pdf = Array.from(files).find(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
    );
    if (!pdf) return;
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    await loadPdfOverride(pdf.name, bytes);
  };

  const handleExportImages = async () => {
    if (!imageSourcePdf) return;
    const indices = parsePageRange(imgRange, imageSourcePdf.pageCount);
    if (indices.length === 0) return;

    const ext = imgFormat === 'jpeg' ? 'jpg' : imgFormat;
    const mime = `image/${imgFormat}` as const;
    const qualityRatio = Math.min(1, Math.max(0.1, imgQuality / 100));
    const tauriEnv = isTauriEnvironment();

    // Prompt target directory BEFORE rendering in Tauri per-page mode
    let targetDir: string | null = null;
    if (imgExportMode === 'per_page' && tauriEnv) {
      targetDir = await pickDirectoryDialog(zh ? '选择图片导出文件夹' : 'Select Image Export Folder');
      if (!targetDir) return;
    }

    setBusy(true);
    setImgProgress({ done: 0, total: indices.length });
    try {
      const doc = await loadPdfDocument(imageSourcePdf.bytes).promise;
      const scale = imgDpi / 72;

      if (imgExportMode === 'long_image') {
        const pagePngs: Uint8Array[] = [];
        for (let i = 0; i < indices.length; i++) {
          const pageIdx = indices[i];
          const page = await doc.getPage(pageIdx + 1);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.fillStyle = longBgHex;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport }).promise;
          pagePngs.push(await canvasToBytes(canvas, 'image/png', 1));
          setImgProgress({ done: i + 1, total: indices.length });
        }
        await doc.destroy();

        const stitched = await stitchImagesVertical(pagePngs, {
          format: imgFormat,
          quality: imgQuality,
          gap: Math.max(0, longGap),
          backgroundHex: longBgHex,
        });
        const saved = await saveImageFileDialog(stitched, `${imgBaseName}-long.${ext}`, ext);
        if (saved) {
          pushToast(
            'success',
            zh ? `已合成并保存长图 (${indices.length} 页)` : `Saved long image (${indices.length} pages)`,
          );
        }
      } else {
        const renderedBatch: Array<{ fileName: string; bytes: Uint8Array }> = [];
        for (let i = 0; i < indices.length; i++) {
          const pageIdx = indices[i];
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
          const fileName = `${imgBaseName}-p${pageIdx + 1}.${ext}`;
          if (tauriEnv && targetDir) {
            const bytes = await canvasToBytes(canvas, mime, qualityRatio);
            renderedBatch.push({ fileName, bytes });
          } else {
            const blob = await new Promise<Blob | null>((res) =>
              canvas.toBlob(res, mime, qualityRatio),
            );
            if (blob) downloadBlob(blob, fileName);
          }
          setImgProgress({ done: i + 1, total: indices.length });
        }
        await doc.destroy();

        if (tauriEnv && targetDir) {
          await saveFilesToDirectory(targetDir, renderedBatch);
          pushToast(
            'success',
            zh
              ? `已导出 ${renderedBatch.length} 张图片到 ${targetDir}`
              : `Exported ${renderedBatch.length} image(s) to ${targetDir}`,
          );
        } else {
          pushToast(
            'success',
            zh ? `已导出 ${indices.length} 张图片` : `Exported ${indices.length} image(s)`,
          );
        }
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Image export failed');
    } finally {
      setBusy(false);
    }
  };

  /* -------------------- Images -> PDF -------------------- */
  const handleAddImages = async (files: FileList | File[] | null) => {
    if (!files) return;
    const arr = Array.from(files).filter((f) => f.type.startsWith('image/'));
    const next: ImageQueueItem[] = [];
    for (const file of arr) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      next.push({
        id: `img-${imgSeq++}`,
        name: file.name,
        bytes,
        mimeType: file.type || 'image/png',
        previewUrl: URL.createObjectURL(file),
      });
    }
    setImageQueue((prev) => [...prev, ...next]);
  };

  const moveImage = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= imageQueue.length) return;
    setImageQueue((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const removeImage = (id: string) => {
    setImageQueue((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const buildImagesPdf = async (action: 'open' | 'download') => {
    if (imageQueue.length === 0) return;
    setBusy(true);
    try {
      const pdfDoc = await PDFDocument.create();
      for (const item of imageQueue) {
        const embedded =
          item.mimeType === 'image/png'
            ? await pdfDoc.embedPng(item.bytes)
            : item.mimeType === 'image/jpeg'
              ? await pdfDoc.embedJpg(item.bytes)
              : await pdfDoc.embedPng(await imageBytesToPng(item.bytes, item.mimeType));

        const imgW = embedded.width;
        const imgH = embedded.height;
        const margin = pdfPageSize === 'fit' ? 0 : pdfMargin;

        let pageW = imgW;
        let pageH = imgH;
        if (pdfPageSize !== 'fit') {
          const baseW = pdfPageSize === 'a4' ? 595.28 : 612;
          const baseH = pdfPageSize === 'a4' ? 841.89 : 792;
          const landscape =
            pdfOrientation === 'landscape' || (pdfOrientation === 'auto' && imgW > imgH);
          pageW = landscape ? baseH : baseW;
          pageH = landscape ? baseW : baseH;
        }

        const page = pdfDoc.addPage([pageW, pageH]);
        const availW = Math.max(10, pageW - margin * 2);
        const availH = Math.max(10, pageH - margin * 2);
        const scale = Math.min(availW / imgW, availH / imgH);
        const drawW = imgW * scale;
        const drawH = imgH * scale;
        page.drawImage(embedded, {
          x: (pageW - drawW) / 2,
          y: (pageH - drawH) / 2,
          width: drawW,
          height: drawH,
        });
      }

      const outBytes = await pdfDoc.save();
      const outName = 'images-to-pdf.pdf';
      if (action === 'open') {
        const pages = pdfDoc.getPages();
        openTab({
          id: `imgpdf-${Date.now()}`,
          name: outName,
          filePath: null,
          bytes: outBytes,
          fileSizeBytes: outBytes.byteLength,
          pageCount: pages.length,
          geometries: pages.map((p, i) => ({
            pageIndex: i,
            width: p.getWidth(),
            height: p.getHeight(),
            rotation: 0,
          })),
          outlines: [],
          metadata: { title: outName },
          encrypted: false,
          dirty: true,
          lastModified: Date.now(),
          revision: 1,
        });
        pushToast('success', zh ? '已生成 PDF 并在新标签页打开' : 'Created PDF in a new tab.');
        handleClose();
      } else {
        await savePdfDialog(outBytes, outName);
        pushToast('success', zh ? '已导出 PDF 文件' : 'Exported PDF file.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Conversion failed');
    } finally {
      setBusy(false);
    }
  };

  /* -------------------- PDF -> Text / Markdown -------------------- */
  const handleExtractText = async () => {
    if (!activeTab) return;
    setBusy(true);
    try {
      const indices = textRange.trim() ? parsePageRange(textRange, activeTab.pageCount) : undefined;
      const out =
        textFormat === 'md'
          ? await extractMarkdown(activeTab.bytes, indices)
          : await extractText(activeTab.bytes, indices);
      setExtractedText(out);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Text extraction failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyText = async () => {
    if (!extractedText) return;
    await navigator.clipboard.writeText(extractedText);
    pushToast('success', zh ? '已复制到剪贴板' : 'Copied to clipboard.');
  };

  const handleDownloadText = async () => {
    if (!extractedText) return;
    await saveTextFileDialog(extractedText, `${baseName}.${textFormat}`, textFormat);
    pushToast('success', zh ? '已保存文本文件' : 'Saved text file.');
  };

  /* -------------------- High-DPI Print -------------------- */
  const handleHighDpiPrint = async () => {
    if (!activeTab) return;
    const indices = parsePageRange(printRange, activeTab.pageCount);
    if (indices.length === 0) return;
    setBusy(true);
    try {
      const doc = await loadPdfDocument(activeTab.bytes).promise;
      const scale = printDpi / 72;
      const dataUrls: string[] = [];
      for (const idx of indices) {
        const page = await doc.getPage(idx + 1);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        dataUrls.push(canvas.toDataURL('image/png'));
      }
      await doc.destroy();

      const win = window.open('', '_blank', 'width=900,height=700');
      if (win) {
        const imgsHtml = dataUrls
          .map(
            (src) =>
              `<div style="page-break-after:always;display:flex;justify-content:center;align-items:center;"><img src="${src}" style="max-width:100%;max-height:100vh;display:block;"/></div>`,
          )
          .join('');
        win.document.write(
          `<!doctype html><html><head><title>${activeTab.name}</title><style>@page{margin:0}body{margin:0;background:#fff}</style></head><body>${imgsHtml}<script>window.onload=function(){window.print();};</script></body></html>`,
        );
        win.document.close();
      } else {
        window.print();
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Print failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '格式转换与导出中心' : 'Convert & Export Hub'}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border"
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
          <div>
            <h2 className="text-sm font-semibold">{zh ? '转换与导出中心' : 'Convert & Export Hub'}</h2>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {tab === 'pdf_to_images' && imageSourcePdf
                  ? `${imageSourcePdf.name} · ${imageSourcePdf.pageCount} ${zh ? '页' : 'pages'}`
                  : activeTab
                    ? `${activeTab.name} · ${activeTab.pageCount} ${zh ? '页' : 'pages'}`
                    : zh
                      ? '选择文件即可开始转换'
                      : 'Select files to start converting'}
            </p>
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

        {/* 4 Tabs */}
        <div className="border-b px-5 py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div
            className="grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4"
            style={{ backgroundColor: 'var(--bg-input)' }}
          >
            {([
              ['pdf_to_images', zh ? 'PDF → 图片' : 'PDF → Images', FileImage],
              ['images_to_pdf', zh ? '图片 → PDF' : 'Images → PDF', ImagePlus],
              ['pdf_to_text', zh ? '文本 / MD' : 'Text / MD', FileText],
              ['print', zh ? '高清打印' : 'Print', Printer],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor: tab === id ? 'var(--bg-surface)' : 'transparent',
                  color: tab === id ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: tab === id ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                <Icon size={13} />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex min-h-[280px] flex-1 flex-col gap-4 overflow-auto p-5">
          {/* Tab 1: PDF -> Images (standalone capable + long image stitch) */}
          {tab === 'pdf_to_images' && (
            <div
              className="flex flex-col gap-4 text-xs"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleDropPdfForImages(e.dataTransfer.files);
              }}
            >
              {/* Source PDF bar */}
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed px-3.5 py-2.5"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-default)' }}
              >
                <div className="min-w-0 flex-1">
                  {imageSourcePdf ? (
                    <div className="flex items-center gap-2">
                      <FileText size={14} style={{ color: 'var(--accent)' }} />
                      <span className="truncate font-medium">{imageSourcePdf.name}</span>
                      <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        ({imageSourcePdf.pageCount} {zh ? '页' : 'pages'})
                      </span>
                      {overridePdf && activeTab && (
                        <button
                          type="button"
                          onClick={() => setOverridePdf(null)}
                          className="text-[11px] underline"
                          style={{ color: 'var(--accent)' }}
                        >
                          {zh ? '切回当前标签' : 'Use active tab'}
                        </button>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>
                      {zh ? '拖放 PDF 文件到此处，或点击选择本地 PDF' : 'Drop a PDF file here or choose a local PDF'}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handlePickPdfForImages()}
                  className="flex items-center gap-1.5 rounded-lg border px-3 py-1 font-medium"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
                >
                  <FolderOpen size={13} />
                  {imageSourcePdf
                    ? zh
                      ? '选择其他 PDF'
                      : 'Choose Another PDF'
                    : zh
                      ? '选择 PDF'
                      : 'Choose PDF'}
                </button>
              </div>

              {imageSourcePdf && (
                <>
                  {/* Mode toggle */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                      {([
                        ['per_page', zh ? '逐页导出' : 'Per-Page'],
                        ['long_image', zh ? '合成长图' : 'Long Image'],
                      ] as const).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setImgExportMode(m)}
                          className="rounded-md px-3 py-1 font-medium"
                          style={{
                            backgroundColor: imgExportMode === m ? 'var(--bg-surface)' : 'transparent',
                            color: imgExportMode === m ? 'var(--text-primary)' : 'var(--text-muted)',
                            boxShadow: imgExportMode === m ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {estimatedPixelInfo && (
                      <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {zh
                          ? `已选 ${imgTargetIndices.length} 页 · ${
                              imgExportMode === 'long_image'
                                ? `预计长图 ${estimatedPixelInfo.width} × ${estimatedPixelInfo.height} px`
                                : `单页宽约 ${estimatedPixelInfo.width} px`
                            }`
                          : `${imgTargetIndices.length} page(s) · ${
                              imgExportMode === 'long_image'
                                ? `est. ${estimatedPixelInfo.width} × ${estimatedPixelInfo.height} px`
                                : `~${estimatedPixelInfo.width} px wide`
                            }`}
                      </span>
                    )}
                  </div>

                  {/* Format, DPI, Range */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="flex flex-col gap-1">
                      <span className="font-medium">{zh ? '输出格式' : 'Format'}</span>
                      <select
                        value={imgFormat}
                        onChange={(e) => setImgFormat(e.target.value as 'png' | 'jpeg' | 'webp')}
                        className="rounded-lg border px-2.5 py-1.5 outline-none"
                        style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                      >
                        <option value="png">PNG</option>
                        <option value="jpeg">JPG</option>
                        <option value="webp">WebP</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-medium">{zh ? '分辨率 (DPI)' : 'Resolution (DPI)'}</span>
                      <select
                        value={imgDpi}
                        onChange={(e) => setImgDpi(Number(e.target.value))}
                        className="rounded-lg border px-2.5 py-1.5 outline-none"
                        style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                      >
                        <option value={72}>72 DPI</option>
                        <option value={150}>150 DPI</option>
                        <option value={200}>200 DPI</option>
                        <option value={300}>300 DPI</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-medium">{zh ? '页码范围' : 'Page Range'}</span>
                      <input
                        type="text"
                        value={imgRange}
                        onChange={(e) => setImgRange(e.target.value)}
                        placeholder={
                          zh
                            ? `全部 (1-${imageSourcePdf.pageCount})`
                            : `All (1-${imageSourcePdf.pageCount})`
                        }
                        className="rounded-lg border px-2.5 py-1.5 outline-none"
                        style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                      />
                    </label>
                  </div>

                  {/* Quality slider & Long Image options */}
                  {(imgFormat !== 'png' || imgExportMode === 'long_image') && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {imgFormat !== 'png' && (
                        <label className="flex flex-col gap-1">
                          <span className="flex justify-between font-medium">
                            <span>{zh ? '图像质量' : 'Quality'}</span>
                            <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                              {imgQuality}%
                            </span>
                          </span>
                          <input
                            type="range"
                            min={50}
                            max={100}
                            value={imgQuality}
                            onChange={(e) => setImgQuality(Number(e.target.value))}
                            className="mt-1 accent-[var(--accent)]"
                          />
                        </label>
                      )}
                      {imgExportMode === 'long_image' && (
                        <>
                          <label className="flex flex-col gap-1">
                            <span className="font-medium">{zh ? '页间距 (px)' : 'Gap (px)'}</span>
                            <input
                              type="number"
                              min={0}
                              max={64}
                              value={longGap}
                              onChange={(e) =>
                                setLongGap(Math.max(0, Math.min(64, Number(e.target.value) || 0)))
                              }
                              className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                            />
                          </label>
                          <div className="flex flex-col gap-1">
                            <span className="font-medium">{zh ? '背景色' : 'Background'}</span>
                            <div className="flex items-center gap-2 pt-1">
                              {LONG_BG_PRESETS.map((hex) => (
                                <button
                                  key={hex}
                                  type="button"
                                  onClick={() => setLongBgHex(hex)}
                                  className="h-6 w-6 rounded-full border-2 transition-transform hover:scale-105"
                                  style={{
                                    backgroundColor: hex,
                                    borderColor:
                                      longBgHex === hex ? 'var(--accent)' : 'var(--border-default)',
                                  }}
                                  aria-label={`Background ${hex}`}
                                />
                              ))}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {imgProgress && (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-[11px] tabular-nums">
                        <span>{zh ? '导出进度' : 'Progress'}</span>
                        <span>
                          {imgProgress.done} / {imgProgress.total}
                        </span>
                      </div>
                      <div
                        className="h-2 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: 'var(--bg-input)' }}
                      >
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.round((imgProgress.done / Math.max(1, imgProgress.total)) * 100)}%`,
                            backgroundColor: 'var(--accent)',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <button
                      type="button"
                      disabled={busy || imgTargetIndices.length === 0}
                      onClick={() => void handleExportImages()}
                      className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-40"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      <Download size={14} />
                      {busy
                        ? zh
                          ? '渲染导出中…'
                          : 'Exporting…'
                        : imgExportMode === 'long_image'
                          ? zh
                            ? '合成并导出长图'
                            : 'Export Long Image'
                          : zh
                            ? '批量导出图片'
                            : 'Export Images'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Tab 2: Images -> PDF */}
          {tab === 'images_to_pdf' && (
            <div className="flex flex-col gap-3 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{zh ? '页面尺寸' : 'Page Size'}</span>
                  <select
                    value={pdfPageSize}
                    onChange={(e) => setPdfPageSize(e.target.value as 'a4' | 'letter' | 'fit')}
                    className="rounded-lg border px-2 py-1.5 outline-none"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  >
                    <option value="a4">A4</option>
                    <option value="letter">Letter</option>
                    <option value="fit">{zh ? '适应图片' : 'Fit to Image'}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{zh ? '方向' : 'Orientation'}</span>
                  <select
                    value={pdfOrientation}
                    onChange={(e) =>
                      setPdfOrientation(e.target.value as 'auto' | 'portrait' | 'landscape')
                    }
                    disabled={pdfPageSize === 'fit'}
                    className="rounded-lg border px-2 py-1.5 outline-none disabled:opacity-50"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  >
                    <option value="auto">{zh ? '自动' : 'Auto'}</option>
                    <option value="portrait">{zh ? '纵向' : 'Portrait'}</option>
                    <option value="landscape">{zh ? '横向' : 'Landscape'}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{zh ? '边距 (pt)' : 'Margin (pt)'}</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    disabled={pdfPageSize === 'fit'}
                    value={pdfMargin}
                    onChange={(e) => setPdfMargin(Number(e.target.value) || 0)}
                    className="rounded-lg border px-2 py-1.5 tabular-nums outline-none disabled:opacity-50"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  />
                </label>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                onChange={(e) => void handleAddImages(e.target.files)}
                className="hidden"
              />

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleAddImages(e.dataTransfer.files);
                }}
                className="flex items-center justify-between rounded-xl border border-dashed px-4 py-3"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-default)' }}
              >
                <span style={{ color: 'var(--text-muted)' }}>
                  {zh ? '拖放 PNG/JPG/WebP 图片到此处' : 'Drop PNG / JPG / WebP images here'}
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg border px-3 py-1 font-medium"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
                >
                  <ImagePlus size={13} />
                  {zh ? '添加图片' : 'Add Images'}
                </button>
              </div>

              {imageQueue.length > 0 && (
                <div className="flex max-h-48 flex-col gap-1.5 overflow-auto">
                  {imageQueue.map((item, idx) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2.5 rounded-lg border px-2.5 py-1.5"
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.name}
                        className="h-9 w-9 rounded border object-cover"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{item.name}</div>
                        <div className="text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {formatBytes(item.bytes.byteLength)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveImage(idx, -1)}
                        className="rounded p-1 disabled:opacity-30"
                        aria-label="Move up"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === imageQueue.length - 1}
                        onClick={() => moveImage(idx, 1)}
                        className="rounded p-1 disabled:opacity-30"
                        aria-label="Move down"
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeImage(item.id)}
                        className="rounded p-1"
                        style={{ color: 'var(--danger)' }}
                        aria-label="Remove image"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={imageQueue.length === 0 || busy}
                  onClick={() => void buildImagesPdf('open')}
                  className="flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 font-medium disabled:opacity-40"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  <FolderOpen size={13} />
                  {zh ? '生成并打开' : 'Create & Open'}
                </button>
                <button
                  type="button"
                  disabled={imageQueue.length === 0 || busy}
                  onClick={() => void buildImagesPdf('download')}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 font-medium text-white disabled:opacity-40"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <Download size={13} />
                  {zh ? '生成并下载 PDF' : 'Create & Save PDF'}
                </button>
              </div>
            </div>
          )}

          {/* Tab 3: PDF -> Text / Markdown */}
          {tab === 'pdf_to_text' &&
            (!activeTab ? (
              <div className="p-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                {zh ? '请先打开一个 PDF 文档' : 'Open a PDF document first.'}
              </div>
            ) : (
              <div className="flex flex-1 flex-col gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                    {([
                      ['txt', 'Plain Text'],
                      ['md', 'Markdown'],
                    ] as const).map(([fmt, label]) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setTextFormat(fmt)}
                        className="rounded-md px-3 py-1 font-medium"
                        style={{
                          backgroundColor: textFormat === fmt ? 'var(--bg-surface)' : 'transparent',
                          color: textFormat === fmt ? 'var(--text-primary)' : 'var(--text-muted)',
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={textRange}
                    onChange={(e) => setTextRange(e.target.value)}
                    placeholder={
                      zh ? `全部页码 (1-${activeTab.pageCount})` : `All pages (1-${activeTab.pageCount})`
                    }
                    className="w-40 rounded-lg border px-2.5 py-1 outline-none"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleExtractText()}
                    className="rounded-lg px-3.5 py-1.5 font-medium text-white disabled:opacity-40"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {busy ? (zh ? '提取中…' : 'Extracting…') : zh ? '提取内容' : 'Extract'}
                  </button>
                </div>

                <textarea
                  readOnly
                  value={extractedText}
                  placeholder={
                    zh
                      ? '点击「提取内容」预览文本或 Markdown 输出…'
                      : 'Click Extract to preview plain text or Markdown output…'
                  }
                  className="min-h-[180px] flex-1 resize-none rounded-xl border p-3 font-mono text-[11px] leading-relaxed outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={!extractedText}
                    onClick={() => void handleCopyText()}
                    className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium disabled:opacity-40"
                    style={{ borderColor: 'var(--border-default)' }}
                  >
                    <Copy size={13} />
                    {zh ? '复制' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    disabled={!extractedText}
                    onClick={() => void handleDownloadText()}
                    className="flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-medium text-white disabled:opacity-40"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    <Download size={13} />
                    {zh ? `下载 .${textFormat}` : `Download .${textFormat}`}
                  </button>
                </div>
              </div>
            ))}

          {/* Tab 4: High-DPI Print */}
          {tab === 'print' &&
            (!activeTab ? (
              <div className="p-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                {zh ? '请先打开一个 PDF 文档' : 'Open a PDF document first.'}
              </div>
            ) : (
              <div className="flex flex-col gap-4 text-xs">
                <p style={{ color: 'var(--text-secondary)' }}>
                  {zh
                    ? '通过高清 Canvas 逐页光栅化后调用系统打印对话框，确保复杂字体与图形精准输出。'
                    : 'Renders selected pages at high DPI before opening the system print dialog for crisp typography and vector fidelity.'}
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '打印分辨率' : 'Print DPI'}</span>
                    <select
                      value={printDpi}
                      onChange={(e) => setPrintDpi(Number(e.target.value))}
                      className="rounded-lg border px-2.5 py-1.5 outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    >
                      <option value={150}>150 DPI</option>
                      <option value={200}>200 DPI</option>
                      <option value={300}>300 DPI</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '页码范围' : 'Page Range'}</span>
                    <input
                      type="text"
                      value={printRange}
                      onChange={(e) => setPrintRange(e.target.value)}
                      placeholder={
                        zh ? `全部 (1-${activeTab.pageCount})` : `All (1-${activeTab.pageCount})`
                      }
                      className="rounded-lg border px-2.5 py-1.5 outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                </div>
                <div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleHighDpiPrint()}
                    className="flex items-center gap-1.5 rounded-lg px-4 py-2 font-medium text-white disabled:opacity-40"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    <Printer size={14} />
                    {busy ? (zh ? '准备打印中…' : 'Preparing Print…') : zh ? '高清打印' : 'Print Document'}
                  </button>
                </div>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
