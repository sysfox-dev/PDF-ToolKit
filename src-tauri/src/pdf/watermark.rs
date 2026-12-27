use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkConfig {
    pub text: String,
    pub opacity: f64,
    pub font_size: f64,
    pub rotation: f64,
    pub color: String,
    pub position: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeaderFooterConfig {
    pub header_left: String,
    pub header_center: String,
    pub header_right: String,
    pub footer_left: String,
    pub footer_center: String,
    pub footer_right: String,
    pub font_size: f64,
    pub margin: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatesConfig {
    pub prefix: String,
    pub suffix: String,
    pub start_number: u64,
    pub digits: usize,
    pub position: String,
    pub font_size: f64,
}

pub fn apply_watermark(_bytes: &[u8], _config: &WatermarkConfig) -> Result<Vec<u8>, String> {
    Err("apply_watermark is not implemented yet".to_string())
}

pub fn apply_header_footer(_bytes: &[u8], _config: &HeaderFooterConfig) -> Result<Vec<u8>, String> {
    Err("apply_header_footer is not implemented yet".to_string())
}

pub fn apply_bates(_bytes: &[u8], _config: &BatesConfig) -> Result<Vec<u8>, String> {
    Err("apply_bates is not implemented yet".to_string())
}
