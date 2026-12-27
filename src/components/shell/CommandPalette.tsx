import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { CommandAction } from './types';

/**
 * Simple case-insensitive fuzzy matcher scoring exact prefix, substring,
 * and ordered subsequence matches.
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const text = target.toLowerCase();

  if (text === q) return 100;
  if (text.startsWith(q)) return 80;
  const subIdx = text.indexOf(q);
  if (subIdx !== -1) return 60 - Math.min(subIdx, 20);

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < text.length && qi < q.length; ti++) {
    if (text[ti] === q[qi]) {
      qi++;
      consecutive++;
      score += 4 + Math.min(consecutive * 2, 10);
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}

export function filterCommands(actions: CommandAction[], query: string): CommandAction[] {
  const q = query.trim();
  if (!q) return actions.filter((a) => !a.disabled);
  return actions
    .filter((a) => !a.disabled)
    .map((action) => {
      const haystack = [action.title, action.subtitle ?? '', ...(action.keywords ?? [])].join(' ');
      const titleScore = fuzzyScore(q, action.title) * 1.4;
      const fullScore = fuzzyScore(q, haystack);
      return { action, score: Math.max(titleScore, fullScore) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.action);
}

export interface CommandPaletteProps {
  actions: CommandAction[];
}

export function CommandPalette({ actions }: CommandPaletteProps) {
  const locale = useAppStore((s) => s.locale);
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const t = useT(locale);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => filterCommands(actions, query), [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const groupLabels: Record<CommandAction['group'], string> = {
    document: t.palette.groupDocument,
    view: t.palette.groupView,
    mode: t.palette.groupMode,
    theme: t.palette.groupTheme,
    tools: t.palette.groupTools,
  };

  const runAction = (action: CommandAction) => {
    setOpen(false);
    action.onExecute();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) =>
        filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[selectedIndex];
      if (target) runAction(target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh]"
      style={{ backgroundColor: 'var(--bg-backdrop)', backdropFilter: 'blur(4px)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      data-testid="command-palette-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.actions.commandPalette}
        className="flex w-full max-w-lg flex-col overflow-hidden rounded-xl border"
        style={{
          backgroundColor: 'var(--bg-surface-elevated)',
          borderColor: 'var(--border-default)',
          boxShadow: 'var(--shadow-modal)',
        }}
        data-testid="command-palette"
      >
        {/* Search Input */}
        <div
          className="flex items-center gap-2.5 border-b px-3.5 py-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search size={15} style={{ color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t.palette.placeholder}
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: 'var(--text-primary)' }}
            data-testid="command-palette-input"
          />
          <span className="kbd-chip">Esc</span>
        </div>

        {/* Results */}
        <div className="max-h-[320px] overflow-y-auto p-1.5" role="listbox">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              {t.palette.noResults}
            </div>
          ) : (
            filtered.map((action, idx) => {
              const selected = idx === selectedIndex;
              return (
                <button
                  key={action.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => runAction(action)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--accent-soft)' : 'transparent',
                    color: selected ? 'var(--accent-text)' : 'var(--text-primary)',
                  }}
                  data-testid={`palette-item-${action.id}`}
                >
                  {action.icon && (
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                      style={{
                        backgroundColor: selected ? 'transparent' : 'var(--bg-input)',
                        color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
                    >
                      {action.icon}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">{action.title}</div>
                    {action.subtitle && (
                      <div
                        className="truncate text-[10.5px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {action.subtitle}
                      </div>
                    )}
                  </div>
                  <span
                    className="hidden text-[10px] sm:inline"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {groupLabels[action.group]}
                  </span>
                  {action.shortcut && <span className="kbd-chip">{action.shortcut}</span>}
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div
          className="flex items-center gap-4 border-t px-3.5 py-2 text-[10.5px]"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
            backgroundColor: 'var(--bg-app)',
          }}
        >
          <span className="flex items-center gap-1">
            <span className="kbd-chip">↑↓</span>
            {t.palette.hintNavigate}
          </span>
          <span className="flex items-center gap-1">
            <span className="kbd-chip">
              <CornerDownLeft size={9} />
            </span>
            {t.palette.hintRun}
          </span>
          <span className="flex items-center gap-1">
            <span className="kbd-chip">Esc</span>
            {t.palette.hintClose}
          </span>
        </div>
      </div>
    </div>
  );
}
