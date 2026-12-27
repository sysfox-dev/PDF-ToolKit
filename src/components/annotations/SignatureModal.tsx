import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Eraser, PenTool, RotateCw, Trash2, Type, Upload, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { SignatureAnnotation } from '@/types/pdf';
import { createAnnotationId } from './annotationUtils';
import {
  loadSignatureLibrary,
  processUploadedSignatureDataUrl,
  renderTypedSignatureToDataUrl,
  rotateSignatureDataUrl,
  saveSignatureLibrary,
  SIGNATURE_COLOR_PRESETS,
  SIGNATURE_FONT_STYLES,
  type SavedSignatureItem,
} from './signatureUtils';

export interface SignatureModalProps {
  open: boolean;
  onClose: () => void;
  docId: string | null;
  pageIndex?: number;
  author?: string;
  onPlaceSignature?: (dataUrl: string, kind: 'draw' | 'type' | 'image') => void;
}

type SignatureTab = 'draw' | 'type' | 'upload';

export const SignatureModal: React.FC<SignatureModalProps> = ({
  open,
  onClose,
  docId,
  pageIndex,
  author = 'User',
  onPlaceSignature,
}) => {
  const locale = useAppStore((s) => s.locale);
  const currentPage = useAppStore((s) => s.currentPage);
  const addAnnotation = useAppStore((s) => s.addAnnotation);
  const addSavedSignature = useAppStore((s) => s.addSavedSignature);

  const [tab, setTab] = useState<SignatureTab>('draw');
  const [penColor, setPenColor] = useState(SIGNATURE_COLOR_PRESETS[0]);
  const [penWidth, setPenWidth] = useState(3);
  const [hasDrawing, setHasDrawing] = useState(false);

  const [typedText, setTypedText] = useState('');
  const [selectedFontId, setSelectedFontId] = useState(SIGNATURE_FONT_STYLES[0].id);

  const [uploadRawUrl, setUploadRawUrl] = useState<string | null>(null);
  const [uploadProcessedUrl, setUploadProcessedUrl] = useState<string | null>(null);
  const [removeWhiteBg, setRemoveWhiteBg] = useState(true);
  const [whiteThreshold, setWhiteThreshold] = useState(230);
  const [uploadRotation, setUploadRotation] = useState(0);

  const [library, setLibrary] = useState<SavedSignatureItem[]>(() => loadSignatureLibrary());
  const [saveToLibrary, setSaveToLibrary] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setLibrary(loadSignatureLibrary());
    }
  }, [open]);

  // Process uploaded image whenever settings change
  useEffect(() => {
    if (!uploadRawUrl) {
      setUploadProcessedUrl(null);
      return;
    }
    let cancelled = false;
    processUploadedSignatureDataUrl(uploadRawUrl, {
      removeWhiteBg,
      whiteThreshold,
      autoCrop: true,
      rotationDeg: uploadRotation,
    })
      .then((url) => {
        if (!cancelled) setUploadProcessedUrl(url);
      })
      .catch(() => {
        if (!cancelled) setUploadProcessedUrl(uploadRawUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [uploadRawUrl, removeWhiteBg, whiteThreshold, uploadRotation]);

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawing(false);
    lastPointRef.current = null;
  }, []);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
      t: performance.now(),
    };
  };

  const handleDrawStart = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPointRef.current = pt;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = penColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, penWidth * 0.5, 0, Math.PI * 2);
      ctx.fill();
      setHasDrawing(true);
    }
  };

  const handleDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !canvasRef.current || !lastPointRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    const prev = lastPointRef.current;

    // Velocity-sensitive pressure feel
    const dt = Math.max(1, pt.t - prev.t);
    const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
    const velocity = dist / dt;
    const pressure = Math.max(0.45, Math.min(1.35, 1.25 - velocity * 0.45));
    const strokeW = penWidth * pressure;

    const midX = (prev.x + pt.x) / 2;
    const midY = (prev.y + pt.y) / 2;
    ctx.strokeStyle = penColor;
    ctx.lineWidth = strokeW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    ctx.stroke();

    lastPointRef.current = pt;
    setHasDrawing(true);
  };

  const handleDrawEnd = () => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadRawUrl(reader.result);
        setUploadRotation(0);
      }
    };
    reader.readAsDataURL(file);
  };

  const placeOnDocument = (dataUrl: string, kind: 'draw' | 'type' | 'image') => {
    if (onPlaceSignature) {
      onPlaceSignature(dataUrl, kind);
    } else if (docId) {
      const targetPage = pageIndex ?? Math.max(0, currentPage - 1);
      const now = Date.now();
      const annot: SignatureAnnotation = {
        id: createAnnotationId('sig'),
        type: 'signature',
        pageIndex: targetPage,
        author,
        color: penColor,
        opacity: 1,
        dataUrl,
        signatureKind: kind,
        rect: { x: 0.56, y: 0.72, width: 0.28, height: 0.1 },
        createdAt: now,
        updatedAt: now,
      };
      addAnnotation(docId, annot);
    }

    if (saveToLibrary) {
      const exists = library.some((item) => item.dataUrl === dataUrl);
      if (!exists) {
        const next: SavedSignatureItem[] = [
          {
            id: createAnnotationId('siglib'),
            dataUrl,
            kind,
            createdAt: Date.now(),
          },
          ...library,
        ].slice(0, 12);
        setLibrary(next);
        saveSignatureLibrary(next);
        addSavedSignature(dataUrl);
      }
    }

    onClose();
  };

  const handleConfirm = () => {
    if (tab === 'draw') {
      const canvas = canvasRef.current;
      if (!canvas || !hasDrawing) return;
      placeOnDocument(canvas.toDataURL('image/png'), 'draw');
    } else if (tab === 'type') {
      const style =
        SIGNATURE_FONT_STYLES.find((s) => s.id === selectedFontId) ?? SIGNATURE_FONT_STYLES[0];
      const url = renderTypedSignatureToDataUrl(typedText, style, penColor);
      if (url) placeOnDocument(url, 'type');
    } else if (tab === 'upload' && uploadProcessedUrl) {
      placeOnDocument(uploadProcessedUrl, 'image');
    }
  };

  const handleDeleteSaved = (id: string) => {
    const next = library.filter((item) => item.id !== id);
    setLibrary(next);
    saveSignatureLibrary(next);
  };

  const handleRotateLibraryItem = async (item: SavedSignatureItem) => {
    try {
      const rotated = await rotateSignatureDataUrl(item.dataUrl, 90);
      const next = library.map((x) => (x.id === item.id ? { ...x, dataUrl: rotated } : x));
      setLibrary(next);
      saveSignatureLibrary(next);
    } catch {
      // ignore
    }
  };

  if (!open) return null;

  const canConfirm =
    (tab === 'draw' && hasDrawing) ||
    (tab === 'type' && typedText.trim().length > 0) ||
    (tab === 'upload' && Boolean(uploadProcessedUrl));

  const tabBtnStyle = (active: boolean): React.CSSProperties => ({
    flex: 1,
    height: 34,
    border: 'none',
    borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent',
    background: active ? 'var(--accent-soft)' : 'transparent',
    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
    fontWeight: active ? 600 : 500,
    fontSize: 12,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    cursor: 'pointer',
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={locale === 'zh-CN' ? '创建签名' : 'Create Signature'}
      data-testid="signature-modal"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 560,
          borderRadius: 'var(--radius-lg)',
          background: 'var(--bg-surface-elevated)',
          border: '1px solid var(--border-default)',
          boxShadow: 'var(--shadow-modal)',
          overflow: 'hidden',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span style={{ fontWeight: 600, fontSize: 14 }}>
            {locale === 'zh-CN' ? '电子签名与签名库' : 'Signature Pad & Library'}
          </span>
          <button
            type="button"
            aria-label={locale === 'zh-CN' ? '关闭' : 'Close'}
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: 4,
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border-subtle)' }}>
          <button type="button" onClick={() => setTab('draw')} style={tabBtnStyle(tab === 'draw')}>
            <PenTool size={13} />
            {locale === 'zh-CN' ? '手写绘制' : 'Draw'}
          </button>
          <button type="button" onClick={() => setTab('type')} style={tabBtnStyle(tab === 'type')}>
            <Type size={13} />
            {locale === 'zh-CN' ? '输入生成' : 'Type'}
          </button>
          <button type="button" onClick={() => setTab('upload')} style={tabBtnStyle(tab === 'upload')}>
            <Upload size={13} />
            {locale === 'zh-CN' ? '图片上传' : 'Upload'}
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Color + Stroke Controls for Draw/Type */}
          {tab !== 'upload' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {locale === 'zh-CN' ? '墨色' : 'Ink'}
                </span>
                {SIGNATURE_COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Ink ${c}`}
                    onClick={() => setPenColor(c)}
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: '50%',
                      background: c,
                      border: penColor === c ? '2px solid var(--accent)' : '1px solid rgba(0,0,0,0.2)',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  />
                ))}
              </div>
              {tab === 'draw' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--text-muted)' }}>
                    {locale === 'zh-CN' ? '笔锋' : 'Width'}
                    <input
                      type="range"
                      min={1.5}
                      max={7}
                      step={0.5}
                      value={penWidth}
                      onChange={(e) => setPenWidth(Number(e.target.value))}
                      style={{ width: 72, accentColor: 'var(--accent)' }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={clearCanvas}
                    style={{
                      height: 26,
                      padding: '0 8px',
                      fontSize: 11,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-secondary)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      cursor: 'pointer',
                    }}
                  >
                    <Eraser size={12} />
                    {locale === 'zh-CN' ? '清除' : 'Clear'}
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'draw' && (
            <div
              style={{
                position: 'relative',
                borderRadius: 'var(--radius-md)',
                border: '1px dashed var(--border-default)',
                background: '#FFFFFF',
                overflow: 'hidden',
              }}
            >
              <canvas
                ref={canvasRef}
                width={520}
                height={180}
                onPointerDown={handleDrawStart}
                onPointerMove={handleDrawMove}
                onPointerUp={handleDrawEnd}
                onPointerCancel={handleDrawEnd}
                style={{
                  width: '100%',
                  height: 180,
                  display: 'block',
                  cursor: 'crosshair',
                  touchAction: 'none',
                }}
              />
              {!hasDrawing && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    pointerEvents: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#94A3B8',
                    fontSize: 13,
                  }}
                >
                  {locale === 'zh-CN' ? '在此处手写签名…' : 'Sign here with mouse or touch…'}
                </div>
              )}
              <div
                style={{
                  position: 'absolute',
                  left: 24,
                  right: 24,
                  bottom: 34,
                  borderBottom: '1px solid #E2E8F0',
                  pointerEvents: 'none',
                }}
              />
            </div>
          )}

          {tab === 'type' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                type="text"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder={locale === 'zh-CN' ? '输入姓名生成签名…' : 'Type your name…'}
                style={{
                  height: 36,
                  padding: '0 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-primary)',
                  fontSize: 14,
                  outline: 'none',
                }}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {SIGNATURE_FONT_STYLES.map((style) => {
                  const selected = selectedFontId === style.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => setSelectedFontId(style.id)}
                      style={{
                        height: 68,
                        borderRadius: 'var(--radius-md)',
                        border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--border-subtle)'}`,
                        background: '#FFFFFF',
                        color: penColor,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        padding: 6,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: style.fontFamily,
                          fontStyle: style.fontStyle,
                          fontWeight: style.fontWeight,
                          fontSize: 22,
                          maxWidth: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {typedText.trim() || 'Alex Morgan'}
                      </span>
                      <span style={{ fontSize: 10, color: '#64748B', marginTop: 2 }}>
                        {locale === 'zh-CN' ? style.labelZh : style.labelEn}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'upload' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
              <div
                onClick={() => fileInputRef.current?.click()}
                style={{
                  minHeight: 150,
                  borderRadius: 'var(--radius-md)',
                  border: '1.5px dashed var(--border-default)',
                  background: uploadProcessedUrl
                    ? 'repeating-conic-gradient(#e5e7eb 0% 25%, #ffffff 0% 50%) 50% / 16px 16px'
                    : 'var(--bg-input)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  padding: 12,
                }}
              >
                {uploadProcessedUrl ? (
                  <img
                    src={uploadProcessedUrl}
                    alt="Signature preview"
                    style={{ maxHeight: 140, maxWidth: '100%', objectFit: 'contain' }}
                  />
                ) : (
                  <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
                    <Upload size={22} style={{ margin: '0 auto 6px', opacity: 0.7 }} />
                    <div>{locale === 'zh-CN' ? '点击上传签名图片 (PNG/JPG/WebP)' : 'Click to upload signature image (PNG/JPG/WebP)'}</div>
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 11 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={removeWhiteBg}
                    onChange={(e) => setRemoveWhiteBg(e.target.checked)}
                    style={{ accentColor: 'var(--accent)' }}
                  />
                  {locale === 'zh-CN' ? '智能去白底并自动裁剪' : 'Remove white background & auto-crop'}
                </label>
                {removeWhiteBg && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-muted)' }}>
                    {locale === 'zh-CN' ? '阈值' : 'Threshold'}
                    <input
                      type="range"
                      min={160}
                      max={250}
                      value={whiteThreshold}
                      onChange={(e) => setWhiteThreshold(Number(e.target.value))}
                      style={{ width: 72, accentColor: 'var(--accent)' }}
                    />
                  </label>
                )}
                {uploadRawUrl && (
                  <button
                    type="button"
                    onClick={() => setUploadRotation((r) => (r + 90) % 360)}
                    style={{
                      height: 24,
                      padding: '0 8px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-secondary)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      cursor: 'pointer',
                    }}
                  >
                    <RotateCw size={11} />
                    {locale === 'zh-CN' ? '旋转 90°' : 'Rotate 90°'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Saved Signatures Library */}
          {library.length > 0 && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                {locale === 'zh-CN' ? '已保存的签名库（点击放置）' : 'Saved Signatures (click to place)'}
              </div>
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {library.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      position: 'relative',
                      width: 112,
                      height: 48,
                      flexShrink: 0,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      padding: 4,
                    }}
                    onClick={() => placeOnDocument(item.dataUrl, item.kind)}
                  >
                    <img
                      src={item.dataUrl}
                      alt="Saved signature"
                      style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                    />
                    <button
                      type="button"
                      title={locale === 'zh-CN' ? '旋转' : 'Rotate'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRotateLibraryItem(item);
                      }}
                      style={{
                        position: 'absolute',
                        left: 2,
                        top: 2,
                        width: 16,
                        height: 16,
                        borderRadius: '50%',
                        border: 'none',
                        background: 'rgba(15,23,42,0.7)',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    >
                      <RotateCw size={9} />
                    </button>
                    <button
                      type="button"
                      title={locale === 'zh-CN' ? '删除' : 'Delete'}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSaved(item.id);
                      }}
                      style={{
                        position: 'absolute',
                        right: 2,
                        top: 2,
                        width: 16,
                        height: 16,
                        borderRadius: '50%',
                        border: 'none',
                        background: 'rgba(220,38,38,0.85)',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    >
                      <Trash2 size={9} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '10px 16px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={saveToLibrary}
              onChange={(e) => setSaveToLibrary(e.target.checked)}
              style={{ accentColor: 'var(--accent)' }}
            />
            {locale === 'zh-CN' ? '保存到本地签名库' : 'Save to signature library'}
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                height: 32,
                padding: '0 14px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface)',
                color: 'var(--text-secondary)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {locale === 'zh-CN' ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={handleConfirm}
              style={{
                height: 32,
                padding: '0 14px',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                background: canConfirm ? 'var(--accent)' : 'var(--border-default)',
                color: '#FFFFFF',
                fontSize: 12,
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                cursor: canConfirm ? 'pointer' : 'not-allowed',
              }}
            >
              <Check size={14} />
              {locale === 'zh-CN' ? '放置签名' : 'Place Signature'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
