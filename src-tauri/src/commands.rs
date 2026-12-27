use std::path::Path;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};

use crate::pdf::convert::{self, ImagesToPdfOptions, PageText, StitchImagesOptions};
use crate::pdf::diff::{self, DiffResult};
use crate::pdf::inspect::{self, InspectResult, OutlineNode, PdfMetadata};
use crate::pdf::optimize::{self, CompressOptions, OptimizeResult};
use crate::pdf::pages::{self, PageRange, SplitMode};
use crate::pdf::redact::{self, RedactionRegion, RedactionReport};
use crate::pdf::security::{self, SanitizeOptions, SanitizeReport, SecurityOptions};
use crate::pdf::watermark::{self, BatesConfig, HeaderFooterConfig, WatermarkConfig};
use crate::pdf::word::{self, OfficeConverterInfo, WordConverterInfo};
use crate::updater::{self, AppSettings, HostUpdateCheckResult, ShellAssetManifest};
use tauri::Emitter;

#[derive(Debug, Clone, Serialize)]
pub struct PingResponse {
    pub status: String,
    pub engine: String,
    pub version: String,
}

fn decode_b64(input: &str) -> Result<Vec<u8>, String> {
    BASE64
        .decode(input)
        .map_err(|e| format!("invalid base64 payload: {e}"))
}

fn encode_b64(bytes: &[u8]) -> String {
    BASE64.encode(bytes)
}

#[tauri::command]
pub fn ping() -> Result<PingResponse, String> {
    Ok(PingResponse {
        status: "ok".to_string(),
        engine: "pdf-toolkit-rust".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    })
}

#[tauri::command]
pub fn inspect_pdf(bytes_base64: String) -> Result<InspectResult, String> {
    let bytes = decode_b64(&bytes_base64)?;
    inspect::inspect_bytes(&bytes)
}

#[tauri::command]
pub fn read_metadata(bytes_base64: String) -> Result<PdfMetadata, String> {
    let bytes = decode_b64(&bytes_base64)?;
    inspect::read_metadata(&bytes)
}

#[tauri::command]
pub fn write_metadata(bytes_base64: String, metadata: PdfMetadata) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = inspect::write_metadata(&bytes, &metadata)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn read_outlines(bytes_base64: String) -> Result<Vec<OutlineNode>, String> {
    let bytes = decode_b64(&bytes_base64)?;
    inspect::read_outlines(&bytes)
}

#[tauri::command]
pub fn write_outlines(bytes_base64: String, outlines: Vec<OutlineNode>) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = inspect::write_outlines(&bytes, &outlines)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn merge_pdfs(inputs_base64: Vec<String>) -> Result<String, String> {
    let inputs: Vec<Vec<u8>> = inputs_base64
        .iter()
        .map(|s| decode_b64(s))
        .collect::<Result<Vec<_>, String>>()?;
    let out = pages::merge_pdfs(&inputs)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn split_pdf(bytes_base64: String, ranges: Vec<PageRange>) -> Result<Vec<String>, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let parts = pages::split_pdf(&bytes, &ranges)?;
    Ok(parts.iter().map(|p| encode_b64(p)).collect())
}

#[tauri::command]
pub fn split_pdf_by_mode(bytes_base64: String, mode: SplitMode) -> Result<Vec<String>, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let parts = pages::split_pdf_by_mode(&bytes, &mode)?;
    Ok(parts.iter().map(|p| encode_b64(p)).collect())
}

