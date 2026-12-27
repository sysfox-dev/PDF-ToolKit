# 发版与远程更新指南（Releasing Guide）

本仓库遵循与 `FF-PowerMeter` 相同的统一发版与 `qbsdiff` 增量远程更新机制：推送 `vMAJOR.MINOR.PATCH` tag 自动校验版本、运行测试、打包 Windows 安装包与便携版、生成增量补丁和更新清单，并产出 Draft GitHub Release。

## 1. 日常发版步骤

1. **同步版本号**：
   ```bash
   node scripts/version.mjs bump 0.2.0
   ```
   该命令会同步更新：
   - `package.json`（`version`）
   - `src-tauri/Cargo.toml`（`version`）
   - `src-tauri/tauri.conf.json`（`version`）

2. **更新 `CHANGELOG.md`**：
   将 `## [Unreleased]` 下的条目归档到 `## [0.2.0] - YYYY-MM-DD`。`Release` 工作流会自动提取该段落写入 GitHub Release 正文与 `host-manifest.json`。

3. **本地校验与测试**：
   ```powershell
   node scripts/version.mjs check
   node --test scripts/version.test.mjs
   pnpm typecheck
   pnpm test
   cargo test --manifest-path src-tauri/Cargo.toml --lib
   ```

4. **提交并推送 tag**：
   ```bash
   git add package.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json CHANGELOG.md
   git commit -m "chore(release): v0.2.0"
   git tag -a v0.2.0 -m "Release v0.2.0"
   git push origin main --follow-tags
   ```

5. **审核并发布 Draft Release**：
   - GitHub Actions `Release` 工作流会自动创建一个 **Draft GitHub Release**（`PDF-Toolkit v0.2.0`）。
   - Release 正文汇总 **CHANGELOG 更新说明 + SHA256 校验值**。
   - Release 附件包含：
     - `PDF-Toolkit-<ver>-win-x64.exe`（NSIS 用户级安装包，默认安装到 `%LOCALAPPDATA%\Programs\PDF-Toolkit`）
     - `PDF-Toolkit-<ver>-win-x64-portable.exe`（免安装单文件便携版，作为完整包回退与增量补丁基线）
     - `PDF-Toolkit-<prev>-to-<ver>.patch`（`qbsdiff` 二进制增量热更新补丁，检测到上一版本发布时自动生成）
     - `host-manifest.json`（远程更新清单，含增量补丁元数据与更新说明）
     - `latest.yml`（NSIS 索引）
     - `latest-release.json`（扁平资产下载索引）
     - `SHA256SUMS.txt`（全部产物的 SHA256 校验清单）
   - 核对产物无误后点击 **Publish release** 并勾选 **Set as the latest release**。

> **安全试跑**：如需在打 tag 前验证打包流水线，可在 GitHub Actions 页面手动触发 `Release` 工作流，保持 `dry_run = true`。

---

## 2. 远程更新机制细节

- **启动自动检查**：桌面端启动 1200ms 后自动（若开启「启动时自动检查更新」）通过 WinHTTP 静默拉取 `host-manifest.json`；离线或超时静默失败不弹出错误提示。
- **增量补丁优先**：若 `host-manifest.json` 的 `shell.patches` 中存在匹配当前版本的条目，优先下载 `.patch` 补丁，校验补丁 SHA256 后使用 `qbsdiff`（`Bspatch`）合成新版本可执行文件；否则回退下载完整便携版 `PDF-Toolkit-<ver>-win-x64-portable.exe`。
- **完整性与安全性**：
  - 全部网络请求在 Rust 后端通过 WinHTTP 执行（支持系统代理），WebView 不直接发起更新请求。
  - 仅允许 `https://`（或本地调试 `http://localhost` / `http://127.0.0.1`），自动拒绝 HTML 错误页/认证页，强制校验最终二进制的 SHA256。
  - 更新说明渲染前剥离 `<script>` 与 `<style>` 标签，前端使用结构化 React 节点渲染（无 `dangerouslySetInnerHTML`）。
- **原地热替换重启**：合成/校验通过后写入 `<exe>.new`，用户点击「重启生效」时启动隐藏 PowerShell 脚本等待当前 PID 退出，将旧程序移至 `<exe>.old`，将 `<exe>.new` 移至原路径并重新启动；下次启动时自动清理 `<exe>.old`。
- **配置持久化**：保存于 `%LOCALAPPDATA%\PDF-Toolkit\settings.json`（包含 `autoCheckUpdates` 与 `updateBaseUrl`）。
- **本地打包完整产物**：
  ```powershell
  node src-tauri/scripts/build-release.mjs
  ```

---

## 3. 自定义镜像源（`updateBaseUrl`）

在「软件更新与设置」中填入与 GitHub `releases/latest/download/` **目录结构完全一致的扁平 HTTPS 目录地址**：

```text
https://mirror.example.com/sysfox-dev/PDF-ToolKit/releases/latest/download
```

启用后，更新清单（`host-manifest.json`）、增量补丁（`.patch`）以及便携版安装包（`.exe`）都会统一从该地址拉取，**不会回退直连 GitHub**。
