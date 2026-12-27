use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::pdf::inspect;

const ALLOWED_EXTENSIONS: &[&str] = &["docx", "doc", "rtf", "odt"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub id: String,
    pub name: String,
    pub available: bool,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WordConverterInfo {
    pub available_engines: Vec<String>,
    pub default_engine: Option<String>,
    pub details: Vec<EngineStatus>,
}

#[derive(Debug, Clone)]
pub struct WordConvertResult {
    pub pdf_bytes: Vec<u8>,
    pub engine_used: String,
    pub page_count: usize,
}

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(prefix: &str) -> Result<Self, String> {
        let dir = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir)
            .map_err(|e| format!("failed to create temporary directory: {e}"))?;
        Ok(Self(dir))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn build_hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn normalize_path_string(path: &Path) -> String {
    let s = path.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{stripped}");
        }
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    s
}

fn validate_extension(path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
        Ok(ext)
    } else {
        Err(format!(
            "不支持的文件格式 \".{ext}\"，仅支持: {}",
            ALLOWED_EXTENSIONS.join(", ")
        ))
    }
}

#[cfg(target_os = "windows")]
fn check_com_progid_registered(progid: &str) -> bool {
    let key = format!(r"HKCR\{progid}\CLSID");
    build_hidden_command("reg")
        .args(["query", &key])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn detect_wps_progid() -> Option<&'static str> {
    if check_com_progid_registered("KWPS.Application") {
        Some("KWPS.Application")
    } else if check_com_progid_registered("WPS.Application") {
        Some("WPS.Application")
    } else {
        None
    }
}

