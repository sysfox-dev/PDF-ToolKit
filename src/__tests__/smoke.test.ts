import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';
import App from '@/App';
import { useAppStore } from '@/store/useAppStore';
import { generateSamplePdf, generateStressTestPdf } from '@/lib/samplePdf';

describe('PDF-Toolkit scaffold smoke tests', () => {
  it('initializes Zustand store with clean defaults', () => {
    const state = useAppStore.getState();
    expect(state.tabs).toEqual([]);
    expect(state.activeTabId).toBeNull();
    expect(state.appMode).toBe('view');
    expect(state.viewMode).toBe('continuous');
    expect(state.readingTheme).toBe('light');
    expect(state.zoom).toBe(1);
    expect(state.locale).toBe('zh-CN');
  });

  it('generates a valid multi-page sample PDF with AcroForm fields', async () => {
    const bytes = await generateSamplePdf();
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(1000);

    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBe(3);
    expect(parsed.getTitle()).toBe('PDF-Toolkit Sample Specification');
    expect(parsed.getForm().getFields().length).toBeGreaterThanOrEqual(4);
  });

  it('generates a valid N-page stress-test PDF', async () => {
    const bytes = await generateStressTestPdf(10);
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBe(10);
  });

  it('renders App shell without errors', async () => {
    await act(async () => {
      render(React.createElement(App));
    });
    expect(screen.getByText('PDF-Toolkit')).toBeTruthy();
    expect(screen.getByText('打开或拖入 PDF / 其他可转换文件')).toBeTruthy();
  });
});
