import React, { useMemo, useState } from 'react';
import { Download, Filter, Search, Trash2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { Annotation, AnnotationType } from '@/types/pdf';
import {
  ANNOTATION_TYPE_LABELS,
  exportAnnotationsToJson,
  exportAnnotationsToMarkdown,
} from './annotationUtils';

export interface AnnotationsSidebarProps {
  docId: string | null;
  documentName?: string;
  onJumpToAnnotation?: (annotation: Annotation) => void;
}

function getAnnotationPreviewText(annot: Annotation): string {
  if (annot.type === 'freetext' || annot.type === 'callout') return annot.text;
  if (annot.type === 'stamp') return `${annot.label}${annot.sublabel ? ` · ${annot.sublabel}` : ''}`;
  if (
    annot.type === 'measure_distance' ||
    annot.type === 'measure_perimeter' ||
    annot.type === 'measure_area'
  ) {
    return `${annot.measuredValue.toFixed(2)} ${annot.unit}${annot.type === 'measure_area' ? '²' : ''}`;
  }
  return annot.contents ?? '';
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const EMPTY_ANNOTATIONS: Annotation[] = [];

export const AnnotationsSidebar: React.FC<AnnotationsSidebarProps> = ({
  docId,
  documentName = 'document.pdf',
  onJumpToAnnotation,
}) => {
  const locale = useAppStore((s) => s.locale);
  const rawAnnotations = useAppStore((s) => (docId ? s.annotationsByDoc[docId] : undefined));
  const annotations = rawAnnotations ?? EMPTY_ANNOTATIONS;
  const selectedId = useAppStore((s) => s.selectedAnnotationId);
  const selectAnnotation = useAppStore((s) => s.selectAnnotation);
  const updateAnnotation = useAppStore((s) => s.updateAnnotation);
  const deleteAnnotation = useAppStore((s) => s.deleteAnnotation);
  const clearAnnotationsForDoc = useAppStore((s) => s.clearAnnotationsForDoc);
  const jumpToPage = useAppStore((s) => s.jumpToPage);

  const [typeFilter, setTypeFilter] = useState<'all' | AnnotationType>('all');
  const [pageFilter, setPageFilter] = useState<'all' | number>('all');
  const [colorFilter, setColorFilter] = useState<string>('all');
  const [searchText, setSearchText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const availablePages = useMemo(() => {
    const pages = new Set<number>();
    annotations.forEach((a) => pages.add(a.pageIndex));
    return Array.from(pages).sort((a, b) => a - b);
  }, [annotations]);

  const availableColors = useMemo(() => {
    const colors = new Set<string>();
    annotations.forEach((a) => colors.add(a.color.toUpperCase()));
    return Array.from(colors);
  }, [annotations]);

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return annotations
      .filter((a) => (typeFilter === 'all' ? true : a.type === typeFilter))
      .filter((a) => (pageFilter === 'all' ? true : a.pageIndex === pageFilter))
      .filter((a) => (colorFilter === 'all' ? true : a.color.toUpperCase() === colorFilter))
      .filter((a) => {
        if (!q) return true;
        const preview = getAnnotationPreviewText(a).toLowerCase();
        const typeLabel = (
          locale === 'zh-CN' ? ANNOTATION_TYPE_LABELS[a.type].zh : ANNOTATION_TYPE_LABELS[a.type].en
        ).toLowerCase();
        return preview.includes(q) || typeLabel.includes(q) || a.author.toLowerCase().includes(q);
      })
      .sort((a, b) => a.pageIndex - b.pageIndex || b.updatedAt - a.updatedAt);
  }, [annotations, typeFilter, pageFilter, colorFilter, searchText, locale]);

  const handleJump = (annot: Annotation) => {
    selectAnnotation(annot.id);
    jumpToPage(annot.pageIndex + 1);
    onJumpToAnnotation?.(annot);
  };

  const handleExportJson = () => {
    const base = documentName.replace(/\.pdf$/i, '');
    downloadTextFile(
      `${base}-annotations.json`,
      exportAnnotationsToJson(filtered, documentName),
      'application/json;charset=utf-8',
    );
  };

  const handleExportMd = () => {
    const base = documentName.replace(/\.pdf$/i, '');
    downloadTextFile(
      `${base}-annotations.md`,
      exportAnnotationsToMarkdown(filtered, documentName),
      'text/markdown;charset=utf-8',
    );
  };

  return (
    <div
      data-testid="annotations-sidebar"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: 'var(--bg-surface)',
        color: 'var(--text-primary)',
        fontSize: 12,
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '10px 12px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Filter size={13} color="var(--text-muted)" />
          <span>{locale === 'zh-CN' ? '批注列表' : 'Annotations'}</span>
          <span
            style={{
              fontSize: 11,
              fontVariantNumeric: 'tabular-nums',
              color: 'var(--text-muted)',
              background: 'var(--bg-input)',
              borderRadius: 999,
              padding: '0 6px',
            }}
          >
            {filtered.length}
          </span>
        </div>
        {docId && annotations.length > 0 && (
          <button
            type="button"
            title={locale === 'zh-CN' ? '清空全部批注' : 'Clear all'}
            onClick={() => clearAnnotationsForDoc(docId)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: 2,
            }}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      {/* Filters */}
      <div
        style={{
          padding: '8px 10px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ position: 'relative' }}>
          <Search
            size={12}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={locale === 'zh-CN' ? '搜索批注…' : 'Filter annotations…'}
            style={{
              width: '100%',
              height: 28,
              paddingLeft: 26,
              paddingRight: 8,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 12,
              outline: 'none',
            }}
          />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | AnnotationType)}
            aria-label={locale === 'zh-CN' ? '按类型筛选' : 'Filter by type'}
            style={{
              height: 26,
              fontSize: 11,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              padding: '0 4px',
            }}
          >
            <option value="all">{locale === 'zh-CN' ? '全部类型' : 'All types'}</option>
            {(Object.keys(ANNOTATION_TYPE_LABELS) as AnnotationType[]).map((type) => (
              <option key={type} value={type}>
                {locale === 'zh-CN' ? ANNOTATION_TYPE_LABELS[type].zh : ANNOTATION_TYPE_LABELS[type].en}
              </option>
            ))}
          </select>
          <select
            value={pageFilter === 'all' ? 'all' : String(pageFilter)}
            onChange={(e) => setPageFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            aria-label={locale === 'zh-CN' ? '按页码筛选' : 'Filter by page'}
            style={{
              height: 26,
              fontSize: 11,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              padding: '0 4px',
            }}
          >
            <option value="all">{locale === 'zh-CN' ? '全部页面' : 'All pages'}</option>
            {availablePages.map((p) => (
              <option key={p} value={String(p)}>
                {locale === 'zh-CN' ? `第 ${p + 1} 页` : `Page ${p + 1}`}
              </option>
            ))}
          </select>
        </div>
        {availableColors.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setColorFilter('all')}
              style={{
                fontSize: 10,
                padding: '1px 6px',
                borderRadius: 999,
                border: `1px solid ${colorFilter === 'all' ? 'var(--accent)' : 'var(--border-subtle)'}`,
                background: colorFilter === 'all' ? 'var(--accent-soft)' : 'transparent',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              {locale === 'zh-CN' ? '全部颜色' : 'All'}
            </button>
            {availableColors.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color filter ${c}`}
                onClick={() => setColorFilter(colorFilter === c ? 'all' : c)}
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: c,
                  border: colorFilter === c ? '2px solid var(--accent)' : '1px solid rgba(0,0,0,0.2)',
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* List */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {filtered.length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px 12px', fontSize: 12 }}>
            {locale === 'zh-CN' ? '暂无匹配的批注' : 'No matching annotations'}
          </div>
        ) : (
          filtered.map((annot) => {
            const isSelected = annot.id === selectedId;
            const preview = getAnnotationPreviewText(annot);
            const isEditing = editingId === annot.id;
            return (
              <div
                key={annot.id}
                onClick={() => handleJump(annot)}
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-md)',
                  border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border-subtle)'}`,
                  background: isSelected ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: annot.color,
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ fontWeight: 600, fontSize: 11, color: 'var(--text-primary)' }}>
                      {locale === 'zh-CN'
                        ? ANNOTATION_TYPE_LABELS[annot.type].zh
                        : ANNOTATION_TYPE_LABELS[annot.type].en}
                    </span>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      P{annot.pageIndex + 1}
                    </span>
                  </div>
                  {docId && (
                    <button
                      type="button"
                      aria-label={locale === 'zh-CN' ? '删除批注' : 'Delete annotation'}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteAnnotation(docId, annot.id);
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        padding: 2,
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>

                {isEditing && docId ? (
                  <textarea
                    autoFocus
                    rows={2}
                    value={
                      annot.type === 'freetext' || annot.type === 'callout'
                        ? annot.text
                        : annot.contents ?? ''
                    }
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (annot.type === 'freetext' || annot.type === 'callout') {
                        updateAnnotation(docId, annot.id, { text: val } as Partial<Annotation>, {
                          skipHistory: true,
                        });
                      } else {
                        updateAnnotation(docId, annot.id, { contents: val }, { skipHistory: true });
                      }
                    }}
                    onBlur={() => setEditingId(null)}
                    style={{
                      width: '100%',
                      fontSize: 11,
                      padding: 4,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-primary)',
                    }}
                  />
                ) : (
                  <div
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setEditingId(annot.id);
                    }}
                    style={{
                      fontSize: 11,
                      color: preview ? 'var(--text-secondary)' : 'var(--text-muted)',
                      lineHeight: 1.35,
                      wordBreak: 'break-word',
                    }}
                  >
                    {preview || (locale === 'zh-CN' ? '双击添加备注…' : 'Double-click to add note…')}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer export actions */}
      <div
        style={{
          padding: '8px 10px',
          borderTop: '1px solid var(--border-subtle)',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 6,
        }}
      >
        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={handleExportJson}
          style={{
            height: 28,
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-input)',
            color: 'var(--text-primary)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            fontSize: 11,
            cursor: filtered.length > 0 ? 'pointer' : 'not-allowed',
            opacity: filtered.length > 0 ? 1 : 0.45,
          }}
        >
          <Download size={12} />
          JSON
        </button>
        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={handleExportMd}
          style={{
            height: 28,
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-input)',
            color: 'var(--text-primary)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            fontSize: 11,
            cursor: filtered.length > 0 ? 'pointer' : 'not-allowed',
            opacity: filtered.length > 0 ? 1 : 0.45,
          }}
        >
          <Download size={12} />
          Markdown
        </button>
      </div>
    </div>
  );
};
