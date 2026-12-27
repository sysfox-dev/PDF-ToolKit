import { useCallback, useEffect, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import { PDFDocument } from 'pdf-lib';
import {
  Combine,
  Crop,
  Eraser,
  FileImage,
  FileOutput,
  FilePlus2,
  FileText,
  FileType2,
  GitCompareArrows,
  Hash,
  Lock,
  Minimize2,
  PanelTopDashed,
  ScanText,
  Scissors,
  ShieldAlert,
  Stamp,
  Tags,
  Unlock,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { generateSamplePdf, generateStressTestPdf } from '@/lib/samplePdf';
import {
  inspectPdf,
  isTauriEnvironment,
  openPdfDialog,
  pingEngine,
  reorderPages,
  rotatePages,
  savePdfDialog,
} from '@/lib/tauri-bridge';
import {
  AppShell,
  addRecentFile,
  loadRecentFiles,
  type RecentFileEntry,
} from '@/components/shell';
import {
  CropBoxModal,
  MergeStudioModal,
  PageOrganizerView,
  SplitStudioModal,
} from '@/components/organizer';
import {
  AnnotationLayer,
  AnnotationToolbar,
  AnnotationsSidebar,
  MeasurementOverlay,
  MeasurementPanel,
  SignatureModal,
  type DisplayMeasurementUnit,
} from '@/components/annotations';
import {
  EditOverlay,
  EditToolbar,
  FormDesignerPanel,
  FormOverlay,
} from '@/components/editor';
import {
  CompareView,
  CompressModal,
  ConvertExportModal,
  HeaderFooterModal,
  MetadataModal,
  OcrModal,
  RedactionModal,
  RedactionOverlay,
  SecurityModal,
  UpdateModal,
  UpdatePopup,
  WatermarkModal,
  classifyConvertibleFile,
  guessImageMimeType,
  partitionDroppedFiles,
  type PendingConvertFile,
} from '@/components/tools';
import {
  checkAppUpdate,
  downloadAppUpdate,
  formatBytesCompact,
  getUpdateSettings,
  installAppUpdateAndRestart,
  saveUpdateSettings,
  type AppSettings,
  type HostUpdateCheckResult,
} from '@/lib/updater';
import {
  BookmarkPanel,
  OutlinePanel,
  PdfViewport,
  PerfHud,
  SearchBar,
  SearchHighlightOverlay,
  TextLayer,
  ThumbnailSidebar,
  type TextSelectionPayload,
} from '@/components/viewer';
import { serializePdfDocument } from '@/engine/pdfSerializer';
import type { PageGeometry, PageRotation, PdfRect, ToolModalId } from '@/types/pdf';

async function loadDocumentTabFromBytes(
  name: string,
  bytes: Uint8Array,
  filePath: string | null,
) {
  const info = await inspectPdf(bytes);
  let geometries: PageGeometry[] = Array.from({ length: info.pageCount }, (_, i) => ({
    pageIndex: i,
    width: 595.28,
    height: 841.89,
    rotation: 0,
  }));
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    geometries = doc.getPages().map((page, pageIndex) => {
      const { width, height } = page.getSize();
      const angle = ((page.getRotation().angle % 360) + 360) % 360;
      const rotation = (angle === 90 || angle === 180 || angle === 270 ? angle : 0) as
        | 0
        | 90
        | 180
        | 270;
      return { pageIndex, width, height, rotation };
    });
  } catch {
    // Keep default A4 geometries if pdf-lib cannot parse (e.g., encrypted)
  }

  return {
    id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    filePath,
    bytes,
    fileSizeBytes: bytes.byteLength,
    pageCount: info.pageCount,
    geometries,
    outlines: [],
    metadata: {
      title: info.title,
      author: info.author,
      subject: info.subject,
      keywords: info.keywords,
      creator: info.creator,
      producer: info.producer,
      pdfVersion: info.pdfVersion,
    },
    encrypted: info.encrypted,
    dirty: false,
    lastModified: Date.now(),
    revision: 1,
  };
}

const STANDALONE_MODALS = new Set<ToolModalId>([
  'merge',
  'images_to_pdf',
  'export_images',
  'word_to_pdf',
  'files_to_pdf',
  'settings',
  'shortcuts',
]);

interface ToolCardDef {
  id: ToolModalId;
  icon: typeof Combine;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  tint: string;
}

const TOOL_GROUPS: Array<{
  titleZh: string;
  titleEn: string;
  items: ToolCardDef[];
}> = [
  {
    titleZh: '页面与版面',
    titleEn: 'Pages & Layout',
    items: [
      { id: 'merge', icon: Combine, titleZh: '合并与拼接 PDF', titleEn: 'Merge & Stitch PDF', descZh: '多文件合并、交替拼接与长页/N合1拼版', descEn: 'Combine, interleave & stitch pages or N-up', tint: '#2563eb' },
      { id: 'split', icon: Scissors, titleZh: '拆分 PDF', titleEn: 'Split PDF', descZh: '按范围、间隔、奇偶或单页拆分', descEn: 'Split by range, interval, odd/even, or page', tint: '#0891b2' },
      { id: 'crop', icon: Crop, titleZh: '裁剪页面', titleEn: 'Crop Pages', descZh: '可视化拖拽边距与尺寸预设', descEn: 'Interactive crop handles & page presets', tint: '#0284c7' },
      { id: 'watermark', icon: Stamp, titleZh: '水印工作室', titleEn: 'Watermark', descZh: '文字/图片水印、平铺与透明层', descEn: 'Text or image watermark with live preview', tint: '#d97706' },
      { id: 'header_footer', icon: PanelTopDashed, titleZh: '页眉页脚', titleEn: 'Header & Footer', descZh: '六槽位模板与动态页码日期', descEn: '6-slot templates with page & date tokens', tint: '#6366f1' },
      { id: 'bates', icon: Hash, titleZh: '贝茨编号', titleEn: 'Bates Numbering', descZh: '法律归档连续前缀编号', descEn: 'Sequential legal indexing numbers', tint: '#4f46e5' },
    ],
  },
  {
    titleZh: '安全与密文',
    titleEn: 'Security & Redaction',
    items: [
      { id: 'encrypt', icon: Lock, titleZh: '加密与权限', titleEn: 'Encrypt PDF', descZh: '设置打开密码与打印复制权限', descEn: 'Password protection & permission flags', tint: '#7c3aed' },
      { id: 'decrypt', icon: Unlock, titleZh: '解密移除密码', titleEn: 'Decrypt PDF', descZh: '验证密码后导出无加密副本', descEn: 'Unlock an encrypted PDF copy', tint: '#9333ea' },
      { id: 'sanitize', icon: Eraser, titleZh: '隐私清理', titleEn: 'Sanitize', descZh: '清除元数据、XMP、JS 与隐藏动作', descEn: 'Strip metadata, XMP, JS & hidden actions', tint: '#db2777' },
      { id: 'redact_apply', icon: ShieldAlert, titleZh: '永久涂黑', titleEn: 'Permanent Redact', descZh: '标记并不可逆销毁敏感内容', descEn: 'Permanently purge sensitive regions', tint: '#dc2626' },
    ],
  },
  {
    titleZh: '优化、对比与转换',
    titleEn: 'Optimize, Compare & Convert',
    items: [
      { id: 'compress', icon: Minimize2, titleZh: '压缩优化', titleEn: 'Compress PDF', descZh: '流压缩、图像降采样与体积对比', descEn: 'Shrink file size with live comparison', tint: '#16a34a' },
      { id: 'metadata', icon: Tags, titleZh: '元数据与属性', titleEn: 'Metadata', descZh: '查看技术参数并编辑文档信息', descEn: 'Inspect specs and edit document info', tint: '#0d9488' },
      { id: 'diff', icon: GitCompareArrows, titleZh: '文档对比', titleEn: 'Compare PDF', descZh: '同步滚动、像素热力图与文本差异', descEn: 'Side-by-side visual & text diff', tint: '#0f766e' },
      { id: 'ocr', icon: ScanText, titleZh: 'OCR 文字识别', titleEn: 'OCR Text', descZh: '按需加载本地识别引擎生成检索层', descEn: 'On-demand local recognition engine', tint: '#ea580c' },
      { id: 'export_images', icon: FileOutput, titleZh: 'PDF 转图片', titleEn: 'PDF to Images', descZh: '逐页导出 PNG/JPG/WebP 或合成长图', descEn: 'Export PNG/JPG/WebP or stitch a long image', tint: '#475569' },
      { id: 'files_to_pdf', icon: FilePlus2, titleZh: '文件转 PDF', titleEn: 'Files to PDF', descZh: 'Word / Excel / PPT / 图片 / TXT / MD / HTML / CSV 混合批转', descEn: 'Batch convert Office, images, TXT, MD, HTML & CSV', tint: '#2563eb' },
      { id: 'word_to_pdf', icon: FileType2, titleZh: 'Word 转 PDF', titleEn: 'Word to PDF', descZh: '本地 Word / WPS / LibreOffice 批量转换', descEn: 'Batch convert docx/doc/rtf/odt locally', tint: '#1d4ed8' },
      { id: 'images_to_pdf', icon: FileImage, titleZh: '图片转 PDF', titleEn: 'Images to PDF', descZh: '多图排序、边距与页面方向设置', descEn: 'Combine images into a multi-page PDF', tint: '#334155' },
      { id: 'export_text', icon: FileText, titleZh: '导出文本 / MD', titleEn: 'Export Text / MD', descZh: '提取纯文本或结构化 Markdown', descEn: 'Extract plain text or Markdown', tint: '#64748b' },
    ],
  },
];

export function App() {
  const locale = useAppStore((s) => s.locale);
  const appMode = useAppStore((s) => s.appMode);
  const activeTool = useAppStore((s) => s.activeTool);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openTab = useAppStore((s) => s.openTab);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const markTabDirty = useAppStore((s) => s.markTabDirty);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const annotationsByDoc = useAppStore((s) => s.annotationsByDoc);
  const textEditsByDoc = useAppStore((s) => s.textEditsByDoc);
  const imagesByDoc = useAppStore((s) => s.imagesByDoc);
  const linksByDoc = useAppStore((s) => s.linksByDoc);
  const formFieldsByDoc = useAppStore((s) => s.formFieldsByDoc);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const activeModal = useAppStore((s) => s.activeModal);
  const openModal = useAppStore((s) => s.openModal);
  const closeModal = useAppStore((s) => s.closeModal);
  const recordOpenTime = useAppStore((s) => s.recordOpenTime);
  const setBusyMessage = useAppStore((s) => s.setBusyMessage);
  const pushToast = useAppStore((s) => s.pushToast);

  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() => loadRecentFiles());
  const [engineLabel, setEngineLabel] = useState<string>(
    isTauriEnvironment() ? 'pdf-toolkit-rust' : 'browser-fallback',
  );
  const [appVersion, setAppVersion] = useState<string>('1.0.0');
  const [updateSettings, setUpdateSettings] = useState<AppSettings>({
    autoCheckUpdates: true,
    updateBaseUrl: '',
  });
  const [updateCheckResult, setUpdateCheckResult] = useState<HostUpdateCheckResult | null>(null);
  const [updateStatusText, setUpdateStatusText] = useState<string>('');
  const [updateBusy, setUpdateBusy] = useState<boolean>(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [updateStagedPath, setUpdateStagedPath] = useState<string | null>(null);
  const [updatePopupOpen, setUpdatePopupOpen] = useState<boolean>(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [formDesignerMode, setFormDesignerMode] = useState(false);
  const [measureScaleRatio, setMeasureScaleRatio] = useState(1);
  const [measureUnit, setMeasureUnit] = useState<DisplayMeasurementUnit>('mm');
  const [measureSnapEnabled, setMeasureSnapEnabled] = useState(true);
  const [pdfDocProxy, setPdfDocProxy] = useState<PDFDocumentProxy | null>(null);
  const [pendingSelection, setPendingSelection] = useState<{
    pageIndex: number;
    rects: PdfRect[];
  } | null>(null);
  const [pendingConvertFiles, setPendingConvertFiles] = useState<PendingConvertFile[] | undefined>(
    undefined,
  );
  const [viewportStats, setViewportStats] = useState({
    activeDomPages: 0,
    totalPages: 0,
    cacheHitRate: 0,
    cachedPages: 0,
    memoryMb: 0,
  });

  const currentPage = useAppStore((s) => s.currentPage);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const isMeasureTool =
    activeTool === 'measure_distance' ||
    activeTool === 'measure_perimeter' ||
    activeTool === 'measure_area';
  const isTextMarkupOrSelect =
    activeTool === 'select' ||
    activeTool === 'text_select' ||
    activeTool === 'highlight' ||
    activeTool === 'underline' ||
    activeTool === 'strikeout' ||
    activeTool === 'squiggly';

  useEffect(() => {
    let active = true;
    void pingEngine().then((res) => {
      if (active) {
        setEngineLabel(`${res.engine} v${res.version}`);
        setAppVersion(res.version);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const runUpdateCheck = useCallback(
    async (silent: boolean, baseUrlOverride?: string) => {
      if (!silent) {
        setUpdateStatusText(locale === 'zh-CN' ? '检查中...' : 'Checking...');
        setUpdateStagedPath(null);
        setUpdateProgress(null);
        setUpdateBusy(true);
      }
      try {
        const res = await checkAppUpdate(baseUrlOverride);
        setUpdateCheckResult(res);
        setUpdateStatusText(
          res.upToDate
            ? locale === 'zh-CN'
              ? `已是最新 v${res.currentVersion}`
              : `Up to date v${res.currentVersion}`
            : res.isDeltaPatch
              ? locale === 'zh-CN'
                ? `发现新版本 v${res.targetVersion}（增量补丁 ${formatBytesCompact(res.downloadSize)}）`
                : `New version v${res.targetVersion} (delta patch ${formatBytesCompact(res.downloadSize)})`
              : locale === 'zh-CN'
                ? `发现新版本 v${res.targetVersion}（${formatBytesCompact(res.downloadSize)}）`
                : `New version v${res.targetVersion} (${formatBytesCompact(res.downloadSize)})`,
        );
        if (!res.upToDate) {
          setUpdatePopupOpen(true);
        }
      } catch (err) {
        if (!silent) {
          const msg = err instanceof Error ? err.message : String(err);
          setUpdateStatusText(msg);
          pushToast('error', msg);
        }
      } finally {
        if (!silent) {
          setUpdateBusy(false);
        }
      }
    },
    [locale, pushToast],
  );

  // Load persisted update settings and run silent startup check after 1200ms (matches FF-PowerMeter)
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void getUpdateSettings().then((cfg) => {
      if (!active) return;
      setUpdateSettings(cfg);
      if (isTauriEnvironment() && cfg.autoCheckUpdates) {
        timer = setTimeout(() => {
          if (active) {
            void runUpdateCheck(true, cfg.updateBaseUrl);
          }
        }, 1200);
      }
    });
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDownloadUpdate = useCallback(async () => {
    if (!updateCheckResult?.shell || updateBusy) return;
    setUpdateBusy(true);
    setUpdateProgress(0);
    setUpdateStatusText(locale === 'zh-CN' ? '正在准备下载...' : 'Preparing download...');
    try {
      const staged = await downloadAppUpdate(
        updateCheckResult.shell,
        updateSettings.updateBaseUrl,
        (payload) => {
          setUpdateProgress(payload.percent);
          setUpdateStatusText(payload.message);
        },
      );
      setUpdateStagedPath(staged);
      setUpdateProgress(100);
      setUpdateStatusText(
        locale === 'zh-CN'
          ? '更新已就绪，点击「重启生效」'
          : 'Update staged. Click "Restart to Apply".',
      );
      pushToast('success', locale === 'zh-CN' ? '更新已就绪' : 'Update ready');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateProgress(null);
      setUpdateStatusText(msg);
      pushToast('error', msg);
    } finally {
      setUpdateBusy(false);
    }
  }, [locale, pushToast, updateBusy, updateCheckResult, updateSettings.updateBaseUrl]);

  const handleInstallRestart = useCallback(async () => {
    if (!updateStagedPath) return;
    try {
      await installAppUpdateAndRestart(updateStagedPath);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err));
    }
  }, [pushToast, updateStagedPath]);

  const handleSaveUpdateSettings = useCallback(async (next: AppSettings) => {
    const saved = await saveUpdateSettings(next);
    setUpdateSettings(saved);
  }, []);

  const handleResetUpdateSettings = useCallback(async () => {
    const saved = await saveUpdateSettings({
      ...updateSettings,
      updateBaseUrl: '',
    });
    setUpdateSettings(saved);
  }, [updateSettings]);

  const openBytesAsTab = useCallback(
    async (name: string, bytes: Uint8Array, filePath: string | null) => {
      const start = performance.now();
      const tab = await loadDocumentTabFromBytes(name, bytes, filePath);
      recordOpenTime(performance.now() - start);
      openTab(tab);
      const updated = addRecentFile(recentFiles, {
        id: tab.id,
        name: tab.name,
        filePath: tab.filePath,
        fileSizeBytes: tab.fileSizeBytes,
        pageCount: tab.pageCount,
        lastOpenedAt: Date.now(),
      });
      setRecentFiles(updated);
    },
    [openTab, recentFiles, recordOpenTime],
  );

  const handleOpenFile = useCallback(async () => {
    try {
      const files = await openPdfDialog(true);
      for (const file of files) {
        await openBytesAsTab(file.name, file.bytes, file.filePath);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err));
    }
  }, [openBytesAsTab, pushToast]);

  const handleDropFiles = useCallback(
    async (files: File[]) => {
      const { pdfs, convertibles, unsupported } = partitionDroppedFiles(files);
      for (const file of pdfs) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await openBytesAsTab(file.name, bytes, null);
      }
      if (convertibles.length > 0) {
        const queued: PendingConvertFile[] = [];
        for (const entry of convertibles) {
          const bytes = new Uint8Array(await entry.file.arrayBuffer());
          const kind = classifyConvertibleFile(entry.file.name) ?? entry.kind;
          queued.push({
            name: entry.file.name,
            filePath: null,
            bytes,
            mimeType:
              kind === 'image'
                ? guessImageMimeType(entry.file.name, entry.file.type || 'image/png')
                : entry.file.type || 'text/plain',
            kind,
          });
        }
        setPendingConvertFiles(queued);
        openModal('files_to_pdf');
      } else if (pdfs.length === 0 && unsupported.length > 0) {
        pushToast(
          'warning',
          locale === 'zh-CN'
            ? '未识别到支持的 PDF 或可转换文件格式。'
            : 'No supported PDF or convertible files found.',
        );
      }
    },
    [locale, openBytesAsTab, openModal, pushToast],
  );

  const handleNewBlankPdf = useCallback(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    const bytes = await doc.save();
    await openBytesAsTab('Untitled.pdf', bytes, null);
  }, [openBytesAsTab]);

  const handleOpenDemoPdf = useCallback(async () => {
    setBusyMessage(locale === 'zh-CN' ? '正在生成示例 PDF…' : 'Generating sample PDF…');
    try {
      const bytes = await generateSamplePdf();
      await openBytesAsTab('PDF-Toolkit-Sample.pdf', bytes, null);
    } finally {
      setBusyMessage(null);
    }
  }, [locale, openBytesAsTab, setBusyMessage]);

  const handleOpenStressTestPdf = useCallback(async () => {
    setBusyMessage(locale === 'zh-CN' ? '正在生成 100 页压测 PDF…' : 'Generating 100-page stress PDF…');
    try {
      const bytes = await generateStressTestPdf(100);
      await openBytesAsTab('Stress-Test-100p.pdf', bytes, null);
    } finally {
      setBusyMessage(null);
    }
  }, [locale, openBytesAsTab, setBusyMessage]);

  useEffect(() => {
    if (appMode === 'forms' && activeTab) {
      setInspectorOpen(true);
    }
  }, [activeTab, appMode, setInspectorOpen]);

  const handleSave = useCallback(
    async (flattenForms = false) => {
      if (!activeTab) return;
      try {
        const docAnnotations = annotationsByDoc[activeTab.id] ?? [];
        const docTextEdits = textEditsByDoc[activeTab.id] ?? [];
        const docImages = imagesByDoc[activeTab.id] ?? [];
        const docLinks = linksByDoc[activeTab.id] ?? [];
        const docFormFields = formFieldsByDoc[activeTab.id] ?? [];
        const hasOverlays =
          docAnnotations.length > 0 ||
          docTextEdits.length > 0 ||
          docImages.length > 0 ||
          docLinks.length > 0 ||
          docFormFields.length > 0;
        const bytesToSave = hasOverlays
          ? await serializePdfDocument(
              activeTab.bytes,
              {
                annotations: docAnnotations,
                textEdits: docTextEdits,
                images: docImages,
                links: docLinks,
                formFields: docFormFields,
              },
              { flatten: flattenForms },
            )
          : activeTab.bytes;
        const savedPath = await savePdfDialog(bytesToSave, activeTab.name, activeTab.filePath);
        if (savedPath) {
          markTabDirty(activeTab.id, false);
          pushToast(
            'success',
            locale === 'zh-CN' ? `已保存: ${activeTab.name}` : `Saved: ${activeTab.name}`,
          );
        }
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : String(err));
      }
    },
    [
      activeTab,
      annotationsByDoc,
      formFieldsByDoc,
      imagesByDoc,
      linksByDoc,
      locale,
      markTabDirty,
      pushToast,
      textEditsByDoc,
    ],
  );

  const handleOpenToolModal = useCallback(
    (modal: ToolModalId) => {
      if (!activeTab && !STANDALONE_MODALS.has(modal)) {
        pushToast(
          'info',
          locale === 'zh-CN'
            ? '请先打开一个 PDF 文档后再使用此工具。'
            : 'Please open a PDF document first to use this tool.',
        );
        return;
      }
      openModal(modal);
    },
    [activeTab, locale, openModal, pushToast],
  );

  const handleThumbRotate = useCallback(
    async (pageIndex: number, delta: 90 | -90) => {
      if (!activeTab) return;
      const nextBytes = await rotatePages(activeTab.bytes, [pageIndex], delta);
      const nextGeos = activeTab.geometries.map((g, i) =>
        i === pageIndex
          ? { ...g, rotation: ((((g.rotation + delta) % 360) + 360) % 360) as PageRotation }
          : g,
      );
      updateTabBytes(activeTab.id, nextBytes, { geometries: nextGeos, dirty: true });
    },
    [activeTab, updateTabBytes],
  );

  const handleThumbDuplicate = useCallback(
    async (pageIndex: number) => {
      if (!activeTab) return;
      const order = activeTab.geometries.map((_, i) => i);
      order.splice(pageIndex + 1, 0, pageIndex);
      const nextBytes = await reorderPages(activeTab.bytes, order);
      const nextGeos = order.map((orig, i) => ({ ...activeTab.geometries[orig], pageIndex: i }));
      updateTabBytes(activeTab.id, nextBytes, {
        pageCount: order.length,
        geometries: nextGeos,
        dirty: true,
      });
    },
    [activeTab, updateTabBytes],
  );

  const handleThumbDelete = useCallback(
    async (pageIndex: number) => {
      if (!activeTab || activeTab.pageCount <= 1) return;
      const order = activeTab.geometries.map((_, i) => i).filter((i) => i !== pageIndex);
      const nextBytes = await reorderPages(activeTab.bytes, order);
      const nextGeos = order.map((orig, i) => ({ ...activeTab.geometries[orig], pageIndex: i }));
      updateTabBytes(activeTab.id, nextBytes, {
        pageCount: order.length,
        geometries: nextGeos,
        dirty: true,
      });
    },
    [activeTab, updateTabBytes],
  );

  const handleThumbExtract = useCallback(
    async (pageIndex: number) => {
      if (!activeTab) return;
      const nextBytes = await reorderPages(activeTab.bytes, [pageIndex]);
      const base = activeTab.name.replace(/\.pdf$/i, '');
      await openBytesAsTab(`${base}-page-${pageIndex + 1}.pdf`, nextBytes, null);
    },
    [activeTab, openBytesAsTab],
  );

  const handleTextSelect = useCallback((payload: TextSelectionPayload) => {
    if (payload.rects.length > 0) {
      setPendingSelection({ pageIndex: payload.pageIndex, rects: payload.rects });
    }
  }, []);

  return (
    <>
      <AppShell
        engineLabel={engineLabel}
        appVersion={appVersion}
        updateAvailable={Boolean(updateCheckResult && !updateCheckResult.upToDate)}
        onOpenUpdateModal={() => {
          setUpdatePopupOpen(false);
          openModal('settings');
        }}
        recentFiles={recentFiles}
        onOpenFile={handleOpenFile}
        onDropFiles={handleDropFiles}
        onNewBlankPdf={handleNewBlankPdf}
        onOpenDemoPdf={handleOpenDemoPdf}
        onOpenStressTestPdf={handleOpenStressTestPdf}
        onSave={() => void handleSave(false)}
        onExport={() => void handleSave(false)}
        onOpenToolModal={handleOpenToolModal}
        onTogglePresentation={() => setPresentationMode((v) => !v)}
        floatingOverlayContent={
          <>
            {activeTab && (
              <SearchBar
                docId={activeTab.id}
                revision={activeTab.revision}
                pdfDoc={pdfDocProxy}
              />
            )}
            <PerfHud
              activeDomPages={viewportStats.activeDomPages}
              totalPages={viewportStats.totalPages}
              cacheHitRate={viewportStats.cacheHitRate}
            />
          </>
        }
        thumbnailsContent={
          activeTab ? (
            <ThumbnailSidebar
              tab={activeTab}
              pdfDoc={pdfDocProxy}
              onRotatePage={handleThumbRotate}
              onDuplicatePage={handleThumbDuplicate}
              onDeletePage={handleThumbDelete}
              onExtractPage={handleThumbExtract}
            />
          ) : undefined
        }
        outlineContent={
          activeTab ? (
            <OutlinePanel tab={activeTab} pdfDoc={pdfDocProxy} />
          ) : undefined
        }
        bookmarksContent={activeTab ? <BookmarkPanel tab={activeTab} /> : undefined}
        subToolbarContent={
          activeTab && appMode === 'annotate' ? (
            <AnnotationToolbar
              docId={activeTab.id}
              onOpenSignature={() => setSignatureModalOpen(true)}
            />
          ) : activeTab && appMode === 'edit' ? (
            <EditToolbar docId={activeTab.id} pageCount={activeTab.pageCount} />
          ) : undefined
        }
        rightInspectorTitle={
          activeTab && appMode === 'forms'
            ? locale === 'zh-CN'
              ? '表单填写与设计'
              : 'Forms & Designer'
            : activeTab && isMeasureTool
              ? locale === 'zh-CN'
                ? '测量工具'
                : 'Measurements'
              : undefined
        }
        rightInspectorContent={
          activeTab && appMode === 'forms' ? (
            <FormDesignerPanel
              docId={activeTab.id}
              documentName={activeTab.name}
              pdfBytes={activeTab.bytes}
              designerMode={formDesignerMode}
              onDesignerModeChange={setFormDesignerMode}
              onSaveForm={(flatten) => void handleSave(flatten)}
            />
          ) : activeTab && isMeasureTool ? (
            <MeasurementPanel
              docId={activeTab.id}
              scaleRatio={measureScaleRatio}
              unit={measureUnit}
              snapEnabled={measureSnapEnabled}
              onScaleRatioChange={setMeasureScaleRatio}
              onUnitChange={setMeasureUnit}
              onSnapChange={setMeasureSnapEnabled}
            />
          ) : undefined
        }
        annotationsContent={
          activeTab ? (
            <AnnotationsSidebar
              docId={activeTab.id}
              documentName={activeTab.name}
              onJumpToAnnotation={(ann) => jumpToPage(ann.pageIndex + 1)}
            />
          ) : undefined
        }
        organizerView={
          <PageOrganizerView
            onOpenCrop={() => handleOpenToolModal('crop')}
            onOpenMerge={() => handleOpenToolModal('merge')}
            onOpenSplit={() => handleOpenToolModal('split')}
          />
        }
        toolsView={
          <div
            className="h-full w-full overflow-y-auto px-6 py-6"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
            data-testid="tools-hub-view"
          >
            <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
              <div>
                <h2 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  {locale === 'zh-CN' ? 'PDF 工具箱' : 'PDF Tools'}
                </h2>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                  {locale === 'zh-CN'
                    ? '所有操作均在本地安全完成，点击任意工具开始处理当前文档。'
                    : 'All operations execute locally. Select any tool to process the active document.'}
                </p>
              </div>
              {TOOL_GROUPS.map((group) => (
                <section key={group.titleEn} className="flex flex-col gap-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                    {locale === 'zh-CN' ? group.titleZh : group.titleEn}
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {group.items.map((tool) => {
                      const Icon = tool.icon;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => handleOpenToolModal(tool.id)}
                          className="group flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all hover:shadow-sm"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                          }}
                        >
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white"
                            style={{ backgroundColor: tool.tint }}
                          >
                            <Icon size={18} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                              {locale === 'zh-CN' ? tool.titleZh : tool.titleEn}
                            </div>
                            <div className="mt-0.5 text-xs leading-snug" style={{ color: 'var(--text-muted)' }}>
                              {locale === 'zh-CN' ? tool.descZh : tool.descEn}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </div>
        }
      >
        {activeTab && (
          <PdfViewport
            tab={activeTab}
            presentationMode={presentationMode}
            onExitPresentation={() => setPresentationMode(false)}
            onPdfDocumentReady={setPdfDocProxy}
            onViewportStats={setViewportStats}
            renderTextLayer={(
              pageNumber: number,
              width: number,
              height: number,
              scale: number,
              rotation: PageRotation,
              pdfPage: PDFPageProxy | null,
            ) => (
              <TextLayer
                pageNumber={pageNumber}
                width={width}
                height={height}
                scale={scale}
                rotation={rotation}
                pdfPage={pdfPage}
                interactive={isTextMarkupOrSelect}
                onTextSelect={handleTextSelect}
              />
            )}
            renderPageOverlay={(
              pageNumber: number,
              width: number,
              height: number,
              scale: number,
              rotation: PageRotation,
            ) => (
              <>
                <SearchHighlightOverlay
                  pageIndex={pageNumber - 1}
                  width={width}
                  height={height}
                />
                <AnnotationLayer
                  docId={activeTab.id}
                  pageIndex={pageNumber - 1}
                  width={width}
                  height={height}
                  scale={scale}
                  rotation={rotation}
                  pendingSelectionRects={
                    pendingSelection?.pageIndex === pageNumber - 1
                      ? pendingSelection.rects
                      : undefined
                  }
                  onSelectionConsumed={() => setPendingSelection(null)}
                />
                <MeasurementOverlay
                  docId={activeTab.id}
                  pageIndex={pageNumber - 1}
                  width={width}
                  height={height}
                  pageWidthPt={activeTab.geometries[pageNumber - 1]?.width}
                  pageHeightPt={activeTab.geometries[pageNumber - 1]?.height}
                  scaleRatio={measureScaleRatio}
                  unit={measureUnit}
                  snapEnabled={measureSnapEnabled}
                />
                {appMode === 'edit' && (
                  <EditOverlay
                    docId={activeTab.id}
                    pageIndex={pageNumber - 1}
                    width={width}
                    height={height}
                    scale={scale}
                    pageCount={activeTab.pageCount}
                  />
                )}
                {appMode === 'forms' && (
                  <FormOverlay
                    docId={activeTab.id}
                    pageIndex={pageNumber - 1}
                    width={width}
                    height={height}
                    scale={scale}
                    designerMode={formDesignerMode}
                    onSignatureFieldClick={() => setSignatureModalOpen(true)}
                  />
                )}
                <RedactionOverlay
                  docId={activeTab.id}
                  pageIndex={pageNumber - 1}
                  width={width}
                  height={height}
                  active={activeTool === 'redact'}
                />
              </>
            )}
          />
        )}
      </AppShell>

      {activeModal === 'crop' && <CropBoxModal open onClose={closeModal} />}
      {activeModal === 'merge' && <MergeStudioModal open onClose={closeModal} />}
      {activeModal === 'split' && <SplitStudioModal open onClose={closeModal} />}
      {activeModal === 'watermark' && <WatermarkModal open onClose={closeModal} />}
      {(activeModal === 'header_footer' || activeModal === 'bates') && (
        <HeaderFooterModal
          open
          initialTab={activeModal === 'bates' ? 'bates' : 'header_footer'}
          onClose={closeModal}
        />
      )}
      {activeModal === 'redact_apply' && <RedactionModal open onClose={closeModal} />}
      {activeModal === 'compress' && <CompressModal open onClose={closeModal} />}
      {(activeModal === 'encrypt' || activeModal === 'decrypt' || activeModal === 'sanitize') && (
        <SecurityModal open initialTab={activeModal} onClose={closeModal} />
      )}
      {activeModal === 'metadata' && <MetadataModal open onClose={closeModal} />}
      {activeModal === 'diff' && <CompareView open onClose={closeModal} />}
      {activeModal === 'ocr' && <OcrModal open onClose={closeModal} />}
      {(activeModal === 'files_to_pdf' ||
        activeModal === 'images_to_pdf' ||
        activeModal === 'word_to_pdf' ||
        activeModal === 'export_text' ||
        activeModal === 'export_markdown' ||
        activeModal === 'export_images') && (
        <ConvertExportModal
          open
          initialTab={
            activeModal === 'files_to_pdf'
              ? 'files_to_pdf'
              : activeModal === 'images_to_pdf'
                ? 'images_to_pdf'
                : activeModal === 'word_to_pdf'
                  ? 'word_to_pdf'
                  : activeModal === 'export_images'
                    ? 'pdf_to_images'
                    : 'pdf_to_text'
          }
          initialTextFormat={activeModal === 'export_markdown' ? 'md' : 'txt'}
          initialFiles={activeModal === 'files_to_pdf' ? pendingConvertFiles : undefined}
          onClose={() => {
            setPendingConvertFiles(undefined);
            closeModal();
          }}
        />
      )}
      {activeModal === 'settings' && (
        <UpdateModal
          open
          onClose={closeModal}
          currentVersion={appVersion}
          settings={updateSettings}
          checkResult={updateCheckResult}
          statusText={updateStatusText}
          busy={updateBusy}
          progress={updateProgress}
          stagedPath={updateStagedPath}
          onCheckUpdate={() => void runUpdateCheck(false, updateSettings.updateBaseUrl)}
          onDownloadUpdate={() => void handleDownloadUpdate()}
          onInstallRestart={() => void handleInstallRestart()}
          onSaveSettings={handleSaveUpdateSettings}
          onResetSettings={handleResetUpdateSettings}
        />
      )}
      <UpdatePopup
        open={updatePopupOpen && activeModal !== 'settings' && Boolean(updateCheckResult && !updateCheckResult.upToDate)}
        title={
          updateCheckResult
            ? locale === 'zh-CN'
              ? `发现新版本 v${updateCheckResult.targetVersion}`
              : `New version v${updateCheckResult.targetVersion}`
            : ''
        }
        description={
          updateCheckResult
            ? updateCheckResult.isDeltaPatch
              ? locale === 'zh-CN'
                ? `增量补丁 ${formatBytesCompact(updateCheckResult.downloadSize)}，点击前往更新`
                : `Delta patch ${formatBytesCompact(updateCheckResult.downloadSize)}, click to update`
              : locale === 'zh-CN'
                ? `安装包 ${formatBytesCompact(updateCheckResult.downloadSize)}，点击前往更新`
                : `Installer ${formatBytesCompact(updateCheckResult.downloadSize)}, click to update`
            : ''
        }
        onDismiss={() => setUpdatePopupOpen(false)}
        onGoUpdate={() => {
          setUpdatePopupOpen(false);
          openModal('settings');
        }}
      />
      <SignatureModal
        open={signatureModalOpen}
        onClose={() => setSignatureModalOpen(false)}
        docId={activeTab?.id ?? null}
        pageIndex={currentPage - 1}
      />
    </>
  );
}

export default App;
