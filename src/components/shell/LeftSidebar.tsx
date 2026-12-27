import { type ReactNode, useState } from 'react';
import {
  Bookmark,
  LayoutGrid,
  ListTree,
  MessageSquareText,
  Paperclip,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { SidebarTab } from '@/store/slices/uiSlice';
import type { ShellSidebarPanel } from './types';

export interface LeftSidebarProps {
  thumbnailsContent?: ReactNode;
  outlineContent?: ReactNode;
  annotationsContent?: ReactNode;
  bookmarksContent?: ReactNode;
  attachmentsContent?: ReactNode;
  annotationCount?: number;
  bookmarkCount?: number;
}

interface RailItem {
  id: ShellSidebarPanel;
  icon: typeof LayoutGrid;
  labelKey: 'thumbnails' | 'outline' | 'annotations' | 'bookmarks' | 'attachments';
}

const RAIL_ITEMS: RailItem[] = [
  { id: 'thumbnails', icon: LayoutGrid, labelKey: 'thumbnails' },
  { id: 'outline', icon: ListTree, labelKey: 'outline' },
  { id: 'annotations', icon: MessageSquareText, labelKey: 'annotations' },
  { id: 'bookmarks', icon: Bookmark, labelKey: 'bookmarks' },
  { id: 'attachments', icon: Paperclip, labelKey: 'attachments' },
];

export function LeftSidebar({
  thumbnailsContent,
  outlineContent,
  annotationsContent,
  bookmarksContent,
  attachmentsContent,
  annotationCount,
  bookmarkCount,
}: LeftSidebarProps) {
  const locale = useAppStore((s) => s.locale);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarTab = useAppStore((s) => s.sidebarTab);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setSidebarTab = useAppStore((s) => s.setSidebarTab);

  const [localAttachmentsActive, setLocalAttachmentsActive] = useState(false);
  const t = useT(locale);

  const activePanel: ShellSidebarPanel = localAttachmentsActive ? 'attachments' : sidebarTab;

  const handleSelectPanel = (panel: ShellSidebarPanel) => {
    if (sidebarOpen && activePanel === panel) {
      setSidebarOpen(false);
      return;
    }
    if (panel === 'attachments') {
      setLocalAttachmentsActive(true);
      setSidebarOpen(true);
    } else {
      setLocalAttachmentsActive(false);
      setSidebarTab(panel as SidebarTab);
    }
  };

  const renderPanelContent = () => {
    switch (activePanel) {
      case 'thumbnails':
        return (
          thumbnailsContent ?? (
            <EmptyPanelHint icon={<LayoutGrid size={22} />} message={t.sidebar.thumbnails} />
          )
        );
      case 'outline':
        return (
          outlineContent ?? (
            <EmptyPanelHint icon={<ListTree size={22} />} message={t.sidebar.noOutline} />
          )
        );
      case 'annotations':
        return (
          annotationsContent ?? (
            <EmptyPanelHint
              icon={<MessageSquareText size={22} />}
              message={t.sidebar.noAnnotations}
            />
          )
        );
      case 'bookmarks':
        return (
          bookmarksContent ?? (
            <EmptyPanelHint icon={<Bookmark size={22} />} message={t.sidebar.noBookmarks} />
          )
        );
      case 'attachments':
        return (
          attachmentsContent ?? (
            <EmptyPanelHint icon={<Paperclip size={22} />} message={t.sidebar.noAttachments} />
          )
        );
    }
  };

  const activeTitle = t.sidebar[activePanel];

  return (
    <aside
      className="flex shrink-0 overflow-hidden border-r"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
      data-testid="left-sidebar"
    >
      {/* Icon Rail */}
      <div
        className="flex shrink-0 flex-col items-center gap-1 border-r py-2"
        style={{
          width: 'var(--sidebar-rail-width)',
          borderColor: sidebarOpen ? 'var(--border-subtle)' : 'transparent',
          backgroundColor: 'var(--bg-app)',
        }}
        role="tablist"
        aria-orientation="vertical"
        aria-label="Sidebar panels"
      >
        {RAIL_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = sidebarOpen && activePanel === item.id;
          const badge =
            item.id === 'annotations' && annotationCount && annotationCount > 0
              ? annotationCount
              : item.id === 'bookmarks' && bookmarkCount && bookmarkCount > 0
                ? bookmarkCount
                : null;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-label={t.sidebar[item.labelKey]}
              title={t.sidebar[item.labelKey]}
              onClick={() => handleSelectPanel(item.id)}
              className="shell-icon-btn relative h-8 w-8"
              data-active={isActive}
              data-testid={`sidebar-tab-${item.id}`}
            >
              <Icon size={16} strokeWidth={1.8} />
              {badge !== null && (
                <span
                  className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-semibold text-white tabular-nums"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Collapsible Content Panel */}
      {sidebarOpen && (
        <div
          className="flex min-h-0 flex-col"
          style={{ width: 'var(--sidebar-width)' }}
          data-testid="left-sidebar-panel"
        >
          <div
            className="flex h-9 shrink-0 items-center justify-between border-b px-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <span className="text-[11.5px] font-semibold tracking-tight">{activeTitle}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{renderPanelContent()}</div>
        </div>
      )}
    </aside>
  );
}

function EmptyPanelHint({ icon, message }: { icon: ReactNode; message: string }) {
  return (
    <div
      className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 px-4 text-center"
      style={{ color: 'var(--text-muted)' }}
    >
      <div className="opacity-45">{icon}</div>
      <p className="text-xs leading-relaxed">{message}</p>
    </div>
  );
}
