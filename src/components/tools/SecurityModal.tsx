import { useEffect, useMemo, useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import {
  decryptPdf,
  encryptPdf,
  isTauriEnvironment,
  sanitizePdf,
} from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { SecurityOptions } from '@/types/pdf';

export interface SecurityModalProps {
  open?: boolean;
  initialTab?: 'encrypt' | 'decrypt' | 'sanitize';
  onClose?: () => void;
}

export function SecurityModal({
  open = true,
  initialTab = 'encrypt',
  onClose,
}: SecurityModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [tab, setTab] = useState<'encrypt' | 'decrypt' | 'sanitize'>(initialTab);
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);

  // Encrypt state
  const [sec, setSec] = useState<SecurityOptions>({
    userPassword: '',
    ownerPassword: '',
    allowPrint: true,
    allowCopy: true,
    allowModify: false,
    allowAnnotate: true,
  });
  const [confirmUserPwd, setConfirmUserPwd] = useState('');

  // Decrypt state
  const [unlockPassword, setUnlockPassword] = useState('');

  // Sanitize checklist (informational)
  const [sanitizeItems, setSanitizeItems] = useState({
    metadata: true,
    xmp: true,
    javascript: true,
    annotations: true,
  });

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !activeTab) return null;

  const isDesktop = isTauriEnvironment();

  const handleEncrypt = async () => {
    if (!sec.userPassword && !sec.ownerPassword) {
      pushToast('warning', zh ? '请至少设置打开密码或权限密码' : 'Set at least a user or owner password.');
      return;
    }
    if (sec.userPassword && sec.userPassword !== confirmUserPwd) {
      pushToast('warning', zh ? '两次输入的打开密码不一致' : 'User passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const nextBytes = await encryptPdf(activeTab.bytes, sec);
      updateTabBytes(activeTab.id, nextBytes, { dirty: true, encrypted: true });
      pushToast('success', zh ? '已成功加密 PDF 文档' : 'PDF encrypted successfully.');
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Encryption failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDecrypt = async () => {
    if (!unlockPassword) {
      pushToast('warning', zh ? '请输入文档密码' : 'Enter the PDF password.');
      return;
    }
    setBusy(true);
    try {
      const nextBytes = await decryptPdf(activeTab.bytes, unlockPassword);
      updateTabBytes(activeTab.id, nextBytes, { dirty: true, encrypted: false });
      pushToast('success', zh ? '已移除 PDF 密码保护' : 'PDF unlocked successfully.');
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Decryption failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSanitize = async () => {
    setBusy(true);
    try {
      const nextBytes = await sanitizePdf(activeTab.bytes);
      updateTabBytes(activeTab.id, nextBytes, {
        metadata: {
          title: '',
          author: '',
          subject: '',
          keywords: '',
          creator: '',
          producer: '',
          pdfVersion: activeTab.metadata.pdfVersion,
        },
        dirty: true,
      });
      pushToast('success', zh ? '已清理文档隐私与隐藏内容' : 'Document sanitized successfully.');
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Sanitize failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '安全与权限' : 'Security & Permissions'}
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border"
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
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <ShieldCheck size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '安全、权限与脱敏' : 'Security & Permissions'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {activeTab.name} ·{' '}
                {activeTab.encrypted
                  ? zh
                    ? '当前已加密'
                    : 'Currently encrypted'
                  : zh
                    ? '未加密'
                    : 'Unencrypted'}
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

        {/* Tabs */}
        <div className="border-b px-5 py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="grid grid-cols-3 gap-1 rounded-xl p-1" style={{ backgroundColor: 'var(--bg-input)' }}>
            {([
              ['encrypt', zh ? '加密保护' : 'Encrypt', Lock],
              ['decrypt', zh ? '解密解锁' : 'Unlock', Unlock],
              ['sanitize', zh ? '深度清理' : 'Sanitize', Sparkles],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: tab === id ? 'var(--bg-surface)' : 'transparent',
                  color: tab === id ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: tab === id ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                <Icon size={13} />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
          {!isDesktop && tab !== 'sanitize' && (
            <div
              className="rounded-xl border px-3.5 py-2.5 text-xs"
              style={{
                backgroundColor: 'var(--warning-soft)',
                borderColor: 'var(--warning)',
                color: 'var(--warning)',
              }}
            >
              {zh
                ? '提示：浏览器预览模式下加密/解密需要 Tauri 桌面端 Rust 引擎支持。'
                : 'Note: Encryption and decryption require the Tauri desktop Rust backend.'}
            </div>
          )}

          {tab === 'encrypt' && (
            <>
              <div className="flex flex-col gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{zh ? '打开密码（用户密码）' : 'Open Password (User)'}</span>
                  <div className="relative">
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={sec.userPassword ?? ''}
                      onChange={(e) => setSec((p) => ({ ...p, userPassword: e.target.value }))}
                      placeholder={zh ? '留空表示打开时无需密码' : 'Optional — required to open'}
                      className="w-full rounded-lg border px-3 py-1.5 pr-9 outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      className="absolute top-1/2 right-2 -translate-y-1/2 opacity-60 hover:opacity-100"
                      aria-label="Toggle password visibility"
                    >
                      {showPwd ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </label>

                {sec.userPassword && (
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '确认打开密码' : 'Confirm Open Password'}</span>
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={confirmUserPwd}
                      onChange={(e) => setConfirmUserPwd(e.target.value)}
                      className="rounded-lg border px-3 py-1.5 outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                )}

                <label className="flex flex-col gap-1">
                  <span className="font-medium">{zh ? '权限密码（所有者密码）' : 'Permissions Password (Owner)'}</span>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={sec.ownerPassword ?? ''}
                    onChange={(e) => setSec((p) => ({ ...p, ownerPassword: e.target.value }))}
                    placeholder={zh ? '用于保护下方权限限制' : 'Protects permission settings below'}
                    className="rounded-lg border px-3 py-1.5 outline-none"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  />
                </label>
              </div>

              <div
                className="flex flex-col gap-2 rounded-xl border p-3.5 text-xs"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              >
                <span className="font-semibold">{zh ? '文档权限设置' : 'Document Permissions'}</span>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ['allowPrint', zh ? '允许打印' : 'Allow Printing'],
                    ['allowCopy', zh ? '允许复制文本' : 'Allow Copying'],
                    ['allowModify', zh ? '允许编辑内容' : 'Allow Editing'],
                    ['allowAnnotate', zh ? '允许批注表单' : 'Allow Annotations'],
                  ] as [keyof SecurityOptions, string][]).map(([key, label]) => (
                    <label key={key} className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(sec[key])}
                        onChange={(e) => setSec((p) => ({ ...p, [key]: e.target.checked }))}
                        className="accent-[var(--accent)]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'decrypt' && (
            <div className="flex flex-col gap-3 text-xs">
              <p style={{ color: 'var(--text-secondary)' }}>
                {zh
                  ? '输入当前文档的打开密码或权限密码，解锁后将生成无密码版本。'
                  : 'Enter the document password to permanently remove encryption and permission locks.'}
              </p>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{zh ? '文档密码' : 'PDF Password'}</span>
                <div className="relative">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={unlockPassword}
                    onChange={(e) => setUnlockPassword(e.target.value)}
                    className="w-full rounded-lg border px-3 py-2 pr-9 outline-none"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute top-1/2 right-2 -translate-y-1/2 opacity-60 hover:opacity-100"
                    aria-label="Toggle password visibility"
                  >
                    {showPwd ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </label>
            </div>
          )}

          {tab === 'sanitize' && (
            <div className="flex flex-col gap-3 text-xs">
              <p style={{ color: 'var(--text-secondary)' }}>
                {zh
                  ? '一键清除文档中的隐藏隐私数据，适合对外分享前使用：'
                  : 'Remove hidden sensitive data before sharing this document externally:'}
              </p>
              <div
                className="flex flex-col gap-2.5 rounded-xl border p-4"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              >
                {([
                  ['metadata', zh ? '标准元数据（作者、标题、主题、创建器）' : 'Document Info metadata (author, title, creator)'],
                  ['xmp', zh ? '隐藏 XMP XML 流数据' : 'Hidden XMP XML metadata streams'],
                  ['javascript', zh ? '嵌入式 JavaScript 动作与自动脚本' : 'Embedded JavaScript & open actions'],
                  ['annotations', zh ? '隐藏批注、评论与修订元数据' : 'Annotation & review metadata'],
                ] as [keyof typeof sanitizeItems, string][]).map(([key, label]) => (
                  <label key={key} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={sanitizeItems[key]}
                      onChange={(e) => setSanitizeItems((p) => ({ ...p, [key]: e.target.checked }))}
                      className="accent-[var(--accent)]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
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
            disabled={busy}
            onClick={() =>
              void (tab === 'encrypt'
                ? handleEncrypt()
                : tab === 'decrypt'
                  ? handleDecrypt()
                  : handleSanitize())
            }
            className="rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {busy
              ? zh
                ? '处理中…'
                : 'Processing…'
              : tab === 'encrypt'
                ? zh
                  ? '应用加密'
                  : 'Encrypt PDF'
                : tab === 'decrypt'
                  ? zh
                    ? '解锁文档'
                    : 'Unlock PDF'
                  : zh
                    ? '立即清理'
                    : 'Sanitize PDF'}
          </button>
        </div>
      </div>
    </div>
  );
}
