import React, { useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDownSquare,
  CircleDot,
  Download,
  FileInput,
  PenTool,
  Plus,
  RefreshCw,
  Save,
  TextCursorInput,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { FormFieldItem, ToolId } from '@/types/pdf';
import {
  applyImportedFormData,
  exportFormDataToJson,
  parseAcroFormFields,
  parseFormDataJson,
} from './formUtils';

export interface FormDesignerPanelProps {
  docId: string | null;
  documentName?: string;
  pdfBytes?: Uint8Array | null;
  designerMode: boolean;
  onDesignerModeChange: (enabled: boolean) => void;
  onSaveForm?: (flatten: boolean) => void;
}

const EMPTY_FIELDS: FormFieldItem[] = [];

const FIELD_TOOLS: Array<{ id: ToolId; labelZh: string; labelEn: string; icon: React.ReactNode }> = [
  { id: 'form_text', labelZh: '文本', labelEn: 'Text', icon: <TextCursorInput size={13} /> },
  { id: 'form_checkbox', labelZh: '复选框', labelEn: 'Check', icon: <CheckSquare size={13} /> },
  { id: 'form_radio', labelZh: '单选框', labelEn: 'Radio', icon: <CircleDot size={13} /> },
  { id: 'form_dropdown', labelZh: '下拉', labelEn: 'Select', icon: <ChevronDownSquare size={13} /> },
  { id: 'form_signature', labelZh: '签名框', labelEn: 'Sign', icon: <PenTool size={13} /> },
];

export const FormDesignerPanel: React.FC<FormDesignerPanelProps> = ({
  docId,
  documentName = 'document.pdf',
  pdfBytes,
  designerMode,
  onDesignerModeChange,
  onSaveForm,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [flatten, setFlatten] = useState(false);
  const [newOption, setNewOption] = useState('');
  const [detectStatus, setDetectStatus] = useState<string | null>(null);

  const locale = useAppStore((s) => s.locale);
  const activeTool = useAppStore((s) => s.activeTool);
  const selectedId = useAppStore((s) => s.selectedEditorItemId);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  const setAppMode = useAppStore((s) => s.setAppMode);
  const selectEditorItem = useAppStore((s) => s.selectEditorItem);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const pushToast = useAppStore((s) => s.pushToast);

  const rawFields = useAppStore((s) => (docId ? s.formFieldsByDoc[docId] : undefined));
  const setFormFields = useAppStore((s) => s.setFormFields);
  const updateFormField = useAppStore((s) => s.updateFormField);
  const removeFormField = useAppStore((s) => s.removeFormField);

  const fields = rawFields ?? EMPTY_FIELDS;
  const selectedField = fields.find((f) => f.id === selectedId) ?? null;

  const handleDetect = async () => {
    if (!docId || !pdfBytes) return;
    try {
      const detected = await parseAcroFormFields(pdfBytes);
      setFormFields(docId, detected);
      setDetectStatus(
        locale === 'zh-CN' ? `检测到 ${detected.length} 个表单字段` : `Detected ${detected.length} fields`,
      );
    } catch {
      setDetectStatus(locale === 'zh-CN' ? '表单解析失败' : 'Failed to parse forms');
    }
  };

  const handleExportJson = () => {
    const filename = `${documentName.replace(/\.pdf$/i, '')}-form-data.json`;
    const json = exportFormDataToJson(fields, documentName);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    pushToast(
      'success',
      locale === 'zh-CN' ? `已导出表单数据：${filename}` : `Exported form data: ${filename}`,
    );
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !docId) return;
    try {
      const text = await file.text();
      const data = parseFormDataJson(text);
      const updated = applyImportedFormData(fields, data);
      setFormFields(docId, updated);
      setDetectStatus(locale === 'zh-CN' ? '已导入表单数据' : 'Imported form data');
    } catch {
      setDetectStatus(locale === 'zh-CN' ? 'JSON 格式无效' : 'Invalid JSON file');
    } finally {
      e.target.value = '';
    }
  };

  const handleAddOption = () => {
    if (!docId || !selectedField || !newOption.trim()) return;
    const opts = [...(selectedField.options ?? []), newOption.trim()];
    updateFormField(docId, selectedField.id, { options: opts });
    setNewOption('');
  };

  return (
    <div
      data-testid="form-designer-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 12,
        height: '100%',
        overflowY: 'auto',
        background: 'var(--bg-surface)',
        color: 'var(--text-primary)',
        fontSize: 12,
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        onChange={(e) => void handleImportJson(e)}
        style={{ display: 'none' }}
      />

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
          <FileInput size={14} color="var(--accent)" />
          <span>{locale === 'zh-CN' ? '表单填写与设计' : 'AcroForms'}</span>
        </div>
        {pdfBytes && docId && (
          <button
            type="button"
            title={locale === 'zh-CN' ? '从 PDF 重新识别字段' : 'Re-detect fields'}
            onClick={() => void handleDetect()}
            style={{
              height: 24,
              padding: '0 6px',
              fontSize: 11,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-secondary)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={11} />
            {locale === 'zh-CN' ? '识别' : 'Detect'}
          </button>
        )}
      </div>

      {/* Mode segmented toggle */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          padding: 2,
          borderRadius: 'var(--radius-sm)',
          background: 'var(--bg-input)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <button
          type="button"
          onClick={() => {
            onDesignerModeChange(false);
            setActiveTool('select');
          }}
          style={{
            height: 26,
            border: 'none',
            borderRadius: 4,
            fontSize: 11,
            fontWeight: !designerMode ? 600 : 500,
            background: !designerMode ? 'var(--bg-surface-elevated)' : 'transparent',
            color: !designerMode ? 'var(--accent-text)' : 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          {locale === 'zh-CN' ? '填写模式' : 'Fill Mode'}
        </button>
        <button
          type="button"
          onClick={() => {
            setAppMode('forms');
            onDesignerModeChange(true);
          }}
          style={{
            height: 26,
            border: 'none',
            borderRadius: 4,
            fontSize: 11,
            fontWeight: designerMode ? 600 : 500,
            background: designerMode ? 'var(--bg-surface-elevated)' : 'transparent',
            color: designerMode ? 'var(--accent-text)' : 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          {locale === 'zh-CN' ? '设计模式' : 'Design Mode'}
        </button>
      </div>

      {/* Designer palette */}
      {designerMode && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
          {FIELD_TOOLS.map((t) => {
            const active = activeTool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setAppMode('forms');
                  setActiveTool(t.id);
                }}
                style={{
                  height: 30,
                  borderRadius: 'var(--radius-sm)',
                  border: `1px solid ${active ? 'var(--accent)' : 'var(--border-subtle)'}`,
                  background: active ? 'var(--accent-soft)' : 'var(--bg-input)',
                  color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  fontSize: 11,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  cursor: 'pointer',
                }}
              >
                {t.icon}
                <span>{locale === 'zh-CN' ? t.labelZh : t.labelEn}</span>
              </button>
            );
          })}
        </div>
      )}

      {detectStatus && (
        <div style={{ fontSize: 11, color: 'var(--accent-text)', background: 'var(--accent-soft)', padding: '4px 8px', borderRadius: 4 }}>
          {detectStatus}
        </div>
      )}

      {/* Selected field properties */}
      {docId && selectedField && (
        <div
          style={{
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)',
            padding: 8,
            background: 'var(--bg-surface-elevated)',
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 600, fontSize: 11 }}>
            <span>{locale === 'zh-CN' ? '字段属性' : 'Field Properties'}</span>
            <button
              type="button"
              onClick={() => removeFormField(docId, selectedField.id)}
              style={{ background: 'transparent', border: 'none', color: 'var(--danger)', cursor: 'pointer', padding: 2 }}
            >
              <Trash2 size={12} />
            </button>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: 'var(--text-muted)' }}>
            {locale === 'zh-CN' ? '字段名称' : 'Name'}
            <input
              type="text"
              aria-label={locale === 'zh-CN' ? '字段名称' : 'Field name'}
              value={selectedField.name}
              onChange={(e) => updateFormField(docId, selectedField.id, { name: e.target.value })}
              style={{
                height: 26,
                padding: '0 6px',
                borderRadius: 4,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-input)',
                color: 'var(--text-primary)',
                fontSize: 11,
              }}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: 'var(--text-muted)' }}>
            {locale === 'zh-CN' ? '提示/占位符' : 'Tooltip / Placeholder'}
            <input
              type="text"
              value={selectedField.placeholder ?? ''}
              onChange={(e) => updateFormField(docId, selectedField.id, { placeholder: e.target.value })}
              style={{
                height: 26,
                padding: '0 6px',
                borderRadius: 4,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-input)',
                color: 'var(--text-primary)',
                fontSize: 11,
              }}
            />
          </label>

          {selectedField.type === 'radio' && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: 'var(--text-muted)' }}>
              {locale === 'zh-CN' ? '单选组名' : 'Group Name'}
              <input
                type="text"
                value={selectedField.groupName ?? ''}
                onChange={(e) => updateFormField(docId, selectedField.id, { groupName: e.target.value })}
                style={{
                  height: 26,
                  padding: '0 6px',
                  borderRadius: 4,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-primary)',
                  fontSize: 11,
                }}
              />
            </label>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 11 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(selectedField.required)}
                onChange={(e) => updateFormField(docId, selectedField.id, { required: e.target.checked })}
                style={{ accentColor: 'var(--accent)' }}
              />
              {locale === 'zh-CN' ? '必填' : 'Required'}
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(selectedField.readOnly)}
                onChange={(e) => updateFormField(docId, selectedField.id, { readOnly: e.target.checked })}
                style={{ accentColor: 'var(--accent)' }}
              />
              {locale === 'zh-CN' ? '只读' : 'Read-only'}
            </label>
            {selectedField.type === 'text' && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(selectedField.multiline)}
                  onChange={(e) => updateFormField(docId, selectedField.id, { multiline: e.target.checked })}
                  style={{ accentColor: 'var(--accent)' }}
                />
                {locale === 'zh-CN' ? '多行' : 'Multiline'}
              </label>
            )}
          </div>

          {(selectedField.type === 'text' || selectedField.type === 'dropdown') && (
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
              <span>{locale === 'zh-CN' ? '字号' : 'Font Size'}</span>
              <input
                type="number"
                min={6}
                max={48}
                value={selectedField.fontSize ?? 12}
                onChange={(e) => updateFormField(docId, selectedField.id, { fontSize: Number(e.target.value) || 12 })}
                style={{
                  width: 56,
                  height: 24,
                  padding: '0 4px',
                  borderRadius: 4,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
          )}

          {selectedField.type === 'dropdown' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {locale === 'zh-CN' ? '选项列表' : 'Options'}
              </span>
              {(selectedField.options ?? []).map((opt, idx) => (
                <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const next = [...(selectedField.options ?? [])];
                      next[idx] = e.target.value;
                      updateFormField(docId, selectedField.id, { options: next });
                    }}
                    style={{
                      flex: 1,
                      height: 24,
                      padding: '0 6px',
                      borderRadius: 4,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-primary)',
                      fontSize: 11,
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = (selectedField.options ?? []).filter((_, i) => i !== idx);
                      updateFormField(docId, selectedField.id, { options: next });
                    }}
                    style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 2 }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="text"
                  value={newOption}
                  placeholder={locale === 'zh-CN' ? '新选项…' : 'New option…'}
                  onChange={(e) => setNewOption(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddOption();
                  }}
                  style={{
                    flex: 1,
                    height: 24,
                    padding: '0 6px',
                    borderRadius: 4,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-primary)',
                    fontSize: 11,
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddOption}
                  style={{
                    height: 24,
                    padding: '0 6px',
                    borderRadius: 4,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                  }}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Field list */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
          {locale === 'zh-CN' ? '表单字段' : 'Fields'} ({fields.length})
        </div>
        {fields.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 11, padding: '8px 0' }}>
            {locale === 'zh-CN'
              ? '点击「识别」扫描现有字段，或切换至设计模式拖拽添加。'
              : 'Click Detect to scan existing fields, or switch to Design Mode to place new ones.'}
          </div>
        ) : (
          fields.map((f) => {
            const active = f.id === selectedId;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  selectEditorItem(f.id);
                  jumpToPage(f.pageIndex + 1);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 8px',
                  borderRadius: 'var(--radius-sm)',
                  border: `1px solid ${active ? 'var(--accent)' : 'var(--border-subtle)'}`,
                  background: active ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                  color: 'var(--text-primary)',
                  fontSize: 11,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
                  {f.name}
                  {f.required ? ' *' : ''}
                </span>
                <span style={{ color: 'var(--text-muted)', fontSize: 10, flexShrink: 0, marginLeft: 6 }}>
                  {f.type} · P{f.pageIndex + 1}
                </span>
              </button>
            );
          })
        )}
      </div>

      {/* JSON Import/Export & Flatten Save */}
      <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button
            type="button"
            disabled={!docId}
            onClick={() => fileInputRef.current?.click()}
            style={{
              height: 28,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 11,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              cursor: docId ? 'pointer' : 'not-allowed',
            }}
          >
            <Upload size={12} />
            {locale === 'zh-CN' ? '导入 JSON' : 'Import'}
          </button>
          <button
            type="button"
            disabled={fields.length === 0}
            onClick={handleExportJson}
            style={{
              height: 28,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 11,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              cursor: fields.length > 0 ? 'pointer' : 'not-allowed',
              opacity: fields.length > 0 ? 1 : 0.45,
            }}
          >
            <Download size={12} />
            {locale === 'zh-CN' ? '导出 JSON' : 'Export'}
          </button>
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={flatten}
            onChange={(e) => setFlatten(e.target.checked)}
            style={{ accentColor: 'var(--accent)' }}
          />
          {locale === 'zh-CN' ? '导出时扁平化表单（不可再编辑）' : 'Flatten form on export (non-editable)'}
        </label>

        {onSaveForm && (
          <button
            type="button"
            disabled={!docId}
            onClick={() => onSaveForm(flatten)}
            style={{
              height: 30,
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              background: docId ? 'var(--accent)' : 'var(--border-default)',
              color: '#FFFFFF',
              fontSize: 12,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              cursor: docId ? 'pointer' : 'not-allowed',
            }}
          >
            <Save size={13} />
            {flatten
              ? locale === 'zh-CN'
                ? '保存扁平化表单'
                : 'Save Flattened PDF'
              : locale === 'zh-CN'
                ? '保存表单到 PDF'
                : 'Save Form PDF'}
          </button>
        )}
      </div>
    </div>
  );
};
