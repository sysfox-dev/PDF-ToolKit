# 文件转 PDF（全面增强）设计方案

## 1. 目标与背景

项目目前已具备基础的 **Word → PDF**（`.docx`/`.doc`/`.rtf`/`.odt`）与 **图片 → PDF**（PNG/JPG/WebP，前端 `pdf-lib` 生成）功能。本次按方案 A 将其升级为统一的**多格式文件转 PDF 工作流**，覆盖办公文档、更多图片格式及纯文本/网页格式。

### 目标
- **Office 全家桶转换**（基于本地 Microsoft Office / WPS / LibreOffice，零云端上传）：
  - Word：`.docx`, `.doc`, `.rtf`, `.odt`
  - Excel：`.xlsx`, `.xls`, `.xlsm`, `.ods`, `.csv`
  - PowerPoint：`.pptx`, `.ppt`, `.ppsx`, `.odp`
- **更多图片格式**：在 PNG/JPG/WebP 基础上新增 `.bmp`, `.gif`, `.tif`/`.tiff`, `.ico`, `.svg`（Rust `image` crate 启用 `bmp`/`gif`/`tiff`/`ico`；SVG 与浏览器特化格式经 Canvas 转 PNG）。
- **免 Office 文本/网页转 PDF**：`.txt`, `.md`, `.html`/`.htm`, `.csv` 提供内置离线分页渲染引擎，支持中文/系统字体、标题、列表、代码块、引用与表格（不依赖 Office，桌面与浏览器预览模式均可直接运行并生成可合并的 PDF 字节流）。
- **统一批量队列与入口打通**：
  - 在 `ConvertExportModal` 中提供统一的 **「文件 → PDF」**（混合队列）Tab，支持同时拖入 Office、图片、文本/MD/HTML/CSV 并排序，批量「转换并打开 / 转换并保存 / 转换并合并为一个 PDF」；保留 `images_to_pdf` 与 `word_to_pdf` 入口与向后兼容性。
  - **首页拖拽打通**：在 `HomeView` 拖入 PDF 继续直接打开阅读；拖入受支持的非 PDF 文件（Office/图片/文本等）自动进入转换队列弹窗准备转换；若混合拖入 PDF 与非 PDF，提示并优先打开 PDF、同时把可转换文件加入队列。
- **图片转 PDF 接入 Rust 后端**：`imagesToPdfWithOptions` 优先调用 Rust `images_to_pdf_with_options` IPC，保留前端 `pdf-lib` 回退。

### 非目标
- 不引入云端转换 API 或在线渲染服务。
- 不嵌入大型 CJK 字体文件（`.txt`/`.md`/`.html`/`.csv` 免 Office 方案采用系统字体 Canvas 分页输出为高清晰度 PDF；`.csv` 在桌面端有 Excel/LibreOffice 时优先走本地 Office 引擎以保留矢量文字）。

## 2. 备选方案

1. **方案 A（已选定）：全面增强** — 后端统一扩展 Office（Word/Excel/PPT）探测与转换 + `image` 更多格式 + 接入 `images_to_pdf_with_options`；前端新增离线安全的 `textToPdf` 引擎与统一混合转换队列，并打通 `HomeView` 拖拽。
2. **方案 B：仅扩展 Office 与图片格式** — 不改 Tab 结构、不做 TXT/MD/HTML/CSV 免 Office 转换。无法覆盖无 Office 环境及轻量文档需求。
3. **方案 C：轻量化补充** — 仅修顺现有 Word/图片流程。不满足“等文件”的完整支持。

## 3. 架构设计

### Rust 后端 (`src-tauri/`)
- `Cargo.toml`：`image` 增加 `bmp`, `gif`, `tiff`, `ico` 纯 Rust feature。
- `src/pdf/word.rs`：保留原有 `detect_word_converters` / `convert_word_path_to_pdf` / `convert_word_bytes_to_pdf` 兼容接口；新增通用 Office 转换能力：
  - 按文件扩展名识别类别：`word` | `excel` | `ppt`。
  - **探测 (`detect_office_converters`)**：分别检测 Word（`Word.Application` / `KWPS.Application` / `WPS.Application`）、Excel（`Excel.Application` / `KET.Application` / `ET.Application`）、PowerPoint（`PowerPoint.Application` / `KWPP.Application` / `WPP.Application`）及 LibreOffice (`soffice`) 的可用状态，返回统一 `OfficeConverterInfo`。
  - **COM 转换**：
    - Word：`ExportAsFixedFormat($outPath, 17)`（回退 `SaveAs2`/`SaveAs`）。
    - Excel：`Workbooks.Open($inPath, $null, $true)` → `ExportAsFixedFormat(0, $outPath)`。
    - PowerPoint：`Presentations.Open($inPath, -1, 0, 0)`（隐藏窗口 `WithWindow=0`）→ `SaveAs($outPath, 32)`（回退 `ExportAsFixedFormat($outPath, 2)`）。
    - 统一使用 `finally` 释放 COM 对象并避免残留进程，所有路径通过环境变量传递避免引号注入。
  - **LibreOffice 转换**：统一使用 `--headless --nologo --nodefault --nofirststartwizard -env:UserInstallation=... --convert-to pdf --outdir ...`。
