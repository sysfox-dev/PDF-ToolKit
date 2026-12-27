import { useMemo } from 'react';
import { parseRichNotes, type NoteSpan } from '@/lib/updater';

function renderSpans(spans: NoteSpan[]) {
  return spans.map((span, idx) => {
    switch (span.style) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {span.text}
          </strong>
        );
      case 'italic':
        return <em key={idx}>{span.text}</em>;
      case 'code':
        return (
          <code
            key={idx}
            className="rounded px-1 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--bg-surface-active)',
              color: 'var(--text-primary)',
            }}
          >
            {span.text}
          </code>
        );
      case 'link':
        return (
          <span key={idx} className="font-medium underline" style={{ color: 'var(--accent-text)' }}>
            {span.text}
          </span>
        );
      default:
        return <span key={idx}>{span.text}</span>;
    }
  });
}

export function ReleaseNotesView({ notes }: { notes: string }) {
  const blocks = useMemo(() => parseRichNotes(notes), [notes]);
  if (blocks.length === 0) return null;

  return (
    <div
      className="max-h-52 overflow-y-auto rounded-lg border px-3 py-2.5 text-xs leading-relaxed"
      style={{
        backgroundColor: 'var(--bg-input)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-secondary)',
      }}
      data-testid="release-notes-view"
    >
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading': {
            const cls =
              block.level === 1
                ? 'text-[14px]'
                : block.level === 2
                  ? 'text-[13px]'
                  : 'text-[12px]';
            return (
              <div
                key={idx}
                className={`${idx > 0 ? 'mt-2.5' : ''} mb-1.5 font-semibold ${cls} ${block.level <= 2 ? 'border-b pb-1' : ''}`}
                style={{
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {renderSpans(block.spans)}
              </div>
            );
          }
          case 'paragraph':
            return (
              <p key={idx} className="mb-1.5 whitespace-pre-wrap">
                {renderSpans(block.spans)}
              </p>
            );
          case 'list':
            return (
              <div
                key={idx}
                className="mb-1 flex items-start gap-2"
                style={{ paddingLeft: `${block.depth * 14}px` }}
              >
                {block.ordered !== null ? (
                  <span
                    className="w-4 shrink-0 text-right font-semibold tabular-nums"
                    style={{ color: 'var(--accent)' }}
                  >
                    {block.ordered}.
                  </span>
                ) : (
                  <span
                    className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: block.depth === 0 ? 'var(--accent)' : 'var(--text-muted)' }}
                  />
                )}
                <div className="min-w-0 flex-1">{renderSpans(block.spans)}</div>
              </div>
            );
          case 'quote':
            return (
              <div
                key={idx}
                className="my-1.5 border-l-2 pl-2.5"
                style={{ borderColor: 'var(--accent)', color: 'var(--text-muted)' }}
              >
                {renderSpans(block.spans)}
              </div>
            );
          case 'code':
            return (
              <pre
                key={idx}
                className="my-1.5 overflow-x-auto rounded-md border px-2.5 py-2 font-mono text-[11px]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {block.text}
              </pre>
            );
          case 'rule':
            return (
              <hr
                key={idx}
                className="my-2 border-t"
                style={{ borderColor: 'var(--border-default)' }}
              />
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