#[tauri::command]
pub fn reorder_pages(bytes_base64: String, order: Vec<usize>) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = pages::reorder_pages(&bytes, &order)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn rotate_pages(
    bytes_base64: String,
    pages: Vec<usize>,
    degrees: i32,
) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = pages::rotate_pages(&bytes, &pages, degrees)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn delete_pages(bytes_base64: String, pages: Vec<usize>) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = pages::delete_pages(&bytes, &pages)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn duplicate_pages(bytes_base64: String, pages: Vec<usize>) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = pages::duplicate_pages(&bytes, &pages)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn extract_pages(bytes_base64: String, pages: Vec<usize>) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = pages::extract_pages(&bytes, &pages)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn insert_blank_page(
    bytes_base64: String,
    at_index: usize,
    width: f64,
    height: f64,
) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = pages::insert_blank_page(&bytes, at_index, width, height)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn insert_from_pdf(
    bytes_base64: String,
    source_base64: String,
    pages: Option<Vec<usize>>,
    at_index: usize,
) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let source = decode_b64(&source_base64)?;
    let out = pages::insert_from_pdf(&bytes, &source, pages.as_deref(), at_index)?;
    Ok(encode_b64(&out))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeResponse {
    pub bytes_base64: String,
    pub result: OptimizeResult,
}

#[tauri::command]
pub fn optimize_pdf(
    bytes_base64: String,
    options: CompressOptions,
) -> Result<OptimizeResponse, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let (out, result) = optimize::optimize_pdf(&bytes, &options)?;
    Ok(OptimizeResponse {
        bytes_base64: encode_b64(&out),
        result,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizeResponse {
    pub bytes_base64: String,
    pub report: SanitizeReport,
}

#[tauri::command]
pub fn encrypt_pdf(bytes_base64: String, options: SecurityOptions) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = security::encrypt_pdf(&bytes, &options)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn decrypt_pdf(bytes_base64: String, password: String) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = security::decrypt_pdf(&bytes, &password)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn sanitize_pdf(bytes_base64: String) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = security::sanitize_pdf(&bytes)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn sanitize_pdf_with_options(
    bytes_base64: String,
    options: SanitizeOptions,
) -> Result<SanitizeResponse, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let (out, report) = security::sanitize_pdf_with_options(&bytes, &options)?;
    Ok(SanitizeResponse {
        bytes_base64: encode_b64(&out),
        report,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactionResponse {
    pub bytes_base64: String,
    pub report: RedactionReport,
}

#[tauri::command]
pub fn apply_watermark(bytes_base64: String, config: WatermarkConfig) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = watermark::apply_watermark(&bytes, &config)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn apply_header_footer(
    bytes_base64: String,
    config: HeaderFooterConfig,
) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = watermark::apply_header_footer(&bytes, &config)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn apply_bates(bytes_base64: String, config: BatesConfig) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = watermark::apply_bates(&bytes, &config)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn apply_redactions(
    bytes_base64: String,
    regions: Vec<RedactionRegion>,
) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = redact::apply_redactions(&bytes, &regions)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn apply_redactions_with_report(
    bytes_base64: String,
    regions: Vec<RedactionRegion>,
) -> Result<RedactionResponse, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let (out, report) = redact::apply_redactions_with_report(&bytes, &regions)?;
    Ok(RedactionResponse {
        bytes_base64: encode_b64(&out),
        report,
    })
}

#[tauri::command]
pub fn images_to_pdf(images_base64: Vec<String>) -> Result<String, String> {
    let images: Vec<Vec<u8>> = images_base64
        .iter()
        .map(|s| decode_b64(s))
        .collect::<Result<Vec<_>, String>>()?;
    let out = convert::images_to_pdf(&images)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn images_to_pdf_with_options(
    images_base64: Vec<String>,
    options: ImagesToPdfOptions,
) -> Result<String, String> {
    let images: Vec<Vec<u8>> = images_base64
        .iter()
        .map(|s| decode_b64(s))
        .collect::<Result<Vec<_>, String>>()?;
    let out = convert::images_to_pdf_with_options(&images, &options)?;
    Ok(encode_b64(&out))
}

#[tauri::command]
pub fn extract_text(bytes_base64: String, pages: Option<Vec<usize>>) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    convert::extract_text(&bytes, pages.as_deref())
}

#[tauri::command]
pub fn extract_markdown(bytes_base64: String, pages: Option<Vec<usize>>) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    convert::extract_markdown(&bytes, pages.as_deref())
}

#[tauri::command]
pub fn extract_pages_structured(
    bytes_base64: String,
    pages: Option<Vec<usize>>,
) -> Result<Vec<PageText>, String> {
    let bytes = decode_b64(&bytes_base64)?;
    convert::extract_pages_structured(&bytes, pages.as_deref())
}

#[tauri::command]
pub fn diff_pdfs(left_base64: String, right_base64: String) -> Result<DiffResult, String> {
    let left = decode_b64(&left_base64)?;
    let right = decode_b64(&right_base64)?;
    diff::diff_pdfs(&left, &right)
}

#[tauri::command]
pub fn crop_pages(
    bytes_base64: String,
    pages: Vec<usize>,
    box_rect: [f64; 4],
) -> Result<String, String> {
    let bytes = decode_b64(&bytes_base64)?;
    let out = pages::crop_pages(&bytes, &pages, box_rect)?;
    Ok(encode_b64(&out))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputFilePayload {
    pub file_name: String,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WordConvertResponse {
    pub bytes_base64: String,
    pub engine_used: String,
    pub page_count: usize,
    pub file_size_bytes: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficeConvertResponse {
    pub bytes_base64: String,
    pub engine_used: String,
    pub doc_kind: String,
    pub page_count: usize,
    pub file_size_bytes: usize,
}

#[tauri::command]
pub async fn detect_office_converters() -> Result<OfficeConverterInfo, String> {
    tauri::async_runtime::spawn_blocking(word::detect_office_converters)
        .await
        .map_err(|e| format!("failed to join office converter detection task: {e}"))
}

#[tauri::command]
pub async fn office_file_to_pdf(
    input_path: String,
    engine: Option<String>,
) -> Result<OfficeConvertResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = word::convert_office_path_to_pdf(Path::new(&input_path), engine.as_deref())?;
        let file_size_bytes = res.pdf_bytes.len();
        Ok(OfficeConvertResponse {
            bytes_base64: encode_b64(&res.pdf_bytes),
            engine_used: res.engine_used,
            doc_kind: res.doc_kind.as_str().to_string(),
            page_count: res.page_count,
            file_size_bytes,
        })
    })
    .await
    .map_err(|e| format!("failed to join office conversion task: {e}"))?
}

#[tauri::command]
pub async fn office_bytes_to_pdf(
    bytes_base64: String,
    file_name: String,
    engine: Option<String>,
) -> Result<OfficeConvertResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode_b64(&bytes_base64)?;
        let res = word::convert_office_bytes_to_pdf(&bytes, &file_name, engine.as_deref())?;
        let file_size_bytes = res.pdf_bytes.len();
        Ok(OfficeConvertResponse {
            bytes_base64: encode_b64(&res.pdf_bytes),
            engine_used: res.engine_used,
            doc_kind: res.doc_kind.as_str().to_string(),
            page_count: res.page_count,
            file_size_bytes,
        })
    })
    .await
    .map_err(|e| format!("failed to join office conversion task: {e}"))?
}

