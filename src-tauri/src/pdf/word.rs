use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::pdf::inspect;

const WORD_EXTENSIONS: &[&str] = &["docx", "doc", "rtf", "odt"];
const EXCEL_EXTENSIONS: &[&str] = &["xlsx", "xls", "xlsm", "ods", "csv"];
const PPT_EXTENSIONS: &[&str] = &["pptx", "ppt", "ppsx", "odp"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OfficeDocKind {
    Word,
    Excel,
    Ppt,
}

impl OfficeDocKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Word => "word",
            Self::Excel => "excel",
            Self::Ppt => "ppt",
        }
    }

    pub fn from_extension(ext: &str) -> Option<Self> {
        let lower = ext.trim().trim_start_matches('.').to_ascii_lowercase();
        if WORD_EXTENSIONS.contains(&lower.as_str()) {
            Some(Self::Word)
        } else if EXCEL_EXTENSIONS.contains(&lower.as_str()) {
            Some(Self::Excel)
        } else if PPT_EXTENSIONS.contains(&lower.as_str()) {
            Some(Self::Ppt)
        } else {
            None
        }
    }
}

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficeCategoryInfo {
    pub available_engines: Vec<String>,
    pub default_engine: Option<String>,
    pub details: Vec<EngineStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficeConverterInfo {
    pub word: OfficeCategoryInfo,
    pub excel: OfficeCategoryInfo,
    pub ppt: OfficeCategoryInfo,
    pub libreoffice_available: bool,
    pub libreoffice_path: Option<String>,
}

#[derive(Debug, Clone)]
pub struct WordConvertResult {
    pub pdf_bytes: Vec<u8>,
    pub engine_used: String,
    pub page_count: usize,
}

#[derive(Debug, Clone)]
pub struct OfficeConvertResult {
    pub pdf_bytes: Vec<u8>,
    pub engine_used: String,
    pub doc_kind: OfficeDocKind,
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

fn validate_office_extension(path: &Path) -> Result<(String, OfficeDocKind), String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    match OfficeDocKind::from_extension(&ext) {
        Some(kind) => Ok((ext, kind)),
        None => Err(format!(
            "不支持的文件格式 \".{ext}\"，仅支持 Word ({})、Excel ({})、PowerPoint ({})",
            WORD_EXTENSIONS.join(", "),
            EXCEL_EXTENSIONS.join(", "),
            PPT_EXTENSIONS.join(", ")
        )),
    }
}

fn validate_word_extension(path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if WORD_EXTENSIONS.contains(&ext.as_str()) {
        Ok(ext)
    } else {
        Err(format!(
            "不支持的文件格式 \".{ext}\"，仅支持: {}",
            WORD_EXTENSIONS.join(", ")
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
fn detect_first_progid(candidates: &[&'static str]) -> Option<&'static str> {
    for &progid in candidates {
        if check_com_progid_registered(progid) {
            return Some(progid);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn detect_wps_progid(kind: OfficeDocKind) -> Option<&'static str> {
    match kind {
        OfficeDocKind::Word => detect_first_progid(&["KWPS.Application", "WPS.Application"]),
        OfficeDocKind::Excel => detect_first_progid(&["KET.Application", "ET.Application"]),
        OfficeDocKind::Ppt => detect_first_progid(&["KWPP.Application", "WPP.Application"]),
    }
}

#[cfg(target_os = "windows")]
fn ms_office_progid(kind: OfficeDocKind) -> &'static str {
    match kind {
        OfficeDocKind::Word => "Word.Application",
        OfficeDocKind::Excel => "Excel.Application",
        OfficeDocKind::Ppt => "PowerPoint.Application",
    }
}

fn engine_display_names(kind: OfficeDocKind) -> (&'static str, &'static str, &'static str, &'static str) {
    match kind {
        OfficeDocKind::Word => ("word", "Microsoft Word", "wps", "WPS 文字"),
        OfficeDocKind::Excel => ("excel", "Microsoft Excel", "wps", "WPS 表格"),
        OfficeDocKind::Ppt => ("powerpoint", "Microsoft PowerPoint", "wps", "WPS 演示"),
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

fn detect_category_info(kind: OfficeDocKind, lo_bin: Option<&Path>) -> OfficeCategoryInfo {
    let mut available_engines = Vec::new();
    let mut details = Vec::new();
    let (ms_id, ms_name, wps_id, wps_name) = engine_display_names(kind);

    #[cfg(target_os = "windows")]
    {
        let progid = ms_office_progid(kind);
        let ms_ok = check_com_progid_registered(progid);
        if ms_ok {
            available_engines.push(ms_id.to_string());
        }
        details.push(EngineStatus {
            id: ms_id.to_string(),
            name: ms_name.to_string(),
            available: ms_ok,
            detail: if ms_ok {
                Some(format!("{progid} COM"))
            } else {
                Some(format!("未检测到 {ms_name}"))
            },
        });

        let wps_progid = detect_wps_progid(kind);
        let wps_ok = wps_progid.is_some();
        if wps_ok {
            available_engines.push(wps_id.to_string());
        }
        details.push(EngineStatus {
            id: wps_id.to_string(),
            name: wps_name.to_string(),
            available: wps_ok,
            detail: wps_progid
                .map(|p| format!("{p} COM"))
                .or_else(|| Some(format!("未检测到 {wps_name}"))),
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        details.push(EngineStatus {
            id: ms_id.to_string(),
            name: ms_name.to_string(),
            available: false,
            detail: Some("仅支持 Windows COM".to_string()),
        });
        details.push(EngineStatus {
            id: wps_id.to_string(),
            name: wps_name.to_string(),
            available: false,
            detail: Some("仅支持 Windows COM".to_string()),
        });
    }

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
    OfficeCategoryInfo {
        available_engines,
        default_engine,
        details,
    }
}

/// Detect locally available Word-to-PDF engines without launching Office GUIs.
pub fn detect_word_converters() -> WordConverterInfo {
    let lo_bin = find_libreoffice_binary();
    let word = detect_category_info(OfficeDocKind::Word, lo_bin.as_deref());
    WordConverterInfo {
        available_engines: word.available_engines,
        default_engine: word.default_engine,
        details: word.details,
    }
}

/// Detect locally available Office (Word, Excel, PowerPoint) to PDF converters.
pub fn detect_office_converters() -> OfficeConverterInfo {
    let lo_bin = find_libreoffice_binary();
    let word = detect_category_info(OfficeDocKind::Word, lo_bin.as_deref());
    let excel = detect_category_info(OfficeDocKind::Excel, lo_bin.as_deref());
    let ppt = detect_category_info(OfficeDocKind::Ppt, lo_bin.as_deref());
    let libreoffice_available = lo_bin.is_some();
    let libreoffice_path = lo_bin.map(|p| p.to_string_lossy().to_string());
    OfficeConverterInfo {
        word,
        excel,
        ppt,
        libreoffice_available,
        libreoffice_path,
    }
}

fn resolve_engines_to_try(
    kind: OfficeDocKind,
    available: &[String],
    preferred_engine: Option<&str>,
) -> Result<Vec<String>, String> {
    let normalized = preferred_engine.map(|s| s.trim().to_ascii_lowercase());
    match normalized.as_deref() {
        None | Some("") | Some("auto") => Ok(available.to_vec()),
        Some("msoffice") => {
            let ms_id = engine_display_names(kind).0;
            if available.iter().any(|e| e == ms_id) {
                Ok(vec![ms_id.to_string()])
            } else {
                Err(format!("指定的转换引擎 \"{ms_id}\" 在当前系统中不可用"))
            }
        }
        Some(req @ ("word" | "excel" | "powerpoint" | "wps" | "libreoffice")) => {
            // Map generic cross-suite aliases cleanly if needed
            let mapped = match (kind, req) {
                (OfficeDocKind::Excel, "word" | "powerpoint") => "excel",
                (OfficeDocKind::Ppt, "word" | "excel") => "powerpoint",
                (OfficeDocKind::Word, "excel" | "powerpoint") => "word",
                (_, other) => other,
            };
            if available.iter().any(|e| e == mapped) {
                Ok(vec![mapped.to_string()])
            } else {
                Err(format!("指定的转换引擎 \"{req}\" 在当前系统中不可用"))
            }
        }
        Some(other) => Err(format!(
            "未知的转换引擎 \"{other}\"，可选值: auto, msoffice, word, excel, powerpoint, wps, libreoffice"
        )),
    }
}

/// Convert a Word/RTF/ODT file on disk to PDF bytes using local Word COM, WPS COM, or LibreOffice CLI.
pub fn convert_word_path_to_pdf(
    input_path: &Path,
    preferred_engine: Option<&str>,
) -> Result<WordConvertResult, String> {
    let _ = validate_word_extension(input_path)?;
    let res = convert_office_path_to_pdf(input_path, preferred_engine)?;
    Ok(WordConvertResult {
        pdf_bytes: res.pdf_bytes,
        engine_used: res.engine_used,
        page_count: res.page_count,
    })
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
    if !WORD_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "不支持的文件格式 \".{ext}\"，仅支持: {}",
            WORD_EXTENSIONS.join(", ")
        ));
    }

    let temp_dir = TempDirGuard::new("pdf-toolkit-word-bytes")?;
    let input_path = temp_dir.path().join(format!("input.{ext}"));
    fs::write(&input_path, bytes).map_err(|e| format!("无法写入临时 Word 文件: {e}"))?;
    convert_word_path_to_pdf(&input_path, preferred_engine)
}

/// Convert any supported Office document (Word, Excel, PowerPoint, CSV, ODF) on disk to PDF bytes.
pub fn convert_office_path_to_pdf(
    input_path: &Path,
    preferred_engine: Option<&str>,
) -> Result<OfficeConvertResult, String> {
    if !input_path.exists() || !input_path.is_file() {
        return Err(format!("文件不存在: {}", input_path.display()));
    }
    let (ext, doc_kind) = validate_office_extension(input_path)?;

    let lo_bin = find_libreoffice_binary();
    let cat_info = detect_category_info(doc_kind, lo_bin.as_deref());
    let engines_to_try =
        resolve_engines_to_try(doc_kind, &cat_info.available_engines, preferred_engine)?;

    if engines_to_try.is_empty() {
        let suite_hint = match doc_kind {
            OfficeDocKind::Word => "Microsoft Word、WPS Office 或 LibreOffice",
            OfficeDocKind::Excel => "Microsoft Excel、WPS 表格 或 LibreOffice",
            OfficeDocKind::Ppt => "Microsoft PowerPoint、WPS 演示 或 LibreOffice",
        };
        return Err(format!(
            "未检测到可用的本地转换引擎，请安装 {suite_hint}。"
        ));
    }

    let temp_dir = TempDirGuard::new("pdf-toolkit-office")?;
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
            "word" | "excel" | "powerpoint" => {
                #[cfg(target_os = "windows")]
                {
                    convert_via_com(&source_path, &output_pdf, temp_dir.path(), doc_kind, ms_office_progid(doc_kind))
                }
                #[cfg(not(target_os = "windows"))]
                {
                    Err("Microsoft Office COM 仅支持 Windows".to_string())
                }
            }
            "wps" => {
                #[cfg(target_os = "windows")]
                {
                    let fallback = match doc_kind {
                        OfficeDocKind::Word => "KWPS.Application",
                        OfficeDocKind::Excel => "KET.Application",
                        OfficeDocKind::Ppt => "KWPP.Application",
                    };
                    let progid = detect_wps_progid(doc_kind).unwrap_or(fallback);
                    convert_via_com(&source_path, &output_pdf, temp_dir.path(), doc_kind, progid)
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
                return Ok(OfficeConvertResult {
                    pdf_bytes,
                    engine_used: engine.clone(),
                    doc_kind,
                    page_count,
                });
            }
            Err(e) => errors.push(format!("{engine}: {e}")),
        }
    }

    Err(format!("Office 转 PDF 失败: {}", errors.join(" | ")))
}

/// Convert in-memory Office document bytes to PDF bytes via a temporary file.
pub fn convert_office_bytes_to_pdf(
    bytes: &[u8],
    file_name: &str,
    preferred_engine: Option<&str>,
) -> Result<OfficeConvertResult, String> {
    if bytes.is_empty() {
        return Err("输入的文件内容为空".to_string());
    }
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| !e.is_empty())
        .ok_or_else(|| format!("文件 \"{file_name}\" 缺少扩展名"))?;
    if OfficeDocKind::from_extension(&ext).is_none() {
        return Err(format!("不支持的文件格式 \".{ext}\""));
    }

    let temp_dir = TempDirGuard::new("pdf-toolkit-office-bytes")?;
    let input_path = temp_dir.path().join(format!("input.{ext}"));
    fs::write(&input_path, bytes).map_err(|e| format!("无法写入临时文件: {e}"))?;
    convert_office_path_to_pdf(&input_path, preferred_engine)
}

#[cfg(target_os = "windows")]
fn com_script_for_kind(kind: OfficeDocKind) -> &'static str {
    match kind {
        OfficeDocKind::Word => {
            r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$inPath = $env:PDFTK_OFFICE_IN
$outPath = $env:PDFTK_OFFICE_OUT
$progId = $env:PDFTK_OFFICE_PROGID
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
    } catch { $lastErr = $_ }
    if (-not $exported) {
        try {
            $doc.SaveAs2($outPath, 17)
            $exported = $true
        } catch { $lastErr = $_ }
    }
    if (-not $exported) {
        try {
            $doc.SaveAs($outPath, 17)
            $exported = $true
        } catch { $lastErr = $_ }
    }
    if (-not $exported) { throw "Export failed: $lastErr" }
} finally {
    if ($null -ne $doc) {
        try { $doc.Close($false) } catch {}
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($doc) } catch {}
        $doc = $null
    }
    if ($null -ne $app) {
        try { $app.Quit($false) } catch { try { $app.Quit() } catch {} }
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) } catch {}
        $app = $null
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
"#
        }
        OfficeDocKind::Excel => {
            r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$inPath = $env:PDFTK_OFFICE_IN
$outPath = $env:PDFTK_OFFICE_OUT
$progId = $env:PDFTK_OFFICE_PROGID
$app = $null
$wb = $null
try {
    $app = New-Object -ComObject $progId
    try { $app.Visible = $false } catch {}
    try { $app.DisplayAlerts = $false } catch {}
    $wb = $app.Workbooks.Open($inPath, 0, $true)
    $exported = $false
    $lastErr = $null
    try {
        # xlTypePDF = 0
        $wb.ExportAsFixedFormat(0, $outPath)
        $exported = $true
    } catch { $lastErr = $_ }
    if (-not $exported) {
        try {
            $wb.ExportAsFixedFormat(0, $outPath, 0)
            $exported = $true
        } catch { $lastErr = $_ }
    }
    if (-not $exported) { throw "Excel export failed: $lastErr" }
} finally {
    if ($null -ne $wb) {
        try { $wb.Close($false) } catch {}
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($wb) } catch {}
        $wb = $null
    }
    if ($null -ne $app) {
        try { $app.Quit() } catch {}
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) } catch {}
        $app = $null
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
"#
        }
        OfficeDocKind::Ppt => {
            r#"$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$inPath = $env:PDFTK_OFFICE_IN
$outPath = $env:PDFTK_OFFICE_OUT
$progId = $env:PDFTK_OFFICE_PROGID
$app = $null
$pres = $null
try {
    $app = New-Object -ComObject $progId
    try { $app.DisplayAlerts = 1 } catch {}
    # Open(FileName, ReadOnly=msoTrue(-1), Untitled=msoFalse(0), WithWindow=msoFalse(0))
    $pres = $app.Presentations.Open($inPath, -1, 0, 0)
    $exported = $false
    $lastErr = $null
    try {
        # ppSaveAsPDF = 32
        $pres.SaveAs($outPath, 32)
        $exported = $true
    } catch { $lastErr = $_ }
    if (-not $exported) {
        try {
            # ppFixedFormatTypePDF = 2
            $pres.ExportAsFixedFormat($outPath, 2)
            $exported = $true
        } catch { $lastErr = $_ }
    }
    if (-not $exported) { throw "PowerPoint export failed: $lastErr" }
} finally {
    if ($null -ne $pres) {
        try { $pres.Close() } catch {}
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($pres) } catch {}
        $pres = $null
    }
    if ($null -ne $app) {
        try { $app.Quit() } catch {}
        try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) } catch {}
        $app = $null
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
"#
        }
    }
}

#[cfg(target_os = "windows")]
fn convert_via_com(
    source_path: &Path,
    output_pdf: &Path,
    temp_dir: &Path,
    doc_kind: OfficeDocKind,
    progid: &str,
) -> Result<Vec<u8>, String> {
    let script_path = temp_dir.join("convert.ps1");
    fs::write(&script_path, com_script_for_kind(doc_kind))
        .map_err(|e| format!("无法写入转换脚本: {e}"))?;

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
        .env("PDFTK_OFFICE_IN", &in_str)
        .env("PDFTK_OFFICE_OUT", &out_str)
        .env("PDFTK_OFFICE_PROGID", progid)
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
    _doc_kind: OfficeDocKind,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_office_extensions() {
        assert_eq!(OfficeDocKind::from_extension("docx"), Some(OfficeDocKind::Word));
        assert_eq!(OfficeDocKind::from_extension(".DOC"), Some(OfficeDocKind::Word));
        assert_eq!(OfficeDocKind::from_extension("rtf"), Some(OfficeDocKind::Word));
        assert_eq!(OfficeDocKind::from_extension("odt"), Some(OfficeDocKind::Word));

        assert_eq!(OfficeDocKind::from_extension("xlsx"), Some(OfficeDocKind::Excel));
        assert_eq!(OfficeDocKind::from_extension("xls"), Some(OfficeDocKind::Excel));
        assert_eq!(OfficeDocKind::from_extension("xlsm"), Some(OfficeDocKind::Excel));
        assert_eq!(OfficeDocKind::from_extension("ods"), Some(OfficeDocKind::Excel));
        assert_eq!(OfficeDocKind::from_extension("csv"), Some(OfficeDocKind::Excel));

        assert_eq!(OfficeDocKind::from_extension("pptx"), Some(OfficeDocKind::Ppt));
        assert_eq!(OfficeDocKind::from_extension("ppt"), Some(OfficeDocKind::Ppt));
        assert_eq!(OfficeDocKind::from_extension("ppsx"), Some(OfficeDocKind::Ppt));
        assert_eq!(OfficeDocKind::from_extension("odp"), Some(OfficeDocKind::Ppt));

        assert_eq!(OfficeDocKind::from_extension("png"), None);
        assert_eq!(OfficeDocKind::from_extension("pdf"), None);
    }

    #[test]
    fn resolves_engine_aliases_safely() {
        let avail = vec!["excel".to_string(), "wps".to_string(), "libreoffice".to_string()];
        assert_eq!(
            resolve_engines_to_try(OfficeDocKind::Excel, &avail, None).unwrap(),
            avail
        );
        assert_eq!(
            resolve_engines_to_try(OfficeDocKind::Excel, &avail, Some("msoffice")).unwrap(),
            vec!["excel".to_string()]
        );
        assert_eq!(
            resolve_engines_to_try(OfficeDocKind::Excel, &avail, Some("wps")).unwrap(),
            vec!["wps".to_string()]
        );
        assert!(resolve_engines_to_try(OfficeDocKind::Excel, &avail, Some("unknown")).is_err());

        let only_lo = vec!["libreoffice".to_string()];
        assert!(resolve_engines_to_try(OfficeDocKind::Excel, &only_lo, Some("msoffice")).is_err());
    }

    #[test]
    fn validates_word_and_office_extensions() {
        assert!(validate_word_extension(Path::new("a.docx")).is_ok());
        assert!(validate_word_extension(Path::new("a.xlsx")).is_err());
        assert_eq!(
            validate_office_extension(Path::new("sheet.xlsx")).unwrap().1,
            OfficeDocKind::Excel
        );
        assert_eq!(
            validate_office_extension(Path::new("deck.pptx")).unwrap().1,
            OfficeDocKind::Ppt
        );
        assert!(validate_office_extension(Path::new("photo.png")).is_err());
    }

    #[test]
    fn rejects_empty_and_unsupported_office_bytes() {
        assert!(convert_office_bytes_to_pdf(&[], "a.xlsx", None).is_err());
        assert!(convert_office_bytes_to_pdf(b"hi", "a.unknown", None).is_err());
        assert!(convert_office_bytes_to_pdf(b"hi", "noext", None).is_err());
    }
}
