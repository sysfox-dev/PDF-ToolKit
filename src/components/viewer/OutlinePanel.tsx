import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ListTree,
  Pencil,
  Plus,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { OutlineItem, PdfDocumentTab } from '@/types/pdf';

export interface OutlinePanelProps {
  tab: PdfDocumentTab;
  pdfDoc?: PDFDocumentProxy | null;
  onOutlinesChange?: (outlines: OutlineItem[]) => void;
}

let outlineSeq = 1;

function nextOutlineId(): string {
  return `outline-${Date.now()}-${outlineSeq++}`;
}

function updateOutlineTitle(items: OutlineItem[], id: string, title: string): OutlineItem[] {
  return items.map((item) =>
    item.id === id
      ? { ...item, title }
      : { ...item, children: updateOutlineTitle(item.children, id, title) },
  );
}

function removeOutlineItem(items: OutlineItem[], id: string): OutlineItem[] {
  return items
    .filter((item) => item.id !== id)
    .map((item) => ({ ...item, children: removeOutlineItem(item.children, id) }));
}

function collectExpandableIds(items: OutlineItem[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (item.children.length > 0) {
      ids.push(item.id, ...collectExpandableIds(item.children));
    }
  }
  return ids;
}

/**
 * Extracts PDF.js outline nodes into our normalized OutlineItem tree.
 */
export async function resolvePdfjsOutline(pdfDoc: PDFDocumentProxy): Promise<OutlineItem[]> {
  try {
    const raw = await pdfDoc.getOutline();
    if (!raw || raw.length === 0) return [];

    const convert = async (nodes: typeof raw): Promise<OutlineItem[]> => {
      const out: OutlineItem[] = [];
      for (const node of nodes) {
        let pageIndex = 0;
        try {
          if (typeof node.dest === 'string') {
            const dest = await pdfDoc.getDestination(node.dest);
            if (dest?.[0]) pageIndex = await pdfDoc.getPageIndex(dest[0]);
          } else if (Array.isArray(node.dest) && node.dest[0]) {
            pageIndex = await pdfDoc.getPageIndex(node.dest[0]);
          }
        } catch {
          pageIndex = 0;
        }
        out.push({
          id: nextOutlineId(),
          title: node.title || 'Untitled',
          pageIndex,
          bold: node.bold,
          italic: node.italic,
          children: node.items?.length ? await convert(node.items) : [],
        });
      }
      return out;
    };

    return await convert(raw);
  } catch {
    return [];
  }
}