#[tauri::command]
pub async fn detect_word_converters() -> Result<WordConverterInfo, String> {
    tauri::async_runtime::spawn_blocking(word::detect_word_converters)
        .await
        .map_err(|e| format!("failed to join word converter detection task: {e}"))
}

#[tauri::command]
pub async fn word_file_to_pdf(
    input_path: String,
    engine: Option<String>,
) -> Result<WordConvertResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = word::convert_word_path_to_pdf(Path::new(&input_path), engine.as_deref())?;
        let file_size_bytes = res.pdf_bytes.len();
        Ok(WordConvertResponse {
            bytes_base64: encode_b64(&res.pdf_bytes),
            engine_used: res.engine_used,
            page_count: res.page_count,
            file_size_bytes,
        })
    })
    .await
    .map_err(|e| format!("failed to join word conversion task: {e}"))?
}

#[tauri::command]
pub async fn word_bytes_to_pdf(
    bytes_base64: String,
    file_name: String,
    engine: Option<String>,
) -> Result<WordConvertResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode_b64(&bytes_base64)?;
        let res = word::convert_word_bytes_to_pdf(&bytes, &file_name, engine.as_deref())?;
        let file_size_bytes = res.pdf_bytes.len();
        Ok(WordConvertResponse {
            bytes_base64: encode_b64(&res.pdf_bytes),
            engine_used: res.engine_used,
            page_count: res.page_count,
            file_size_bytes,
        })
    })
    .await
    .map_err(|e| format!("failed to join word conversion task: {e}"))?
}

