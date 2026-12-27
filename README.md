<div align="center">
  <img src="docs/assets/logo.svg" alt="PDF-Toolkit Logo" width="112" height="112" />
  <h1>PDF-Toolkit</h1>
  <p><strong>高性能、本地优先的桌面端 PDF 工作站</strong></p>
  <p>基于 Tauri v2 · React 19 · TypeScript · Tailwind CSS v4 · PDF.js · pdf-lib · Rust (<code>lopdf</code>)</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Rust-lopdf%200.34-DEA584?logo=rust&logoColor=black" alt="Rust" />
  </p>
  <p>
    <strong>简体中文</strong> | <a href="README.en.md">English</a>
  </p>
</div>

---

## 简介

**PDF-Toolkit** 是一款面向桌面端的高性能本地 PDF 工作站，集**阅读浏览、批注签名、校准测量、内容编辑、AcroForm 表单、页面编排、合并拼接、拆分裁剪、压缩优化、加密脱敏、格式转换、OCR 识别与文档对比**于一体。

所有核心文档解析、渲染、页面处理、压缩加密与本地 Word 转换均在用户设备本地完成，**无云端上传、无账号体系、无遥测上报**。在浏览器开发模式下亦可通过统一桥接层自动回退至 `pdf-lib` 进行预览与调试。

## 界面预览

| 工作台首页与快捷工具 | 阅读模式（深色主题） |
| :---: | :---: |
| ![工作台首页与快捷工具](docs/screenshots/home.png) | ![阅读模式（深色主题）](docs/screenshots/reader-dark.png) |

<p align="center">
  <img src="docs/screenshots/organize.png" alt="页面编排工作室" width="820" /><br />
  <sub>页面编排工作室：支持拖拽重排、多选批量操作、裁剪框（CropBox）、合并拼接与拆分</sub>
</p>

## 核心特性

### 1. 阅读与导航（阅读模式）
- **虚拟化 HiDPI 视口**：结合 WebWorker 异步渲染与 LRU 页面缓存，支持 100 页以上大文档流畅滚动，内置实时性能监控面板（PerfHud）。
- **视图模式与主题**：支持连续滚动、单页、双页、双页封面视图；适应宽度 / 适应页面 / 实际大小缩放；浅色（Light）、深色（Dark）、护眼（Sepia）三套阅读主题。
- **全文检索与可选文本层**：增量全文索引，支持区分大小写、全词匹配、正则表达式高亮与上下文跳转。
- **导航面板与多标签**：提供缩略图、目录（Outline）、书签、批注与附件面板；支持多标签页与演示模式，内置示例 PDF 与 100 页压测 PDF 一键生成。
- **效率增强**：内置 `Ctrl+K` 命令面板，支持简体中文 / English 实时切换。

### 2. 批注、签名与校准测量（批注模式）
- **完整批注工具集**：高亮、下划线、删除线、波浪线、手绘墨迹、矩形、椭圆、直线、箭头、标注框（Callout）、便签、自由文本与预设印章。
- **本地手写签名库**：支持手绘、输入文字与图片导入创建签名，自动持久化至本地签名库方便复用。
- **精密测量工具**：支持距离、周长、面积测量（`pt` / `mm` / `cm` / `in`），提供比例尺校准与端点吸附。
- **批注导出**：一键导出批注为 JSON 或 Markdown。

### 3. 直接编辑与 AcroForm 表单（编辑 / 表单模式）
- **直接内容编辑**：编辑页面文本、插入图片与维护超链接。
- **表单填写与设计**：支持交互式填写现有 AcroForm 表单；内置可视化表单设计器（文本框、复选框、单选框、下拉列表、签名域），并支持表单数据 JSON 导入与导出。

### 4. 页面编排、合并与拆分（页面模式）
- **可视化页面管理**：拖拽重排、倒序、旋转、删除、复制、提取、插入空白页或从其他 PDF 插入页面，支持 CropBox 可视化裁剪。
- **合并与拼接工作室**：支持多文件顺序合并、交替穿插合并（Interleave）、已打开标签页快速加入，以及矢量页面纵向拼接、横向拼接与 N-up 多页拼版。
- **拆分工作室**：支持自定义页码范围、按间隔每 N 页拆分、奇偶页拆分与单页拆分。