- `src/commands.rs` & `src/lib.rs`：注册 `detect_office_converters`、`office_file_to_pdf`、`office_bytes_to_pdf`。
- `src/pdf/convert.rs`：补充 `images_to_pdf_with_options` 对新格式（BMP/GIF/TIFF/ICO）的解码测试（`image::guess_format` + `load_from_memory_with_format` 已通用）。

### 前端 (`src/`)
- `src/types/pdf.ts`：新增 `OfficeDocKind`, `OfficeConverterInfo`, `ImagesToPdfOptions`, `FileToPdfKind`；扩展 `ToolModalId` 加入 `files_to_pdf`。
- `src/lib/tauri-bridge.ts`：
  - 新增 `imagesToPdfWithOptions`（优先调用 Rust `images_to_pdf_with_options`，SVG 或浏览器环境回退至 `pdf-lib` + Canvas）。
  - 新增 `openConvertibleFilesDialog`、`detectOfficeConverters`、`convertOfficeToPdf`（保留 `openWordDialog`/`detectWordConverters`/`convertWordToPdf`）。
- `src/components/tools/fileConvertUtils.ts`（新模块）：
  - 文件类型识别、扩展名分组（`image` / `word` / `excel` / `ppt` / `csv` / `text` / `markdown` / `html`）、MIME/accept 常量、可拖拽筛选函数。
- `src/components/tools/textToPdf.ts`（新模块）：
  - 离线安全解析与分页渲染引擎：
    - `.txt`：自动按中英文宽度折行、保留缩进与换行。
    - `.md`：支持 `#`–`###` 标题、段落、无序/有序列表、引用块、代码块、分隔线、管道表格。
    - `.csv`：RFC-4180 解析并绘制带表头样式与边框的分页表格。
    - `.html`/`.htm`：使用 `DOMParser` 解析安全提取块级结构（忽略 `<script>`/`<style>`/`<iframe>`/事件属性与外链资源，零脚本执行、零 XSS）。
    - 输出 PNG 页字节流后经 `imagesToPdfWithOptions` 合成为 PDF（支持 A4/Letter、方向、边距）。
- `src/components/tools/ConvertExportModal.tsx`：
  - 新增统一 `files_to_pdf` Tab（置顶默认或从快捷入口直达），支持混合队列：Office + 图片 + TXT/MD/HTML/CSV；显示类型徽章、可用引擎状态、单文件转换状态与错误详情。
  - 原 `images_to_pdf` 接通 Rust `imagesToPdfWithOptions` 并支持新图片格式。
  - 原 `word_to_pdf` 升级复用 `OfficeConverterInfo` 与多类别引擎探测，默认同时兼容 `.docx`/`.doc`/`.rtf`/`.odt` 与 Excel/PPT 文件。
  - 支持接收外部预置队列 `pendingConvertFiles`（供 `HomeView` 拖放无缝跳转）。
- `src/components/shell/HomeView.tsx` & `src/App.tsx`：
  - `HomeView` 拖放支持 PDF 与可转换文件；快捷工具新增「文件转 PDF」或升级卡片文案；`CommandPalette` 与工具中心同步更新。
  - `src/i18n/zh-CN.ts` 与 `src/i18n/en-US.ts` 补齐中英文词条。

## 4. 测试与验证
- **Rust**：`cargo test`（新增文件类型校验、引擎参数解析、BMP/GIF/TIFF 等图片转 PDF 测试）+ `cargo check`。
- **前端**：`pnpm typecheck`、`pnpm test`（新增 `fileConvertUtils`、`textToPdf` 解析与安全过滤、统一转换队列与首页拖拽测试）、`pnpm build`。
- 完成后提交并推送至远程仓库。
