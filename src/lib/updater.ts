import { isTauriEnvironment } from './tauri-bridge';

export interface AppSettings {
  autoCheckUpdates: boolean;
  updateBaseUrl: string;
}

export interface PatchEntry {
  file: string;
  size: number;
  sha256: string;
  url: string;
}

export interface ShellAssetManifest {
  version: string;
  file: string;
  size: number;
  sha256: string;
  url: string;
  patches: Record<string, PatchEntry>;
}

export interface HostUpdateCheckResult {
  upToDate: boolean;
  currentVersion: string;
  targetVersion: string;
  downloadSize: number;
  isDeltaPatch: boolean;
  notesUrl: string;
  releaseNotes: string;
  shell: ShellAssetManifest | null;
}

export interface UpdateProgressPayload {
  percent: number;
  message: string;
}

const DEFAULT_SETTINGS: AppSettings = {
  autoCheckUpdates: true,
  updateBaseUrl: '',
};

const STORAGE_KEY = 'pdf-toolkit:update-settings';

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function getUpdateSettings(): Promise<AppSettings> {
  if (isTauriEnvironment()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AppSettings>('get_update_settings');
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        autoCheckUpdates:
          typeof parsed.autoCheckUpdates === 'boolean' ? parsed.autoCheckUpdates : true,
        updateBaseUrl: typeof parsed.updateBaseUrl === 'string' ? parsed.updateBaseUrl : '',
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return { ...DEFAULT_SETTINGS };
}

export async function saveUpdateSettings(settings: AppSettings): Promise<AppSettings> {
  if (isTauriEnvironment()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AppSettings>('save_update_settings', { settings });
  }
  const trimmed = settings.updateBaseUrl.trim().replace(/\/+$/, '');
  if (trimmed) {
    validateSafeUrlClient(trimmed);
  }
  const normalized: AppSettings = {
    autoCheckUpdates: Boolean(settings.autoCheckUpdates),
    updateBaseUrl: trimmed,
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage write errors
  }
  return normalized;
}

export function validateSafeUrlClient(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL 格式无效');
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (!isHttps && !isLocalHttp) {
    throw new Error('仅允许 https://（或本地调试 http://localhost）');
  }
  return trimmed.replace(/\/+$/, '');
}

export async function checkAppUpdate(
  updateBaseUrl?: string,
): Promise<HostUpdateCheckResult> {
  if (!isTauriEnvironment()) {
    throw new Error('浏览器预览模式不支持内置更新检查，请使用桌面客户端');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<HostUpdateCheckResult>('check_app_update', {
    updateBaseUrl: updateBaseUrl !== undefined ? updateBaseUrl : null,
  });
}

export async function downloadAppUpdate(
  shell: ShellAssetManifest,
  updateBaseUrl?: string,
  onProgress?: (payload: UpdateProgressPayload) => void,
): Promise<string> {
  if (!isTauriEnvironment()) {
    throw new Error('浏览器预览模式不支持内置更新下载');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');
  let unlisten: (() => void) | undefined;
  if (onProgress) {
    unlisten = await listen<UpdateProgressPayload>('update-progress', (event) => {
      onProgress(event.payload);
    });
  }
  try {
    return await invoke<string>('download_app_update', {
      shell,
      updateBaseUrl: updateBaseUrl !== undefined ? updateBaseUrl : null,
    });
  } finally {
    unlisten?.();
  }
}

export async function installAppUpdateAndRestart(stagedPath: string): Promise<void> {
  if (!isTauriEnvironment()) {
    throw new Error('浏览器预览模式不支持原地替换重启');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('install_app_update_and_restart', { stagedPath });
}

export async function openExternalUrl(url: string): Promise<void> {
  const safe = validateSafeUrlClient(url);
  if (!safe) throw new Error('URL 不能为空');
  if (isTauriEnvironment()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<void>('open_external_url', { url: safe });
    return;
  }
  window.open(safe, '_blank', 'noopener,noreferrer');
}

/* ------------------------------------------------------------------ */
/* Safe Rich Text Notes Parser (mirrors FF-PowerMeter richtext.rs)    */
/* ------------------------------------------------------------------ */

export type NoteSpanStyle = 'normal' | 'bold' | 'italic' | 'code' | 'link';

export interface NoteSpan {
  text: string;
  style: NoteSpanStyle;
}

export type NoteBlock =
  | { type: 'heading'; level: number; spans: NoteSpan[] }
  | { type: 'paragraph'; spans: NoteSpan[] }
  | { type: 'list'; depth: number; ordered: number | null; spans: NoteSpan[] }
  | { type: 'code'; text: string }
  | { type: 'quote'; spans: NoteSpan[] }
  | { type: 'rule' };

function stripDangerousHtml(input: string): string {
  return input
    .replace(/^\uFEFF/, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|ndash|mdash|hellip);/gi, (m, ent: string) => {
    const lower = ent.toLowerCase();
    switch (lower) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      case 'nbsp':
        return ' ';
      case 'ndash':
        return '–';
      case 'mdash':
        return '—';
      case 'hellip':
        return '…';
      default: {
        if (lower.startsWith('#x')) {
          const code = Number.parseInt(lower.slice(2), 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : m;
        }
        if (lower.startsWith('#')) {
          const code = Number.parseInt(lower.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : m;
        }
        return m;
      }
    }
  });
}

function containsHtmlTags(s: string): boolean {
  return /<(?:h[1-6]|p|ul|ol|li|br|pre|code|strong|b|em|i|a|blockquote|div|hr)(?:\s|>|\/)/i.test(s);
}

function pushSpan(spans: NoteSpan[], text: string, style: NoteSpanStyle) {
  if (!text) return;
  const last = spans[spans.length - 1];
  if (last && last.style === style) {
    last.text += text;
  } else {
    spans.push({ text, style });
  }
}

function trimSpans(spans: NoteSpan[]): NoteSpan[] {
  while (spans.length > 0) {
    const t = spans[0].text.trimStart();
    if (!t) spans.shift();
    else {
      spans[0] = { ...spans[0], text: t };
      break;
    }
  }
  while (spans.length > 0) {
    const t = spans[spans.length - 1].text.trimEnd();
    if (!t) spans.pop();
    else {
      spans[spans.length - 1] = { ...spans[spans.length - 1], text: t };
      break;
    }
  }
  return spans;
}

function parseMdInline(input: string): NoteSpan[] {
  const spans: NoteSpan[] = [];
  let buf = '';
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i) {
        pushSpan(spans, buf, 'normal');
        buf = '';
        pushSpan(spans, input.slice(i + 1, end), 'code');
        i = end + 1;
        continue;
      }
    }
    if (ch === '*' && input[i + 1] === '*') {
      const end = input.indexOf('**', i + 2);
      if (end > i) {
        pushSpan(spans, buf, 'normal');
        buf = '';
        pushSpan(spans, input.slice(i + 2, end), 'bold');
        i = end + 2;
        continue;
      }
    }
    if (ch === '[') {
      const closeBr = input.indexOf(']', i + 1);
      if (closeBr > i && input[closeBr + 1] === '(') {
        const closeP = input.indexOf(')', closeBr + 2);
        if (closeP > closeBr + 1) {
          pushSpan(spans, buf, 'normal');
          buf = '';
          pushSpan(spans, input.slice(i + 1, closeBr), 'link');
          i = closeP + 1;
          continue;
        }
      }
    }
    buf += ch;
    i += 1;
  }
  pushSpan(spans, buf, 'normal');
  return trimSpans(spans);
}

function parseMarkdown(input: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let inFence = false;
  let fenceBuf: string[] = [];

  for (const rawLine of input.split('\n')) {
    const trimmedStart = rawLine.trimStart();
    if (trimmedStart.startsWith('```')) {
      if (inFence) {
        blocks.push({ type: 'code', text: fenceBuf.join('\n') });
        fenceBuf = [];
        inFence = false;
      } else {
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(rawLine);
      continue;
    }
    const t = rawLine.trim();
    if (!t) continue;
    if (t === '---' || t === '***' || t === '___') {
      blocks.push({ type: 'rule' });
      continue;
    }
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(t);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        spans: parseMdInline(headingMatch[2].trim()),
      });
      continue;
    }
    if (t.startsWith('> ')) {
      blocks.push({ type: 'quote', spans: parseMdInline(t.slice(2)) });
      continue;
    }
    const indent = rawLine.length - trimmedStart.length;
    const depth = Math.min(4, Math.floor(indent / 2));
    if (
      trimmedStart.startsWith('- ') ||
      trimmedStart.startsWith('* ') ||
      trimmedStart.startsWith('+ ')
    ) {
      blocks.push({
        type: 'list',
        depth,
        ordered: null,
        spans: parseMdInline(trimmedStart.slice(2)),
      });
      continue;
    }
    const ordMatch = /^(\d+)\.\s+(.*)$/.exec(trimmedStart);
    if (ordMatch) {
      blocks.push({
        type: 'list',
        depth,
        ordered: Number.parseInt(ordMatch[1], 10),
        spans: parseMdInline(ordMatch[2]),
      });
      continue;
    }
    blocks.push({ type: 'paragraph', spans: parseMdInline(t) });
  }
  if (inFence && fenceBuf.length > 0) {
    blocks.push({ type: 'code', text: fenceBuf.join('\n') });
  }
  return blocks;
}

