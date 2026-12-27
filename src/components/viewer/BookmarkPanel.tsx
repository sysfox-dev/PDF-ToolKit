import { useState } from 'react';
import { Bookmark, BookmarkPlus, Trash2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { PdfDocumentTab } from '@/types/pdf';

export interface BookmarkPanelProps {
  tab: PdfDocumentTab;
}

export function BookmarkPanel({ tab }: BookmarkPanelProps) {
  const locale = useAppStore((s) => s.locale);
  const currentPage = useAppStore((s) => s.currentPage);
  const bookmarksByDoc = useAppStore((s) => s.bookmarksByDoc);
  const addBookmark = useAppStore((s) => s.addBookmark);
  const removeBookmark = useAppStore((s) => s.removeBookmark);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const t = useT(locale);

  const [draftTitle, setDraftTitle] = useState('');
  const bookmarks = bookmarksByDoc[tab.id] ?? [];

  const handleAddBookmark = () => {
    const title = draftTitle.trim() || `${t.status.page} ${currentPage}`;
    addBookmark({
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      docId: tab.id,
      pageIndex: Math.max(0, currentPage - 1),
      title,
      createdAt: Date.now(),
    });
    setDraftTitle('');
  };

  return (
    <div className="flex h-full flex-col" data-testid="bookmark-panel">
      {/* Add Current Page Bookmark */}
      <div
        className="flex shrink-0 items-center gap-1.5 border-b p-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <input
          type="text"
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleAddBookmark();
          }}
          placeholder={`${t.sidebar.bookmarkPlaceholder} (P${currentPage})`}
          className="h-7 min-w-0 flex-1 rounded-md border px-2 text-xs outline-none"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-primary)',
          }}
          data-testid="bookmark-title-input"
        />
        <button
          type="button"
          onClick={handleAddBookmark}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-white transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)' }}
          title={t.sidebar.addBookmark}
          aria-label={t.sidebar.addBookmark}
          data-testid="bookmark-add-btn"
        >
          <BookmarkPlus size={14} />
        </button>
      </div>

      {/* Bookmarks List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {bookmarks.length === 0 ? (
          <div
            className="flex h-full min-h-[140px] flex-col items-center justify-center gap-2 px-4 text-center"
            style={{ color: 'var(--text-muted)' }}
          >
            <Bookmark size={22} className="opacity-45" />
            <p className="text-xs">{t.sidebar.noBookmarks}</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {bookmarks
              .slice()
              .sort((a, b) => a.pageIndex - b.pageIndex)
              .map((bm) => {
                const isActive = currentPage === bm.pageIndex + 1;
                return (
                  <li
                    key={bm.id}
                    className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                      color: isActive ? 'var(--accent-text)' : 'var(--text-primary)',
                    }}
                    data-testid={`bookmark-item-${bm.id}`}
                  >
                    <Bookmark size={12} className="shrink-0 opacity-70" />
                    <button
                      type="button"
                      onClick={() => jumpToPage(bm.pageIndex + 1)}
                      className="min-w-0 flex-1 truncate text-left font-medium"
                    >
                      {bm.title}
                    </button>
                    <span
                      className="shrink-0 text-[10px] tabular-nums"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      P{bm.pageIndex + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeBookmark(tab.id, bm.id)}
                      className="shell-icon-btn h-5 w-5 opacity-0 transition-opacity group-hover:opacity-100 hover:!text-[var(--danger)]"
                      title={t.actions.delete}
                      aria-label={t.actions.delete}
                      data-testid={`bookmark-delete-${bm.id}`}
                    >
                      <Trash2 size={11} />
                    </button>
                  </li>
                );
              })}
          </ul>
        )}
      </div>
    </div>
  );
}