### 5. 安全、优化与合规（工具模式）
- **压缩优化**：基于 Rust 引擎执行流压缩、冗余对象清理与图像降采样，支持体积前后对比。
- **加密与权限控制**：设置打开密码与打印/复制权限，支持密码解密导出及元数据查看与编辑。
- **隐私清理（Sanitize）**：一键清除元数据、XMP、嵌入 JavaScript 与隐藏动作。
- **水印、页眉页脚与 Bates 编号**：支持文字/图片平铺水印、六槽位页眉页脚与法律归档连续 Bates 编号。
- **永久涂黑脱敏（Redaction）**：框选敏感区域后执行不可逆内容销毁，并输出脱敏结果报告。

### 6. 格式转换、OCR 与文档对比（工具模式）
- **PDF 转图片**：支持独立打开使用，逐页导出为 PNG / JPG / WebP 到指定文件夹，或合成为纵向长图。
- **图片转 PDF**：批量导入多图，支持排序、边距与页面方向配置。
- **Word 转 PDF**：自动探测并调用本地安装的 **Microsoft Word**、**WPS**（`KWPS.Application` / `WPS.Application`）或 **LibreOffice** 批量转换 `.docx` / `.doc` / `.rtf` / `.odt`。
- **文本 / Markdown 提取**：按页提取纯文本或结构化 Markdown 内容。
- **OCR 文字识别**：基于 `tesseract.js` WebWorker 实现客户端识别（支持简体中文、英文及中英混合），可导出为 TXT / Markdown 或写入可检索文本层。
- **文档对比**：支持双文档同步滚动、可视化差异热力图与逐页文本差异比对。

> **隐私与网络说明**：核心 PDF 渲染使用本地打包的 `pdfjs-dist` worker（零 CDN）；文件解析、编辑、页面处理、压缩、加密与 Word 转换均在本地执行。仅 **OCR 功能**在首次使用某语言包时需从 CDN（jsDelivr / `tessdata.projectnaptha.com`）按需下载识别核心与训练数据。

## 系统架构

```mermaid
flowchart LR
  subgraph UI["前端界面（React 19 + TypeScript + Tailwind CSS v4）"]
    Shell["Shell / 多标签 / 命令面板"]
    Modes["阅读 · 批注 · 编辑 · 表单 · 页面 · 工具"]
    Store["Zustand 模块化状态分片"]
  end

  subgraph ClientEngine["前端引擎层"]
    PDFJS["pdfjs-dist 4 (本地 Worker + 虚拟化 LRU)"]
    PDFLib["pdf-lib + fontkit (示例 / 回退 / 序列化)"]
    OCR["tesseract.js 6 (按需 WebWorker OCR)"]
  end

  Bridge["统一桥接层 (src/lib/tauri-bridge.ts)"]

  subgraph Native["Tauri v2 Rust 原生引擎"]
    IPC["commands.rs (IPC 指令层)"]
    Lopdf["lopdf / image / flate2 / rayon"]
    Office["本地 Word / WPS / LibreOffice"]
  end

  UI --> Store
  Store --> ClientEngine
  Store --> Bridge
  Bridge -->|"桌面原生环境"| IPC
  Bridge -.->|"浏览器开发回退"| PDFLib
  IPC --> Lopdf
  IPC --> Office
```

## 技术栈

| 层级 | 技术与版本 |
| --- | --- |
| 桌面容器 | Tauri v2（Windows EdgeWebView2 + 原生 Rust 后端） |
| 前端框架 | Vite 6、React 19、TypeScript（严格模式）、Tailwind CSS v4 |
| 状态与图标 | Zustand 5、Lucide React |
| 前端 PDF / OCR | `pdfjs-dist` 4、`pdf-lib` 1.17、`@pdf-lib/fontkit`、`tesseract.js` 6 |
| Rust 处理引擎 | `lopdf` 0.34、`image` 0.25、`flate2`、`rayon`、`serde`、`chrono`、`uuid`、`thiserror` |
| 工程与测试 | pnpm、Vitest 3、Testing Library、jsdom |

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+K` / `Cmd+K` | 打开 / 关闭命令面板 |
| `Ctrl+O` / `Cmd+O` | 打开 PDF 文件 |
| `Ctrl+S` / `Cmd+S` | 保存当前文档 |
| `Ctrl+F` / `Cmd+F` | 打开全文检索 |
| `Ctrl+B` / `Cmd+B` | 切换左侧边栏 |
| `Ctrl+=` / `Ctrl+-` | 放大 / 缩小视图 |
| `Ctrl+0` | 适应宽度 |
| `Esc` | 关闭当前弹窗 |

## 快速开始

### 环境要求
- **Node.js**（推荐 LTS 或更高版本）与 **pnpm**
- **Rust** 工具链（仅桌面端 Tauri v2 运行与打包需要）
- **可选**：本地安装 Microsoft Word、WPS 或 LibreOffice，用于启用 Word 转 PDF 引擎

### 获取源码与安装依赖

```powershell
git clone https://github.com/sysfox-dev/PDF-ToolKit.git
cd PDF-ToolKit
pnpm install
```

### 本地运行

```powershell
pnpm dev          # 仅启动前端开发服务器（浏览器 pdf-lib 回退模式）
pnpm tauri dev    # 启动完整的 Tauri v2 桌面应用（启用 Rust 原生引擎）
```

### 验证与打包

```powershell
pnpm typecheck                                       # TypeScript 类型检查
pnpm test                                            # 运行 Vitest 单元与冒烟测试
pnpm build                                           # 构建前端静态资源
Push-Location src-tauri; cargo check; Pop-Location   # 检查 Rust 后端编译
pnpm tauri build                                     # 构建桌面端安装包
```

## 项目结构

```text
docs/
  assets/
    logo.svg               # 应用矢量 Logo（另有 logo.png 预览图）
  screenshots/             # README 界面预览截图
