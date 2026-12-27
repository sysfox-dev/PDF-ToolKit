# Changelog

本文件记录 **PDF-Toolkit**（本地高性能桌面 PDF 工作站）的重要变更。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [1.0.1] - 2026-12-27

全面增强多格式文件转 PDF 工作流，覆盖 Office 全家桶、更多图片格式以及免 Office 离线文本/网页/表格转换。

### Added
- **统一「文件 → PDF」混合批量转换队列（`ConvertExportModal`）**
  - 支持同时拖入 Word、Excel、PowerPoint、图片、TXT、Markdown、HTML 与 CSV，在单一队列中排序、查看每项类型徽章与转换状态，并一键「转换并打开」「转换并保存」或「转换并合并为一个 PDF」。
  - 打通首页 `HomeView` 拖放入口：拖入 PDF 直接阅读，拖入受支持的非 PDF 文件自动打开转换队列准备转换；混合拖入时同时打开 PDF 并将可转换文件加入队列。
  - 在快捷工具、工具中心与命令面板（`Ctrl+K`）中新增「文件转 PDF」入口，完整保留原有「Word 转 PDF」与「图片转 PDF」入口。
- **Office 全家桶本地转换引擎（`src-tauri/src/pdf/word.rs`）**
  - 在原有 Word（`.docx` / `.doc` / `.rtf` / `.odt`）基础上新增 **Excel**（`.xlsx` / `.xls` / `.xlsm` / `.ods` / `.csv`）与 **PowerPoint**（`.pptx` / `.ppt` / `.ppsx` / `.odp`）本地转换支持。
  - 统一探测并调用 Microsoft Office（Word / Excel / PowerPoint COM）、WPS Office（文字 / 表格 / 演示 COM）与 LibreOffice（`soffice --headless`），PowerPoint 采用隐藏窗口 `WithWindow=0` 避免弹窗干扰。
  - 新增 Tauri IPC 命令：`detect_office_converters`、`office_file_to_pdf`、`office_bytes_to_pdf`。
- **扩展图片格式支持并接入 Rust 原生转换后端**
  - `src-tauri/Cargo.toml` 为 `image` 启用纯 Rust `bmp`、`gif`、`tiff`、`ico` 特性；前端支持 PNG / JPG / WebP / BMP / GIF / TIFF / ICO / SVG。
  - 新增 `imagesToPdfWithOptions` 桥接，优先调用 Rust `images_to_pdf_with_options` 无损编码并保留浏览器/SVG 自动回退。
- **免 Office 离线文本 / Markdown / HTML / CSV 转 PDF（`src/components/tools/textToPdf.ts`）**
  - 新增离线分页渲染引擎，支持中文与系统字体、自动换行、标题、列表、引用、代码块、分隔线及 RFC-4180 CSV/HTML/Markdown 表格，并在 `DOMParser` 解析阶段剥离 `<script>` / `<style>` / `<iframe>` 等潜在风险标签与外链。
  - `.csv` 在桌面端检测到 Excel/WPS/LibreOffice 时优先走本地 Office 引擎输出矢量 PDF，不可用时自动回退至内置离线表格渲染。

### Changed
- 更新 `HomeView` 拖放区文案与中英文词条（`zh-CN` / `en-US`）。
- 补齐前端与 Rust 单元测试（新增 `fileConvert.test.ts`、Office 分类/引擎解析测试及多图片格式转 PDF 测试）。

## [1.0.0] - 2026-12-27

首个正式发布版本 **PDF-Toolkit v1.0.0**，基于 Tauri v2 + React 19 + TypeScript + Rust 打造的高性能 100% 本地化桌面 PDF 工作站。

### Added
- **远程更新与自动发版体系（对齐 `FF-PowerMeter` 机制）**
  - 新增 Rust 后端更新引擎（`src-tauri/src/http.rs`、`src-tauri/src/updater.rs`），通过 Windows WinHTTP 拉取 `host-manifest.json`（支持系统代理与 `https://` / 本地调试地址白名单校验，自动拦截 HTML 错误页）。
  - 支持 **`qbsdiff` 二进制增量热更新补丁**（`src-tauri/src/bin/mkpatch.rs`），优先下载 `.patch` 补丁并校验补丁及最终可执行文件 SHA256，无匹配补丁时自动回退至完整便携版 `PDF-Toolkit-<ver>-win-x64-portable.exe`。
  - 支持原地热替换重启：暂存为 `<exe>.new`，通过隐藏 PowerShell 脚本等待当前 PID 退出后完成 `<exe>.old` 备份与替换重启，并在下次启动时自动清理 `<exe>.old`。
  - 新增前端更新弹窗（`UpdateModal`）、右上角启动提示卡片（`UpdatePopup`）及无 `dangerouslySetInnerHTML` 的 Markdown/HTML 富文本更新说明渲染器（`ReleaseNotesView`），状态栏展示可点击版本号与更新提醒圆点，命令面板新增「检查更新 / 更新设置」。
  - 支持配置启动自动检查更新（延迟 `1200ms` 静默检查）与自定义扁平 HTTPS 镜像源（`updateBaseUrl`），持久化至 `%LOCALAPPDATA%\PDF-Toolkit\settings.json`。
  - 新增统一版本管理与发版脚本（`scripts/version.mjs`、`scripts/changelog.mjs`、`scripts/gen-latest-release.mjs`、`src-tauri/scripts/build-release.mjs`）、用户级 NSIS 安装包脚本（`src-tauri/scripts/installer.nsi`，默认安装至 `%LOCALAPPDATA%\Programs\PDF-Toolkit`）、GitHub Actions CI/Release 工作流（`.github/workflows/ci.yml`、`.github/workflows/release.yml`）及发版文档（`docs/RELEASING.md`）。