export function OutlinePanel({ tab, pdfDoc, onOutlinesChange }: OutlinePanelProps) {
  const locale = useAppStore((s) => s.locale);
  const currentPage = useAppStore((s) => s.currentPage);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const setTabOutlines = useAppStore((s) => s.setTabOutlines);
  const t = useT(locale);

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  // Auto-populate outline from PDF.js once if tab.outlines is empty
  useEffect(() => {
    if (!pdfDoc || tab.outlines.length > 0) return;
    let cancelled = false;
    void resolvePdfjsOutline(pdfDoc).then((items) => {
      if (!cancelled && items.length > 0) {
        setTabOutlines(tab.id, items);
        setExpanded(new Set(collectExpandableIds(items)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, setTabOutlines, tab.id, tab.outlines.length]);

  const commitOutlines = (next: OutlineItem[]) => {
    setTabOutlines(tab.id, next);
    onOutlinesChange?.(next);
  };

  const handleAdd = () => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const item: OutlineItem = {
      id: nextOutlineId(),
      title: trimmed,
      pageIndex: Math.max(0, currentPage - 1),
      children: [],
    };
    commitOutlines([...tab.outlines, item]);
    setNewTitle('');
    setAdding(false);
  };

  const handleRenameCommit = (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) {
      commitOutlines(updateOutlineTitle(tab.outlines, id, trimmed));
    }
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    commitOutlines(removeOutlineItem(tab.outlines, id));
  };

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderTree = (items: OutlineItem[], depth = 0) =>
    items.map((item) => {
      const hasChildren = item.children.length > 0;
      const isExpanded = expanded.has(item.id);
      const isActive = currentPage === item.pageIndex + 1;
      const isEditing = editingId === item.id;

      return (
        <div key={item.id}>
          <div
            className="group flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors hover:bg-[var(--bg-surface-hover)]"
            style={{
              paddingLeft: `${6 + depth * 14}px`,
              backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
              color: isActive ? 'var(--accent-text)' : 'var(--text-primary)',
            }}
            data-testid={`outline-item-${item.id}`}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(item.id)}
                className="flex h-4 w-4 shrink-0 items-center justify-center opacity-70 hover:opacity-100"
                aria-label={isExpanded ? t.sidebar.collapseAll : t.sidebar.expandAll}
              >
                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
            ) : (
              <span className="h-4 w-4 shrink-0" />
            )}

            {isEditing ? (
              <div className="flex flex-1 items-center gap-1">
                <input
                  type="text"
                  autoFocus
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameCommit(item.id);
                    else if (e.key === 'Escape') setEditingId(null);
                  }}
                  className="h-5 flex-1 rounded border px-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--accent)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => handleRenameCommit(item.id)}
                  className="shell-icon-btn h-5 w-5"
                  aria-label={t.actions.confirm}
                >
                  <Check size={11} />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="shell-icon-btn h-5 w-5"
                  aria-label={t.actions.cancel}
                >
                  <X size={11} />
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => jumpToPage(item.pageIndex + 1)}
                  className={`min-w-0 flex-1 truncate text-left ${item.bold ? 'font-semibold' : ''} ${item.italic ? 'italic' : ''}`}
                >
                  {item.title}
                </button>
                <span
                  className="shrink-0 text-[10px] tabular-nums group-hover:hidden"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {item.pageIndex + 1}
                </span>
                <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(item.id);
                      setEditTitle(item.title);
                    }}
                    className="shell-icon-btn h-5 w-5"
                    title={t.actions.rename}
                    aria-label={t.actions.rename}
                  >
                    <Pencil size={10} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(item.id)}
                    className="shell-icon-btn h-5 w-5 hover:!text-[var(--danger)]"
                    title={t.actions.delete}
                    aria-label={t.actions.delete}
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              </>
            )}
          </div>
          {hasChildren && isExpanded && renderTree(item.children, depth + 1)}
        </div>
      );
    });

  return (
    <div className="flex h-full flex-col" data-testid="outline-panel">
      {/* Header Toolbar */}
      <div
        className="flex shrink-0 items-center justify-end gap-1 border-b px-2 py-1.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          className="shell-icon-btn h-6 w-6"
          onClick={() => setExpanded(new Set(collectExpandableIds(tab.outlines)))}
          title={t.sidebar.expandAll}
          aria-label={t.sidebar.expandAll}
        >
          <ChevronsUpDown size={12} />
        </button>
        <button
          type="button"
          className="shell-icon-btn h-6 w-6"
          onClick={() => setExpanded(new Set())}
          title={t.sidebar.collapseAll}
          aria-label={t.sidebar.collapseAll}
        >
          <ChevronsDownUp size={12} />
        </button>
        <button
          type="button"
          className="shell-icon-btn h-6 w-6"
          onClick={() => setAdding((v) => !v)}
          title={t.sidebar.addOutline}
          aria-label={t.sidebar.addOutline}
          data-testid="outline-add-btn"
        >
          <Plus size={13} />
        </button>
      </div>

      {adding && (
        <div
          className="flex items-center gap-1 border-b p-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <input
            type="text"
            autoFocus
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAdd();
              else if (e.key === 'Escape') setAdding(false);
            }}
            placeholder={t.sidebar.outlinePlaceholder}
            className="h-7 flex-1 rounded-md border px-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
            }}
            data-testid="outline-add-input"
          />
          <button
            type="button"
            onClick={handleAdd}
            className="h-7 rounded-md px-2 text-xs font-medium text-white"
            style={{ backgroundColor: 'var(--accent)' }}
            data-testid="outline-add-confirm"
          >
            {t.actions.add}
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {tab.outlines.length === 0 ? (
          <div
            className="flex h-full min-h-[140px] flex-col items-center justify-center gap-2 px-4 text-center"
            style={{ color: 'var(--text-muted)' }}
          >
            <ListTree size={22} className="opacity-45" />
            <p className="text-xs">{t.sidebar.noOutline}</p>
          </div>
        ) : (
          renderTree(tab.outlines)
        )}
      </div>
    </div>
  );
}
