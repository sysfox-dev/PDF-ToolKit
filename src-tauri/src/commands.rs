use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;

use crate::pdf::inspect::{
    self, InspectResult, OutlineNode, PdfMetadata,
};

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