- **桌面壳层、多标签与主题系统**
  - 多标签页工作区、主页最近文件列表与快捷工具入口、全局命令面板（`Ctrl+K`）、状态栏页码跳转与缩放预设、浅色/深色/护眼三套阅读主题以及中英文（`zh-CN` / `en-US`）完整国际化。
- **高性能 PDF 阅读与检索**
  - 虚拟化 HiDPI PDF 视口、WebWorker 渲染与 LRU 页面缓存，支持连续滚动、单页、双页、双页封面与演示模式。
  - 增量全文搜索与高亮、可选择文本层、目录大纲/缩略图/书签/批注侧栏以及性能监控悬浮窗（`PerfHud`）。
- **批注、手写签名与比例尺测量**
  - 完整批注工具集（高亮、下划线、删除线、波浪线、画笔、矩形、椭圆、直线、箭头、标注框、便签、自由文本、图章）及撤销/重做与 PDF 序列化。
  - 手写签名板与签名库，支持比例尺校准的距离、周长与面积测量工具。
- **直接编辑与交互式表单**
  - PDF 文本直接编辑、图片插入与超链接编辑。
  - AcroForm 交互式表单填写器、可视化表单设计器、扁平化导出与 JSON 导入/导出。
- **页面编排、合并与拆分**
  - 多线程 Rust 页面编排引擎与可视化缩略图网格，支持拖拽重排、旋转、复制、删除、提取、插入空白页/外部页面与 CropBox 裁剪。
  - 合并与拆分工作室：支持多文件合并、奇偶交替拼接（Interleave）、已打开标签页快速添加、矢量页面/长页/N合1拼版以及多种拆分模式。
- **安全、水印、页眉页脚与永久涂黑**
  - Rust 安全与清理引擎：支持 PDF 加密/权限控制、解密移除密码与元数据/XMP/JS 隐私清理。
  - 水印工作室、六槽位页眉页脚、法律归档贝茨编号（Bates）以及不可逆的敏感区域永久涂黑引擎。
- **压缩优化、文档对比、OCR 与格式转换**
  - Rust 压缩优化引擎：流压缩、冗余清理与图像降采样，提供优化前后体积对比。
  - 双文档同步对比视图：像素热力图差异与文本差异分析。
  - 基于 WebWorker 与 Tesseract.js 的离线 OCR 文字识别与可检索层生成。
  - Rust 图片转 PDF、文本/结构化 Markdown 提取、PDF 转图片（支持独立入口、文件夹批量导出与长图纵向拼接）以及本地 Word 转 PDF（自动探测并调用 Microsoft Word / WPS / LibreOffice）。
- **品牌图标、文档与测试**
  - 同步全新 PDF-Toolkit 品牌 Logo 与 `src-tauri/icons` 全尺寸图标，完善中文主 `README.md`、英文 `README.en.md`、界面截图与 MIT 许可证。
  - 完善前端 Vitest 单测（108 用例）、Rust 单元/集成测试与发版脚本 Node 测试（6 用例）。

### Fixed
- 优化 CropBox 裁剪边界处理、OCR CSP 与文件系统权限配置、视口渲染性能与多处 UI 交互流程。
- 调整 `PerfHud` 锚定至右下角，避免遮挡工具栏。
- 接通工具中心视图（Tools Hub）并补齐无打开文档时的提示守卫。
- 修复示例 PDF 卡片说明文字换行与 smoke test `act` 刷新问题。

## [0.1.0] - 2026-12-27

### Added
- 初始 Tauri v2 + React + Rust 工程脚手架与基础模块。

[1.0.1]: https://github.com/sysfox-dev/PDF-ToolKit/releases/tag/v1.0.1
[1.0.0]: https://github.com/sysfox-dev/PDF-ToolKit/releases/tag/v1.0.0
