import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import {
  formatBytesCompact,
  openExternalUrl,
  type AppSettings,
  type HostUpdateCheckResult,
} from '@/lib/updater';
import { ReleaseNotesView } from './ReleaseNotesView';

export interface UpdateModalProps {
  open?: boolean;
  onClose?: () => void;
  currentVersion: string;
  settings: AppSettings;
  checkResult: HostUpdateCheckResult | null;
  statusText: string;
  busy: boolean;
  progress: number | null;
  stagedPath: string | null;
  onCheckUpdate: () => void;
  onDownloadUpdate: () => void;
  onInstallRestart: () => void;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onResetSettings: () => Promise<void>;
}

export function UpdateModal({
  open = true,
  onClose,
  currentVersion,
  settings,
  checkResult,
  statusText,
  busy,
  progress,
  stagedPath,
  onCheckUpdate,
  onDownloadUpdate,
  onInstallRestart,
  onSaveSettings,
  onResetSettings,
}: UpdateModalProps) {
  const locale = useAppStore((s) => s.locale);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);
  const t = useT(locale);

  const [autoCheck, setAutoCheck] = useState(settings.autoCheckUpdates);
  const [baseUrl, setBaseUrl] = useState(settings.updateBaseUrl);
  const [saveFeedback, setSaveFeedback] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [saving, setSaving] = useState(false);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    setAutoCheck(settings.autoCheckUpdates);
    setBaseUrl(settings.updateBaseUrl);
    setSaveFeedback(null);
  }, [open, settings.autoCheckUpdates, settings.updateBaseUrl]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setSaveFeedback(null);
    try {
      await onSaveSettings({
        autoCheckUpdates: autoCheck,
        updateBaseUrl: baseUrl.trim(),
      });
      setSaveFeedback({ text: t.updater.saved, tone: 'ok' });
    } catch (err) {
      setSaveFeedback({
        text: err instanceof Error ? err.message : String(err),
        tone: 'err',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setSaveFeedback(null);
    try {
      setBaseUrl('');
      await onResetSettings();
      setSaveFeedback({ text: t.updater.resetDone, tone: 'ok' });
    } catch (err) {
      setSaveFeedback({
        text: err instanceof Error ? err.message : String(err),
        tone: 'err',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleOpenNotes = async () => {
    if (!checkResult?.notesUrl) return;
    try {
      await openExternalUrl(checkResult.notesUrl);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err));
    }
  };

  const hasUpdate = Boolean(checkResult && !checkResult.upToDate);
  const displayStatus =
    statusText ||
    (checkResult
      ? checkResult.upToDate
        ? `${t.updater.upToDate} v${currentVersion}`
        : checkResult.isDeltaPatch
          ? `${t.updater.updateFoundPrefix} v${checkResult.targetVersion} (${t.updater.deltaPatch} ${formatBytesCompact(checkResult.downloadSize)})`
          : `${t.updater.updateFoundPrefix} v${checkResult.targetVersion} (${formatBytesCompact(checkResult.downloadSize)})`
      : t.updater.readyHint);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(2px)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      data-testid="update-modal"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-[600px] flex-col overflow-hidden rounded-xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-default)',
          boxShadow: 'var(--shadow-popover)',
        }}
        role="dialog"
        aria-modal="true"
        aria-label={t.updater.title}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Settings2 size={15} />
            </div>
            <div>
              <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {t.updater.title}
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                PDF-Toolkit v{currentVersion}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="shell-icon-btn h-7 w-7"
            aria-label={t.actions.close}
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          {/* Card 1: Host App Updater */}
          <section
            className="flex flex-col gap-3 rounded-xl border p-4"
            style={{
              backgroundColor: 'var(--bg-app)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    PDF-Toolkit v{currentVersion}
                  </span>
                  {checkResult?.upToDate && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                      style={{ backgroundColor: 'rgba(22, 163, 74, 0.12)', color: 'var(--success)' }}
                    >
                      <CheckCircle2 size={11} />
                      {t.updater.upToDate}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  {displayStatus}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {checkResult?.notesUrl && (
                  <button
                    type="button"
                    onClick={handleOpenNotes}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                    style={{
                      borderColor: 'var(--border-default)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <ExternalLink size={12.5} />
                    {t.updater.releaseNotes}
                  </button>
                )}

                {stagedPath ? (
                  <button
                    type="button"
                    onClick={onInstallRestart}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-white transition-opacity hover:opacity-90"
                    style={{ backgroundColor: 'var(--accent)' }}
                    data-testid="update-restart-btn"
                  >
                    <RefreshCw size={12.5} />
                    {t.updater.restartToApply}
                  </button>
                ) : (
                  hasUpdate && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onDownloadUpdate}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                      style={{ backgroundColor: 'var(--accent)' }}
                      data-testid="update-download-btn"
                    >
                      <Download size={12.5} />
                      {checkResult?.isDeltaPatch ? t.updater.downloadPatch : t.updater.downloadUpdate}
                    </button>
                  )
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={onCheckUpdate}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                  style={{
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                  data-testid="update-check-btn"
                >
                  <RefreshCw size={12.5} className={busy ? 'animate-spin' : ''} />
                  {t.updater.checkNow}
                </button>
              </div>
            </div>

            {/* Progress bar */}
            <div
              className="h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--bg-surface-active)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${progress !== null ? Math.max(0, Math.min(100, progress)) : 0}%`,
                  backgroundColor: 'var(--accent)',
                }}
              />
            </div>

            {/* Rich release notes */}
            {checkResult?.releaseNotes?.trim() && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  {t.updater.releaseNotes}
                </span>
                <ReleaseNotesView notes={checkResult.releaseNotes} />
              </div>
            )}
          </section>

          {/* Card 2: Update Settings */}
          <section
            className="flex flex-col gap-3 rounded-xl border p-4"
            style={{
              backgroundColor: 'var(--bg-app)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <h3
              className="border-b pb-2 text-xs font-semibold"
              style={{ color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
            >
              {t.updater.settingsTitle}
            </h3>

            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {t.updater.autoCheckLabel}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={autoCheck}
                onClick={() => setAutoCheck((v) => !v)}
                className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                style={{
                  backgroundColor: autoCheck ? 'var(--accent)' : 'var(--border-default)',
                }}
                data-testid="update-autocheck-toggle"
              >
                <span
                  className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform"
                  style={{ transform: autoCheck ? 'translateX(16px)' : 'translateX(0)' }}
                />
              </button>
            </label>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="update-base-url-input"
                className="text-xs"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t.updater.customBaseUrl}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="update-base-url-input"
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={t.updater.defaultMirrorPlaceholder}
                  className="h-8 min-w-[200px] flex-1 rounded-lg border px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                  data-testid="update-baseurl-input"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleReset}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                  style={{
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <RotateCcw size={12} />
                  {t.updater.restoreDefault}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)' }}
                  data-testid="update-save-settings-btn"
                >
                  <Save size={12} />
                  {t.updater.saveSettings}
                </button>
              </div>
              {saveFeedback && (
                <p
                  className="text-[11px] font-medium"
                  style={{ color: saveFeedback.tone === 'err' ? 'var(--danger)' : 'var(--success)' }}
                >
                  {saveFeedback.text}
                </p>
              )}
              <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {t.updater.mirrorHint}
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
