import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  formatBytesCompact,
  parseRichNotes,
  validateSafeUrlClient,
} from '@/lib/updater';
import { UpdateModal, UpdatePopup } from '@/components/tools';

describe('updater helpers', () => {
  it('validates safe URLs and rejects insecure or javascript schemes', () => {
    expect(validateSafeUrlClient('https://example.com/mirror/')).toBe('https://example.com/mirror');
    expect(validateSafeUrlClient('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
    expect(validateSafeUrlClient('http://localhost:3000')).toBe('http://localhost:3000');
    expect(validateSafeUrlClient('')).toBe('');
    expect(() => validateSafeUrlClient('http://evil.com')).toThrow();
    expect(() => validateSafeUrlClient('javascript:alert(1)')).toThrow();
  });

  it('formats byte sizes cleanly', () => {
    expect(formatBytesCompact(0)).toBe('0 B');
    expect(formatBytesCompact(512)).toBe('512 B');
    expect(formatBytesCompact(2048)).toBe('2.0 KB');
    expect(formatBytesCompact(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('parses markdown and HTML release notes while stripping script/style tags', () => {
    const mdBlocks = parseRichNotes(
      '### Added\n- 支持 **增量补丁** 和 `qbsdiff`\n- 详见 [Release](https://example.com)\n```\ncargo test\n```',
    );
    expect(mdBlocks[0]).toEqual({
      type: 'heading',
      level: 3,
      spans: [{ text: 'Added', style: 'normal' }],
    });
    expect(mdBlocks[1].type).toBe('list');
    expect(mdBlocks[3]).toEqual({ type: 'code', text: 'cargo test' });

    const htmlBlocks = parseRichNotes(
      '<h2>v0.2.0</h2><script>bad()</script><style>body{}</style><p>修复 <strong>HTML</strong> &amp; <code>&lt;ok&gt;</code></p>',
    );
    expect(htmlBlocks).toHaveLength(2);
    expect(htmlBlocks[0].type).toBe('heading');
    expect(htmlBlocks[1]).toEqual({
      type: 'paragraph',
      spans: [
        { text: '修复 ', style: 'normal' },
        { text: 'HTML', style: 'bold' },
        { text: ' & ', style: 'normal' },
        { text: '<ok>', style: 'code' },
      ],
    });
  });
});

describe('UpdateModal & UpdatePopup', () => {
  it('renders available delta update actions and settings controls', () => {
    const onCheckUpdate = vi.fn();
    const onDownloadUpdate = vi.fn();
    const onSaveSettings = vi.fn().mockResolvedValue(undefined);
    const onResetSettings = vi.fn().mockResolvedValue(undefined);

    render(
      createElement(UpdateModal, {
        open: true,
        currentVersion: '0.1.0',
        settings: { autoCheckUpdates: true, updateBaseUrl: '' },
        checkResult: {
          upToDate: false,
          currentVersion: '0.1.0',
          targetVersion: '0.2.0',
          downloadSize: 131072,
          isDeltaPatch: true,
          notesUrl: 'https://github.com/sysfox-dev/PDF-ToolKit/releases/tag/v0.2.0',
          releaseNotes: '### Added\n- Fast delta patch',
          shell: {
            version: '0.2.0',
            file: 'PDF-Toolkit-0.2.0-win-x64-portable.exe',
            size: 15000000,
            sha256: 'abc',
            url: 'https://example.com/app.exe',
            patches: {},
          },
        },
        statusText: '',
        busy: false,
        progress: null,
        stagedPath: null,
        onCheckUpdate,
        onDownloadUpdate,
        onInstallRestart: vi.fn(),
        onSaveSettings,
        onResetSettings,
      }),
    );

    expect(screen.getByTestId('update-modal')).toBeTruthy();
    expect(screen.getByTestId('release-notes-view')).toBeTruthy();
    fireEvent.click(screen.getByTestId('update-check-btn'));
    fireEvent.click(screen.getByTestId('update-download-btn'));
    expect(onCheckUpdate).toHaveBeenCalledTimes(1);
    expect(onDownloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('triggers goUpdate when clicking UpdatePopup CTA', () => {
    const onGoUpdate = vi.fn();
    const onDismiss = vi.fn();
    render(
      createElement(UpdatePopup, {
        open: true,
        title: '发现新版本 v0.2.0',
        description: '增量补丁 128.0 KB，点击前往更新',
        onDismiss,
        onGoUpdate,
      }),
    );
    fireEvent.click(screen.getByTestId('update-popup-go-btn'));
    expect(onGoUpdate).toHaveBeenCalledTimes(1);
  });
});
