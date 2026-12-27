import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Crosshair,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { applyRedactions } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import {
  searchKeywordMatchesForRedaction,
  type TextSearchRedactionHit,
} from './toolsUtils';

export interface RedactionModalProps {
  open?: boolean;
  onClose?: () => void;
}

export function RedactionModal({ open = true, onClose }: RedactionModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const redactionsByDoc = useAppStore((s) => s.redactionsByDoc);
  const addRedactionMark = useAppStore((s) => s.addRedactionMark);
  const removeRedactionMark = useAppStore((s) => s.removeRedactionMark);
  const clearRedactionMarks = useAppStore((s) => s.clearRedactionMarks);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [keyword, setKeyword] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<TextSearchRedactionHit[]>([]);
  const [fillColor, setFillColor] = useState('#000000');
  const [overlayText, setOverlayText] = useState('REDACTED');
  const [confirmed, setConfirmed] = useState(false);
  const [applying, setApplying] = useState(false);

  const marks = activeTab
    ? (redactionsByDoc[activeTab.id] ?? []).filter((m) => !m.applied)
    : [];

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    setConfirmed(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !activeTab) return null;

  const handleSearch = async () => {
    if (!keyword.trim()) return;
    setSearching(true);
    try {
      const results = await searchKeywordMatchesForRedaction(
        activeTab.bytes,
        keyword,
        caseSensitive,
      );
      setHits(results);
      if (results.length === 0) {
        pushToast('info', zh ? '未找到匹配关键词' : 'No matching text found.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleMarkHit = (hit: TextSearchRedactionHit) => {
    addRedactionMark(activeTab.id, {
      id: `redact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      pageIndex: hit.pageIndex,
      rect: hit.rect,
      fillColor,
      overlayText: overlayText.trim() || undefined,
      reason: `Keyword: ${keyword}`,
      applied: false,
      createdAt: Date.now(),
    });
    setHits((prev) => prev.filter((h) => h.id !== hit.id));
  };

  const handleMarkAllHits = () => {
    for (const hit of hits) {
      addRedactionMark(activeTab.id, {
        id: `redact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pageIndex: hit.pageIndex,
        rect: hit.rect,
        fillColor,
        overlayText: overlayText.trim() || undefined,
        reason: `Keyword: ${keyword}`,
        applied: false,
        createdAt: Date.now(),
      });
    }
    pushToast(
      'success',
      zh ? `已标记 ${hits.length} 处密文区域` : `Marked ${hits.length} redaction zone(s)`,
    );
    setHits([]);
  };

  const handleSwitchToDrawMode = () => {
    setActiveTool('redact');
    pushToast(
      'info',
      zh ? '已进入密文框选模式，在页面上拖拽即可标记' : 'Draw mode enabled — drag on any page to mark redactions.',
    );
    handleClose();
  };

  const handleApplyPermanent = async () => {
    if (marks.length === 0 || !confirmed) return;
    setApplying(true);
    try {
      const nextBytes = await applyRedactions(activeTab.bytes, marks);
      updateTabBytes(activeTab.id, nextBytes, { dirty: true });
      clearRedactionMarks(activeTab.id);
      setConfirmed(false);
      pushToast(
        'success',
        zh
          ? `已永久应用 ${marks.length} 处密文涂黑`
          : `Permanently applied ${marks.length} redaction(s)`,
      );
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Redaction failed');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.5)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '永久密文涂黑' : 'Permanent Redaction'}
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
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <ShieldAlert size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '永久密文涂黑' : 'Permanent Redaction'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '搜索关键词自动标记或返回页面手动框选区域' : 'Search keywords or draw redaction zones directly on pages'}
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
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
          {/* Search & Mark Keyword */}
          <div
            className="flex flex-col gap-2.5 rounded-xl border p-3.5"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{zh ? '搜索并标记关键词' : 'Search & Mark Keywords'}</span>
              <button
                type="button"
                onClick={handleSwitchToDrawMode}
                className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <Crosshair size={12} />
                {zh ? '在页面上框选' : 'Draw on Page'}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSearch();
                }}
                placeholder={zh ? '输入要涂黑的敏感词…' : 'Enter sensitive word or phrase…'}
                className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                disabled={searching || !keyword.trim()}
                onClick={() => void handleSearch()}
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Search size={13} />
                {searching ? (zh ? '搜索中…' : 'Searching…') : zh ? '查找' : 'Find'}
              </button>
            </div>
            <label className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
              />
              {zh ? '区分大小写' : 'Case sensitive'}
            </label>

            {hits.length > 0 && (
              <div className="flex flex-col gap-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {zh ? `找到 ${hits.length} 处匹配` : `Found ${hits.length} match(es)`}
                  </span>
                  <button
                    type="button"
                    onClick={handleMarkAllHits}
                    className="font-semibold hover:underline"
                    style={{ color: 'var(--danger)' }}
                  >
                    {zh ? '全部标记' : 'Mark All'}
                  </button>
                </div>
                <div className="max-h-28 overflow-auto flex flex-col gap-1">
                  {hits.map((hit) => (
                    <div
                      key={hit.id}
                      className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-[11px]"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="truncate">
                        <strong className="mr-1.5 tabular-nums">P{hit.pageIndex + 1}</strong>
                        {hit.snippet}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleMarkHit(hit)}
                        className="ml-2 shrink-0 rounded px-2 py-0.5 font-medium"
                        style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
                      >
                        {zh ? '标记' : 'Mark'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Style Options */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="flex flex-col gap-1">
              <span style={{ color: 'var(--text-muted)' }}>{zh ? '填充颜色' : 'Fill Color'}</span>
              <div className="flex items-center gap-2">
                {['#000000', '#1f2937', '#dc2626', '#ffffff'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setFillColor(c)}
                    className="h-6 w-6 rounded border-2"
                    style={{
                      backgroundColor: c,
                      borderColor: fillColor === c ? 'var(--accent)' : 'var(--border-default)',
                    }}
                    aria-label={c}
                  />
                ))}
              </div>
            </label>
            <label className="flex flex-col gap-1">
              <span style={{ color: 'var(--text-muted)' }}>{zh ? '覆盖标签（可选）' : 'Overlay Label (optional)'}</span>
              <input
                type="text"
                value={overlayText}
                onChange={(e) => setOverlayText(e.target.value)}
                placeholder="REDACTED"
                className="rounded-lg border px-2.5 py-1 text-xs outline-none"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
              />
            </label>
          </div>

          {/* Pending Redaction List */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold tabular-nums">
                {zh ? `待应用标记（${marks.length} 处）` : `Pending Redactions (${marks.length})`}
              </span>
              {marks.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearRedactionMarks(activeTab.id)}
                  className="text-[11px] hover:underline"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {zh ? '清空全部' : 'Clear All'}
                </button>
              )}
            </div>
            <div
              className="max-h-40 overflow-auto rounded-xl border p-2"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              {marks.length === 0 ? (
                <div className="p-4 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  {zh
                    ? '暂无密文标记。请在上方搜索关键词或点击「在页面上框选」。'
                    : 'No pending redaction marks. Search keywords above or draw on pages.'}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {marks.map((mark) => (
                    <div
                      key={mark.id}
                      className="flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <button
                        type="button"
                        onClick={() => jumpToPage(mark.pageIndex + 1)}
                        className="flex items-center gap-2 text-left hover:underline"
                      >
                        <span
                          className="h-3 w-3 rounded-xs border"
                          style={{ backgroundColor: mark.fillColor, borderColor: 'var(--border-default)' }}
                        />
                        <span className="font-medium tabular-nums">
                          {zh ? `第 ${mark.pageIndex + 1} 页` : `Page ${mark.pageIndex + 1}`}
                        </span>
                        <span className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {mark.reason ?? mark.overlayText ?? `${Math.round(mark.rect.width * 100)}% × ${Math.round(mark.rect.height * 100)}%`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeRedactionMark(activeTab.id, mark.id)}
                        className="rounded p-1 hover:opacity-75"
                        style={{ color: 'var(--danger)' }}
                        aria-label="Remove mark"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Irreversible Confirmation Gate */}
          <div
            className="flex flex-col gap-2 rounded-xl border p-3.5"
            style={{ backgroundColor: 'var(--danger-soft)', borderColor: 'var(--danger)' }}
          >
            <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--danger)' }}>
              <AlertTriangle size={14} />
              <span>{zh ? '不可逆操作警告' : 'Irreversible Action Warning'}</span>
            </div>
            <label className="flex cursor-pointer items-start gap-2 text-xs" style={{ color: 'var(--text-primary)' }}>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 accent-[var(--danger)]"
              />
              <span>
                {zh
                  ? '我理解永久密文涂黑会彻底覆盖并移除选定区域的内容，操作保存后无法撤销。'
                  : 'I understand that permanent redaction removes selected content and cannot be undone.'}
              </span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border px-4 py-1.5 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
          >
            {zh ? '取消' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={marks.length === 0 || !confirmed || applying}
            onClick={() => void handleApplyPermanent()}
            className="rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            style={{ backgroundColor: 'var(--danger)' }}
          >
            {applying
              ? zh
                ? '正在涂黑…'
                : 'Redacting…'
              : zh
                ? `永久应用密文 (${marks.length})`
                : `Apply Permanent Redaction (${marks.length})`}
          </button>
        </div>
      </div>
    </div>
  );
}