src/
  types/pdf.ts             # 共享前端类型与领域契约
  lib/
    pdfjs.ts               # PDF.js 初始化与本地 worker 配置
    tauri-bridge.ts        # 统一的 Tauri v2 IPC / 浏览器回退桥接层
    samplePdf.ts           # 示例与 100 页压测 PDF 生成器（pdf-lib）
  engine/                  # 渲染器、LRU 缓存、搜索引擎与序列化
  store/
    useAppStore.ts         # Zustand 根 Store
    slices/                # 文档、视口、批注、编辑、性能、UI 分片
  components/
    shell/                 # 主框架、顶栏、侧边栏、检查器、状态栏、命令面板与首页
    viewer/                # 虚拟化视口、文本层、缩略图、目录、书签、搜索栏与性能监控
    annotations/           # 批注工具栏/图层、手写签名库与校准测量工具
    editor/                # 直接编辑工具与 AcroForm 表单填写/设计器
    organizer/             # 页面编排、CropBox、合并/拼接工作室与拆分工作室
    tools/                 # 压缩、加密、元数据、水印、页眉页脚、脱敏、转换、OCR 与对比
  styles/tokens.css        # 设计令牌（light / dark / sepia 主题）与基础样式
  i18n/                    # zh-CN / en-US 国际化词典
  __tests__/               # Vitest 单元测试与冒烟测试

src-tauri/
  tauri.conf.json          # Tauri v2 窗口、CSP 与打包配置
  capabilities/            # 权限能力声明（dialog / fs）
  src/
    commands.rs            # Tauri IPC 命令处理器
    pdf/
      inspect.rs           # 文档信息、元数据与目录读写
      pages.rs             # 合并、拆分、交替拼接、重排、旋转、裁剪与插页
      optimize.rs          # 流压缩与图像降采样优化
      security.rs          # 加密、解密与隐私清理（Sanitize）
      watermark.rs         # 水印、页眉页脚与 Bates 编号
      redact.rs            # 永久脱敏与脱敏报告
      convert.rs           # 图片转 PDF、文本/Markdown 提取与长图纵向拼接
      word.rs              # 本地 Word / WPS / LibreOffice 转 PDF
      diff.rs              # 双文档文本差异比对
```

## 常见问题

- **为什么在 `pnpm dev` 中状态栏显示 `browser-fallback`？**  
  纯浏览器环境无法调用 Tauri IPC，桥接层会自动切换为 `pdf-lib` 回退实现。使用 `pnpm tauri dev` 可启用完整的 Rust 原生处理引擎。
- **Word 转 PDF 提示未找到可用引擎？**  
  该功能不依赖云端 API，会依次检测本地已安装的 Microsoft Word、WPS 或 LibreOffice。安装任意一款即可自动识别。
- **OCR 识别需要联网吗？**  
  核心 PDF 功能均离线可用；OCR 基于 `tesseract.js`，首次加载相应语言包时需要访问 CDN（jsDelivr / `tessdata.projectnaptha.com`）下载模型与训练数据。

## 开源协议（License）

本项目基于 [MIT License](LICENSE) 开源。以下为原版 MIT 许可声明：

```text
MIT License

Copyright (c) 2026 Teror Fox

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