fn find_libreoffice_binary() -> Option<PathBuf> {
    // Search PATH first
    if let Some(path_var) = std::env::var_os("PATH") {
        let exe_names: &[&str] = if cfg!(target_os = "windows") {
            &["soffice.exe", "soffice.com", "soffice"]
        } else {
            &["soffice"]
        };
        for dir in std::env::split_paths(&path_var) {
            for name in exe_names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    let standard_candidates: &[&str] = if cfg!(target_os = "windows") {
        &[
            r"C:\Program Files\LibreOffice\program\soffice.exe",
            r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        ]
    } else if cfg!(target_os = "macos") {
        &[
            "/Applications/LibreOffice.app/Contents/MacOS/soffice",
            "/usr/local/bin/soffice",
        ]
    } else {
        &["/usr/bin/soffice", "/usr/local/bin/soffice"]
    };

    for candidate in standard_candidates {
        let p = PathBuf::from(candidate);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

/// Detect locally available Word-to-PDF engines without launching Office GUIs.
pub fn detect_word_converters() -> WordConverterInfo {
    let mut available_engines = Vec::new();
    let mut details = Vec::new();

    #[cfg(target_os = "windows")]
    {
        let word_ok = check_com_progid_registered("Word.Application");
        if word_ok {
            available_engines.push("word".to_string());
        }
        details.push(EngineStatus {
            id: "word".to_string(),
            name: "Microsoft Word".to_string(),
            available: word_ok,
            detail: if word_ok {
                Some("Word.Application COM".to_string())
            } else {
                Some("未检测到 Microsoft Word".to_string())
            },
        });

        let wps_progid = detect_wps_progid();
        let wps_ok = wps_progid.is_some();
        if wps_ok {
            available_engines.push("wps".to_string());
        }
        details.push(EngineStatus {
            id: "wps".to_string(),
            name: "WPS Office".to_string(),
            available: wps_ok,
            detail: wps_progid
                .map(|p| format!("{p} COM"))
                .or_else(|| Some("未检测到 WPS Office".to_string())),
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        details.push(EngineStatus {
            id: "word".to_string(),
            name: "Microsoft Word".to_string(),
            available: false,
            detail: Some("仅支持 Windows COM".to_string()),
        });
        details.push(EngineStatus {
            id: "wps".to_string(),
            name: "WPS Office".to_string(),
            available: false,
            detail: Some("仅支持 Windows COM".to_string()),
        });
    }

    let lo_bin = find_libreoffice_binary();
    let lo_ok = lo_bin.is_some();
    if lo_ok {
        available_engines.push("libreoffice".to_string());
    }
    details.push(EngineStatus {
        id: "libreoffice".to_string(),
        name: "LibreOffice".to_string(),
        available: lo_ok,
        detail: lo_bin
            .map(|p| p.to_string_lossy().to_string())
            .or_else(|| Some("未检测到 soffice".to_string())),
    });

    let default_engine = available_engines.first().cloned();
    WordConverterInfo {
        available_engines,
        default_engine,
        details,
    }
}

/// Convert a Word/RTF/ODT file on disk to PDF bytes using local Word COM, WPS COM, or LibreOffice CLI.
pub fn convert_word_path_to_pdf(
    input_path: &Path,
    preferred_engine: Option<&str>,
) -> Result<WordConvertResult, String> {
    if !input_path.exists() || !input_path.is_file() {
        return Err(format!("文件不存在: {}", input_path.display()));
    }
    let ext = validate_extension(input_path)?;

    let info = detect_word_converters();
    let engines_to_try: Vec<String> = match preferred_engine.map(|s| s.trim().to_ascii_lowercase())
    {
        None => info.available_engines.clone(),
        Some(ref s) if s.is_empty() || s == "auto" => info.available_engines.clone(),
        Some(ref s) if s == "word" || s == "wps" || s == "libreoffice" => {
            if !info.available_engines.iter().any(|e| e == s) {
                return Err(format!("指定的转换引擎 \"{s}\" 在当前系统中不可用"));
            }
            vec![s.clone()]
        }
        Some(other) => {
            return Err(format!(
                "未知的转换引擎 \"{other}\"，可选值: auto, word, wps, libreoffice"
            ));
        }
    };

    if engines_to_try.is_empty() {
        return Err(
            "未检测到可用的本地 Word 转 PDF 引擎，请安装 Microsoft Word、WPS Office 或 LibreOffice。"
                .to_string(),
        );
    }

    let temp_dir = TempDirGuard::new("pdf-toolkit-word")?;
    let staged_input = temp_dir.path().join(format!("source.{ext}"));
    let source_path = match fs::copy(input_path, &staged_input) {
        Ok(_) => staged_input,
        Err(_) => PathBuf::from(normalize_path_string(input_path)),
    };
    let output_pdf = temp_dir.path().join("output.pdf");

    let mut errors = Vec::new();
    for engine in &engines_to_try {
        let _ = fs::remove_file(&output_pdf);
        let attempt = match engine.as_str() {
            "word" => convert_via_com(&source_path, &output_pdf, temp_dir.path(), "Word.Application"),
            "wps" => {
                #[cfg(target_os = "windows")]
                {
                    let progid = detect_wps_progid().unwrap_or("KWPS.Application");
                    convert_via_com(&source_path, &output_pdf, temp_dir.path(), progid)
                }
                #[cfg(not(target_os = "windows"))]
                {
                    Err("WPS COM 仅支持 Windows".to_string())
                }
            }
            "libreoffice" => convert_via_libreoffice(&source_path, temp_dir.path(), &output_pdf),
            _ => Err(format!("不支持的引擎: {engine}")),
        };

        match attempt {
            Ok(pdf_bytes) => {
                if pdf_bytes.is_empty() || !pdf_bytes.starts_with(b"%PDF") {
                    errors.push(format!("{engine}: 输出文件不是有效的 PDF"));
                    continue;
                }
                let page_count = inspect::inspect_bytes(&pdf_bytes)
                    .map(|r| r.page_count)
                    .unwrap_or(1);
                return Ok(WordConvertResult {
                    pdf_bytes,
                    engine_used: engine.clone(),
                    page_count,
                });
            }
            Err(e) => errors.push(format!("{engine}: {e}")),
        }
    }

    Err(format!("Word 转 PDF 失败: {}", errors.join(" | ")))
}

/// Convert in-memory Word/RTF/ODT bytes to PDF bytes via a temporary file.
pub fn convert_word_bytes_to_pdf(
    bytes: &[u8],
    file_name: &str,
    preferred_engine: Option<&str>,
) -> Result<WordConvertResult, String> {
    if bytes.is_empty() {
        return Err("输入的 Word 文件内容为空".to_string());
    }
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| !e.is_empty())
        .unwrap_or_else(|| "docx".to_string());
    if !ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "不支持的文件格式 \".{ext}\"，仅支持: {}",
            ALLOWED_EXTENSIONS.join(", ")
        ));
    }

    let temp_dir = TempDirGuard::new("pdf-toolkit-word-bytes")?;
    let input_path = temp_dir.path().join(format!("input.{ext}"));
    fs::write(&input_path, bytes).map_err(|e| format!("无法写入临时 Word 文件: {e}"))?;
    convert_word_path_to_pdf(&input_path, preferred_engine)
}

#[cfg(target_os = "windows")]
fn convert_via_com(
    source_path: &Path,
    output_pdf: &Path,
    temp_dir: &Path,
    progid: &str,
) -> Result<Vec<u8>, String> {
    const PS_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$inPath = $env:PDFTK_WORD_IN
$outPath = $env:PDFTK_WORD_OUT
$progId = $env:PDFTK_WORD_PROGID
$app = $null
$doc = $null
try {
    $app = New-Object -ComObject $progId
    try { $app.Visible = $false } catch {}
    try { $app.DisplayAlerts = 0 } catch {}
    $doc = $app.Documents.Open($inPath, $false, $true)
    $exported = $false
    $lastErr = $null
    try {
        $doc.ExportAsFixedFormat($outPath, 17)
        $exported = $true
    } catch {
        $lastErr = $_
    }
    if (-not $exported) {
        try {
            $doc.SaveAs2($outPath, 17)
            $exported = $true
        } catch {
            $lastErr = $_
        }
    }
    if (-not $exported) {
        try {
            $doc.SaveAs($outPath, 17)
            $exported = $true
        } catch {
            $lastErr = $_
        }
    }
    if (-not $exported) {
        throw "Export failed: $lastErr"
    }
} finally {
    if ($null -ne $doc) {
        try { $doc.Close($false) } catch {}
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($doc) } catch {}
        $doc = $null
    }
    if ($null -ne $app) {
        try { $app.Quit($false) } catch {
            try { $app.Quit() } catch {}
        }
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) } catch {}
        $app = $null
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
"#;

    let script_path = temp_dir.join("convert.ps1");
    fs::write(&script_path, PS_SCRIPT).map_err(|e| format!("无法写入转换脚本: {e}"))?;

    let in_str = normalize_path_string(source_path);
    let out_str = normalize_path_string(output_pdf);

    let output = build_hidden_command("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script_path)
        .env("PDFTK_WORD_IN", &in_str)
        .env("PDFTK_WORD_OUT", &out_str)
        .env("PDFTK_WORD_PROGID", progid)
        .output()
        .map_err(|e| format!("无法启动 PowerShell COM 转换进程: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("COM 转换失败 ({progid}): {detail}"));
    }

    fs::read(output_pdf).map_err(|e| format!("未找到导出的 PDF 文件 ({progid}): {e}"))
}

#[cfg(not(target_os = "windows"))]
fn convert_via_com(
    _source_path: &Path,
    _output_pdf: &Path,
    _temp_dir: &Path,
    _progid: &str,
) -> Result<Vec<u8>, String> {
    Err("COM 转换仅支持 Windows".to_string())
}

fn convert_via_libreoffice(
    source_path: &Path,
    temp_dir: &Path,
    expected_pdf: &Path,
) -> Result<Vec<u8>, String> {
    let soffice = find_libreoffice_binary()
        .ok_or_else(|| "未找到 LibreOffice (soffice) 可执行文件".to_string())?;
    let profile_dir = temp_dir.join("lo-profile");
    fs::create_dir_all(&profile_dir).map_err(|e| format!("无法创建 LibreOffice 配置目录: {e}"))?;

    let profile_norm = normalize_path_string(&profile_dir).replace('\\', "/");
    let profile_uri = if profile_norm.starts_with('/') {
        format!("file://{profile_norm}")
    } else {
        format!("file:///{profile_norm}")
    };

    let output = build_hidden_command(&soffice.to_string_lossy())
        .arg("--headless")
        .arg("--nologo")
        .arg("--nodefault")
        .arg("--nofirststartwizard")
        .arg(format!("-env:UserInstallation={profile_uri}"))
        .arg("--convert-to")
        .arg("pdf")
        .arg("--outdir")
        .arg(temp_dir)
        .arg(source_path)
        .output()
        .map_err(|e| format!("无法启动 LibreOffice: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("LibreOffice 转换失败: {stderr}"));
    }

    let stem = source_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("source");
    let produced = temp_dir.join(format!("{stem}.pdf"));
    let target = if produced.exists() {
        produced
    } else {
        expected_pdf.to_path_buf()
    };
    fs::read(&target).map_err(|e| format!("未找到 LibreOffice 导出的 PDF: {e}"))
}
