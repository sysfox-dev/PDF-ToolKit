import React, { useRef } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ImagePlus,
  Italic,
  Link2,
  Lock,
  MousePointer2,
  RotateCcw,
  RotateCw,
  Trash2,
  Type,
  Unlock,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { ImageInsertItem, LinkItem, TextEditItem } from '@/types/pdf';
import { createEditorId, EDITOR_FONT_FAMILIES, readImageFileForInsert } from './editorUtils';

export interface EditToolbarProps {
  docId: string | null;
  pageCount?: number;
  className?: string;
}

const EMPTY_TEXT_EDITS: TextEditItem[] = [];
const EMPTY_IMAGES: ImageInsertItem[] = [];
const EMPTY_LINKS: LinkItem[] = [];

export const EditToolbar: React.FC<EditToolbarProps> = ({ docId, pageCount = 1, className }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const locale = useAppStore((s) => s.locale);
  const activeTool = useAppStore((s) => s.activeTool);
  const currentPage = useAppStore((s) => s.currentPage);
  const selectedId = useAppStore((s) => s.selectedEditorItemId);
  const setActiveTool = useAppStore((s) => s.setActiveTool);

  const rawTextEdits = useAppStore((s) => (docId ? s.textEditsByDoc[docId] : undefined));
  const rawImages = useAppStore((s) => (docId ? s.imagesByDoc[docId] : undefined));
  const rawLinks = useAppStore((s) => (docId ? s.linksByDoc[docId] : undefined));

  const textEdits = rawTextEdits ?? EMPTY_TEXT_EDITS;
  const images = rawImages ?? EMPTY_IMAGES;
  const links = rawLinks ?? EMPTY_LINKS;

  const updateTextEdit = useAppStore((s) => s.updateTextEdit);
  const removeTextEdit = useAppStore((s) => s.removeTextEdit);
  const addImageInsert = useAppStore((s) => s.addImageInsert);
  const updateImageInsert = useAppStore((s) => s.updateImageInsert);
  const removeImageInsert = useAppStore((s) => s.removeImageInsert);
  const updateLink = useAppStore((s) => s.updateLink);
  const removeLink = useAppStore((s) => s.removeLink);

  const selectedText = textEdits.find((t) => t.id === selectedId) ?? null;
  const selectedImage = images.find((img) => img.id === selectedId) ?? null;
  const selectedLink = links.find((lk) => lk.id === selectedId) ?? null;

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !docId) return;
    try {
      const { dataUrl, mimeType, aspectRatio } = await readImageFileForInsert(file);
      const width = 0.28;
      const height = Math.min(0.45, Math.max(0.06, (width * (595.28 / 841.89)) / aspectRatio));
      addImageInsert(docId, {
        id: createEditorId('img'),
        pageIndex: Math.max(0, currentPage - 1),
        rect: { x: 0.36, y: 0.35, width, height },
        dataUrl,
        mimeType,
        opacity: 1,
        rotation: 0,
        aspectRatioLocked: true,
        createdAt: Date.now(),
      });
      setActiveTool('select');
    } catch {
      // ignore failed decode
    } finally {
      e.target.value = '';
    }
  };

  const btnStyle = (active: boolean): React.CSSProperties => ({
    height: 28,
    padding: '0 8px',
    borderRadius: 'var(--radius-sm)',
    border: `1px solid ${active ? 'var(--accent)' : 'transparent'}`,
    background: active ? 'var(--accent-soft)' : 'transparent',
    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    fontSize: 12,
    cursor: 'pointer',
  });

  const divider = (
    <div style={{ width: 1, height: 18, background: 'var(--border-subtle)', margin: '0 4px' }} />
  );

  return (
    <div
      data-testid="edit-toolbar"
      className={className}
      style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 4,
        padding: '5px 10px',
        background: 'var(--bg-surface)',
        borderBottom: '1px solid var(--border-subtle)',
        fontSize: 12,
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => void handleImageUpload(e)}
        style={{ display: 'none' }}
      />

      {/* Primary tools */}
      <button type="button" onClick={() => setActiveTool('select')} style={btnStyle(activeTool === 'select')}>
        <MousePointer2 size={14} />
        <span>{locale === 'zh-CN' ? '选择' : 'Select'}</span>
      </button>
      <button type="button" onClick={() => setActiveTool('edit_text')} style={btnStyle(activeTool === 'edit_text')}>
        <Type size={14} />
        <span>{locale === 'zh-CN' ? '编辑文本' : 'Edit Text'}</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setActiveTool('insert_image');
          fileInputRef.current?.click();
        }}
        style={btnStyle(activeTool === 'insert_image')}
      >
        <ImagePlus size={14} />
        <span>{locale === 'zh-CN' ? '插入图片' : 'Insert Image'}</span>
      </button>
      <button type="button" onClick={() => setActiveTool('insert_link')} style={btnStyle(activeTool === 'insert_link')}>
        <Link2 size={14} />
        <span>{locale === 'zh-CN' ? '超链接' : 'Hyperlink'}</span>
      </button>

      {/* Contextual Text Edit Properties */}
      {docId && selectedText && (
        <>
          {divider}
          <select
            aria-label={locale === 'zh-CN' ? '字体' : 'Font family'}
            value={selectedText.fontFamily}
            onChange={(e) => updateTextEdit(docId, selectedText.id, { fontFamily: e.target.value })}
            style={{
              height: 26,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 11,
              padding: '0 4px',
            }}
          >
            {EDITOR_FONT_FAMILIES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <input
            type="number"
            aria-label={locale === 'zh-CN' ? '字号' : 'Font size'}
            min={6}
            max={96}
            value={selectedText.fontSize}
            onChange={(e) =>
              updateTextEdit(docId, selectedText.id, { fontSize: Math.max(6, Number(e.target.value) || 12) })
            }
            style={{
              width: 48,
              height: 26,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 11,
              padding: '0 4px',
              fontVariantNumeric: 'tabular-nums',
            }}
          />
          <button
            type="button"
            aria-label="Bold"
            onClick={() => updateTextEdit(docId, selectedText.id, { bold: !selectedText.bold })}
            style={btnStyle(Boolean(selectedText.bold))}
          >
            <Bold size={13} />
          </button>
          <button
            type="button"
            aria-label="Italic"
            onClick={() => updateTextEdit(docId, selectedText.id, { italic: !selectedText.italic })}
            style={btnStyle(Boolean(selectedText.italic))}
          >
            <Italic size={13} />
          </button>
          <button
            type="button"
            aria-label="Align left"
            onClick={() => updateTextEdit(docId, selectedText.id, { textAlign: 'left' })}
            style={btnStyle((selectedText.textAlign ?? 'left') === 'left')}
          >
            <AlignLeft size={13} />
          </button>
          <button
            type="button"
            aria-label="Align center"
            onClick={() => updateTextEdit(docId, selectedText.id, { textAlign: 'center' })}
            style={btnStyle(selectedText.textAlign === 'center')}
          >
            <AlignCenter size={13} />
          </button>
          <button
            type="button"
            aria-label="Align right"
            onClick={() => updateTextEdit(docId, selectedText.id, { textAlign: 'right' })}
            style={btnStyle(selectedText.textAlign === 'right')}
          >
            <AlignRight size={13} />
          </button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, color: 'var(--text-muted)' }}>
            {locale === 'zh-CN' ? '文字' : 'Text'}
            <input
              type="color"
              value={selectedText.color}
              onChange={(e) => updateTextEdit(docId, selectedText.id, { color: e.target.value })}
              style={{ width: 20, height: 20, border: 'none', padding: 0, background: 'transparent', cursor: 'pointer' }}
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, color: 'var(--text-muted)' }}>
            {locale === 'zh-CN' ? '遮罩' : 'Mask'}
            <input
              type="color"
              value={selectedText.backgroundColor || '#FFFFFF'}
              onChange={(e) => updateTextEdit(docId, selectedText.id, { backgroundColor: e.target.value })}
              style={{ width: 20, height: 20, border: 'none', padding: 0, background: 'transparent', cursor: 'pointer' }}
            />
          </label>
          <button
            type="button"
            aria-label={locale === 'zh-CN' ? '删除文本块' : 'Delete text edit'}
            onClick={() => removeTextEdit(docId, selectedText.id)}
            style={{ ...btnStyle(false), color: 'var(--danger)' }}
          >
            <Trash2 size={13} />
          </button>
        </>
      )}

      {/* Contextual Image Properties */}
      {docId && selectedImage && (
        <>
          {divider}
          <button
            type="button"
            title={locale === 'zh-CN' ? '锁定宽高比' : 'Lock aspect ratio'}
            onClick={() =>
              updateImageInsert(docId, selectedImage.id, { aspectRatioLocked: !selectedImage.aspectRatioLocked })
            }
            style={btnStyle(selectedImage.aspectRatioLocked)}
          >
            {selectedImage.aspectRatioLocked ? <Lock size={13} /> : <Unlock size={13} />}
            <span>{locale === 'zh-CN' ? '比例' : 'Ratio'}</span>
          </button>
          <button
            type="button"
            title={locale === 'zh-CN' ? '向左旋转90°' : 'Rotate -90°'}
            onClick={() =>
              updateImageInsert(docId, selectedImage.id, {
                rotation: ((selectedImage.rotation ?? 0) - 90 + 360) % 360,
              })
            }
            style={btnStyle(false)}
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            title={locale === 'zh-CN' ? '向右旋转90°' : 'Rotate +90°'}
            onClick={() =>
              updateImageInsert(docId, selectedImage.id, {
                rotation: ((selectedImage.rotation ?? 0) + 90) % 360,
              })
            }
            style={btnStyle(false)}
          >
            <RotateCw size={13} />
          </button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-muted)' }}>
            {locale === 'zh-CN' ? '透明度' : 'Opacity'}
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={selectedImage.opacity}
              onChange={(e) => updateImageInsert(docId, selectedImage.id, { opacity: Number(e.target.value) })}
              style={{ width: 64, accentColor: 'var(--accent)' }}
            />
          </label>
          <button
            type="button"
            aria-label={locale === 'zh-CN' ? '删除图片' : 'Delete image'}
            onClick={() => removeImageInsert(docId, selectedImage.id)}
            style={{ ...btnStyle(false), color: 'var(--danger)' }}
          >
            <Trash2 size={13} />
          </button>
        </>
      )}

      {/* Contextual Link Properties */}
      {docId && selectedLink && (
        <>
          {divider}
          <select
            aria-label={locale === 'zh-CN' ? '链接类型' : 'Link type'}
            value={selectedLink.targetType}
            onChange={(e) => {
              const t = e.target.value as LinkItem['targetType'];
              updateLink(docId, selectedLink.id, {
                targetType: t,
                targetValue: t === 'page' ? '1' : t === 'email' ? 'user@example.com' : 'https://example.com',
              });
            }}
            style={{
              height: 26,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 11,
              padding: '0 4px',
            }}
          >
            <option value="url">{locale === 'zh-CN' ? '外部网址' : 'URL'}</option>
            <option value="page">{locale === 'zh-CN' ? '内部页面' : 'Page #'}</option>
            <option value="email">{locale === 'zh-CN' ? '邮箱' : 'Email'}</option>
          </select>
          <input
            type={selectedLink.targetType === 'page' ? 'number' : 'text'}
            aria-label={locale === 'zh-CN' ? '链接目标' : 'Link target'}
            min={selectedLink.targetType === 'page' ? 1 : undefined}
            max={selectedLink.targetType === 'page' ? pageCount : undefined}
            value={selectedLink.targetValue}
            onChange={(e) => updateLink(docId, selectedLink.id, { targetValue: e.target.value })}
            style={{
              width: selectedLink.targetType === 'page' ? 60 : 180,
              height: 26,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 11,
              padding: '0 6px',
            }}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-muted)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(selectedLink.borderVisible)}
              onChange={(e) => updateLink(docId, selectedLink.id, { borderVisible: e.target.checked })}
              style={{ accentColor: 'var(--accent)' }}
            />
            {locale === 'zh-CN' ? '边框' : 'Border'}
          </label>
          <button
            type="button"
            aria-label={locale === 'zh-CN' ? '删除链接' : 'Delete link'}
            onClick={() => removeLink(docId, selectedLink.id)}
            style={{ ...btnStyle(false), color: 'var(--danger)' }}
          >
            <Trash2 size={13} />
          </button>
        </>
      )}
    </div>
  );
};