#[tauri::command]
pub async fn stitch_images_vertical(
    images_base64: Vec<String>,
    options: StitchImagesOptions,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let images: Vec<Vec<u8>> = images_base64
            .iter()
            .map(|s| decode_b64(s))
            .collect::<Result<Vec<_>, String>>()?;
        let out = convert::stitch_images_vertical(&images, &options)?;
        Ok(encode_b64(&out))
    })
    .await
    .map_err(|e| format!("failed to join image stitch task: {e}"))?
}

#[tauri::command]
pub async fn save_files_to_dir(
    dir_path: String,
    files: Vec<OutputFilePayload>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let decoded: Vec<(String, Vec<u8>)> = files
            .into_iter()
            .map(|f| Ok((f.file_name, decode_b64(&f.bytes_base64)?)))
            .collect::<Result<Vec<_>, String>>()?;
        convert::save_files_to_dir(Path::new(&dir_path), &decoded)
    })
    .await
    .map_err(|e| format!("failed to join save files task: {e}"))?
}

#[tauri::command]
pub fn interleave_pdfs(
    inputs_base64: Vec<String>,
    reverse_even_inputs: bool,
) -> Result<String, String> {
    let inputs: Vec<Vec<u8>> = inputs_base64
        .iter()
        .map(|s| decode_b64(s))
        .collect::<Result<Vec<_>, String>>()?;
    let out = pages::interleave_pdfs(&inputs, reverse_even_inputs)?;
    Ok(encode_b64(&out))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub percent: u8,
    pub message: String,
}

#[tauri::command]
pub fn get_update_settings() -> Result<AppSettings, String> {
    Ok(updater::load_settings())
}

#[tauri::command]
pub fn save_update_settings(settings: AppSettings) -> Result<AppSettings, String> {
    updater::save_settings(&settings)
}

#[tauri::command]
pub async fn check_app_update(
    update_base_url: Option<String>,
) -> Result<HostUpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = update_base_url
            .unwrap_or_else(|| updater::load_settings().update_base_url);
        updater::check_host_update(&base)
    })
    .await
    .map_err(|e| format!("failed to join update check task: {e}"))?
}

#[tauri::command]
pub async fn download_app_update(
    window: tauri::Window,
    shell: ShellAssetManifest,
    update_base_url: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = update_base_url
            .unwrap_or_else(|| updater::load_settings().update_base_url);
        let mut last_pct: Option<u8> = None;
        let mut last_msg = String::new();
        let staged = updater::apply_shell_update(&shell, &base, |percent, message| {
            if last_pct != Some(percent) || last_msg != message {
                last_pct = Some(percent);
                last_msg = message.clone();
                let _ = window.emit(
                    "update-progress",
                    UpdateProgressPayload { percent, message },
                );
            }
        })?;
        Ok(staged.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("failed to join update download task: {e}"))?
}

#[tauri::command]
pub fn install_app_update_and_restart(
    app: tauri::AppHandle,
    staged_path: String,
) -> Result<(), String> {
    let expected = updater::staged_exe_path()?;
    if Path::new(&staged_path) != expected {
        return Err("暂存更新文件路径无效".into());
    }
    updater::schedule_exe_swap_and_restart(&expected)?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    updater::open_url(&url)
}