function parseHtml(input: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let curSpans: NoteSpan[] = [];
  let curKind: 'paragraph' | 'heading' | 'list' | 'quote' = 'paragraph';
  let curLevel = 2;
  let curLiDepth = 0;
  let curLiOrd: number | null = null;
  const listStack: Array<{ ordered: boolean; count: number }> = [];
  let boldD = 0;
  let italicD = 0;
  let codeD = 0;
  let linkD = 0;
  let inPre = false;
  let preBuf = '';
  let inQuote = false;

  const activeStyle = (): NoteSpanStyle => {
    if (codeD > 0) return 'code';
    if (linkD > 0) return 'link';
    if (boldD > 0) return 'bold';
    if (italicD > 0) return 'italic';
    return 'normal';
  };

  const flush = () => {
    const trimmed = trimSpans(curSpans);
    curSpans = [];
    if (trimmed.length === 0) {
      curKind = 'paragraph';
      return;
    }
    if (curKind === 'heading') {
      blocks.push({ type: 'heading', level: Math.min(6, Math.max(1, curLevel)), spans: trimmed });
    } else if (curKind === 'list') {
      blocks.push({ type: 'list', depth: curLiDepth, ordered: curLiOrd, spans: trimmed });
    } else if (curKind === 'quote') {
      blocks.push({ type: 'quote', spans: trimmed });
    } else {
      blocks.push({ type: 'paragraph', spans: trimmed });
    }
    curKind = 'paragraph';
  };

  const tokenRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(input)) !== null) {
    const full = match[0];
    if (match[1]) {
      const name = match[1].toLowerCase();
      const isClose = full.startsWith('</');
      if (inPre) {
        if (isClose && name === 'pre') {
          inPre = false;
          const text = decodeHtmlEntities(preBuf).replace(/^\n+|\n+$/g, '');
          preBuf = '';
          if (text) blocks.push({ type: 'code', text });
        } else if (name === 'br') {
          preBuf += '\n';
        }
        continue;
      }
      if (/^h[1-6]$/.test(name)) {
        flush();
        if (!isClose) {
          curKind = 'heading';
          curLevel = Number.parseInt(name[1], 10);
        }
      } else if (name === 'p' || name === 'div') {
        flush();
        if (inQuote && !isClose) curKind = 'quote';
      } else if (name === 'br') {
        pushSpan(curSpans, '\n', activeStyle());
      } else if (name === 'hr') {
        flush();
        blocks.push({ type: 'rule' });
      } else if (name === 'ul') {
        flush();
        if (!isClose) listStack.push({ ordered: false, count: 0 });
        else listStack.pop();
      } else if (name === 'ol') {
        flush();
        if (!isClose) listStack.push({ ordered: true, count: 0 });
        else listStack.pop();
      } else if (name === 'li') {
        flush();
        if (!isClose) {
          curKind = 'list';
          curLiDepth = Math.max(0, listStack.length - 1);
          const top = listStack[listStack.length - 1];
          if (top && top.ordered) {
            top.count += 1;
            curLiOrd = top.count;
          } else {
            curLiOrd = null;
          }
        }
      } else if (name === 'blockquote') {
        flush();
        inQuote = !isClose;
        if (inQuote) curKind = 'quote';
      } else if (name === 'pre') {
        flush();
        if (!isClose) {
          inPre = true;
          preBuf = '';
        }
      } else if (name === 'strong' || name === 'b') {
        boldD = isClose ? Math.max(0, boldD - 1) : boldD + 1;
      } else if (name === 'em' || name === 'i') {
        italicD = isClose ? Math.max(0, italicD - 1) : italicD + 1;
      } else if (name === 'code') {
        codeD = isClose ? Math.max(0, codeD - 1) : codeD + 1;
      } else if (name === 'a') {
        linkD = isClose ? Math.max(0, linkD - 1) : linkD + 1;
      }
    } else if (match[2]) {
      if (inPre) {
        preBuf += match[2];
      } else {
        const decoded = decodeHtmlEntities(match[2]);
        const text = codeD > 0 ? decoded : decoded.replace(/\s+/g, ' ');
        if (text) {
          if (curKind === 'paragraph' && inQuote) curKind = 'quote';
          pushSpan(curSpans, text, activeStyle());
        }
      }
    }
  }
  if (inPre && preBuf.trim()) {
    blocks.push({ type: 'code', text: decodeHtmlEntities(preBuf).replace(/^\n+|\n+$/g, '') });
  }
  flush();
  return blocks;
}

export function parseRichNotes(raw: string): NoteBlock[] {
  const cleaned = stripDangerousHtml(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!cleaned.trim()) return [];
  return containsHtmlTags(cleaned) ? parseHtml(cleaned) : parseMarkdown(cleaned);
}
