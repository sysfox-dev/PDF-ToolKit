import { useCallback, useEffect, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import { useAppStore } from '@/store/useAppStore';
import { generateSamplePdf, generateStressTestPdf } from '@/lib/samplePdf';
import {
  inspectPdf,
  isTauriEnvironment,
  openPdfDialog,
  pingEngine,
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
  CompressModal,
  ConvertExportModal,
  HeaderFooterModal,
  MetadataModal,
  RedactionModal,
  RedactionOverlay,
  SecurityModal,
  WatermarkModal,
} from '@/components/tools';
import { PdfViewport, PerfHud } from '@/components/viewer';
import { serializePdfDocument } from '@/engine/pdfSerializer';
import type { PageGeometry, PageRotation, ToolModalId } from '@/types/pdf';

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

export function App() {
  const locale = useAppStore((s) => s.locale);
  const appMode = useAppStore((s) => s.appMode);
  const activeTool = useAppStore((s) => s.activeTool);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openTab = useAppStore((s) => s.openTab);
  const markTabDirty = useAppStore((s) => s.markTabDirty);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const annotationsByDoc = useAppStore((s) => s.annotationsByDoc);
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
  const [presentationMode, setPresentationMode] = useState(false);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [measureScaleRatio, setMeasureScaleRatio] = useState(1);
  const [measureUnit, setMeasureUnit] = useState<DisplayMeasurementUnit>('mm');
  const [measureSnapEnabled, setMeasureSnapEnabled] = useState(true);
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

  useEffect(() => {
    let active = true;
    void pingEngine().then((res) => {
      if (active) setEngineLabel(`${res.engine} v${res.version}`);
    });
    return () => {
      active = false;
    };
  }, []);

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
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await openBytesAsTab(file.name, bytes, null);
      }
    },
    [openBytesAsTab],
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

  const handleSave = useCallback(async () => {
    if (!activeTab) return;
    try {
      const docAnnotations = annotationsByDoc[activeTab.id] ?? [];
      const bytesToSave =
        docAnnotations.length > 0
          ? await serializePdfDocument(activeTab.bytes, { annotations: docAnnotations })
          : activeTab.bytes;
      const savedPath = await savePdfDialog(bytesToSave, activeTab.name, activeTab.filePath);
      if (savedPath) {
        markTabDirty(activeTab.id, false);
        pushToast('success', locale === 'zh-CN' ? `已保存: ${activeTab.name}` : `Saved: ${activeTab.name}`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err));
    }
  }, [activeTab, annotationsByDoc, locale, markTabDirty, pushToast]);

  const handleOpenToolModal = useCallback(
    (modal: ToolModalId) => {
      openModal(modal);
    },
    [openModal],
  );

  return (
    <>
      <AppShell
        engineLabel={engineLabel}
        recentFiles={recentFiles}
        onOpenFile={handleOpenFile}
        onDropFiles={handleDropFiles}
        onNewBlankPdf={handleNewBlankPdf}
        onOpenDemoPdf={handleOpenDemoPdf}
        onOpenStressTestPdf={handleOpenStressTestPdf}
        onSave={handleSave}
        onExport={handleSave}
        onOpenToolModal={handleOpenToolModal}
        onTogglePresentation={() => setPresentationMode((v) => !v)}
        floatingOverlayContent={
          <PerfHud
            activeDomPages={viewportStats.activeDomPages}
            totalPages={viewportStats.totalPages}
            cacheHitRate={viewportStats.cacheHitRate}
          />
        }
        subToolbarContent={
          activeTab && appMode === 'annotate' ? (
            <AnnotationToolbar
              docId={activeTab.id}
              onOpenSignature={() => setSignatureModalOpen(true)}
            />
          ) : undefined
        }
        rightInspectorTitle={
          activeTab && isMeasureTool
            ? locale === 'zh-CN'
              ? '测量工具'
              : 'Measurements'
            : undefined
        }
        rightInspectorContent={
          activeTab && isMeasureTool ? (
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
            onOpenCrop={() => openModal('crop')}
            onOpenMerge={() => openModal('merge')}
            onOpenSplit={() => openModal('split')}
          />
        }
      >
        {activeTab && (
          <PdfViewport
            tab={activeTab}
            presentationMode={presentationMode}
            onExitPresentation={() => setPresentationMode(false)}
            onViewportStats={setViewportStats}
            renderPageOverlay={(
              pageNumber: number,
              width: number,
              height: number,
              scale: number,
              rotation: PageRotation,
            ) => (
              <>
                <AnnotationLayer
                  docId={activeTab.id}
                  pageIndex={pageNumber - 1}
                  width={width}
                  height={height}
                  scale={scale}
                  rotation={rotation}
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
      {(activeModal === 'images_to_pdf' ||
        activeModal === 'export_text' ||
        activeModal === 'export_markdown' ||
        activeModal === 'export_images') && (
        <ConvertExportModal
          open
          initialTab={
            activeModal === 'images_to_pdf'
              ? 'images_to_pdf'
              : activeModal === 'export_images'
                ? 'pdf_to_images'
                : 'pdf_to_text'
          }
          initialTextFormat={activeModal === 'export_markdown' ? 'md' : 'txt'}
          onClose={closeModal}
        />
      )}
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
