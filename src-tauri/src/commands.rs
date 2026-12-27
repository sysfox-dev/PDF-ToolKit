use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct PingResponse {
    pub status: String,
    pub engine: String,
    pub version: String,
}

#[tauri::command]
pub fn ping() -> Result<PingResponse, String> {
    Ok(PingResponse {
        status: "ok".to_string(),
        engine: "pdf-toolkit-rust".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    })
}
