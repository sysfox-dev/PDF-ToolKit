use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactionRegion {
    pub page_index: usize,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub fill_color: Option<String>,
    pub overlay_text: Option<String>,
}

pub fn apply_redactions(_bytes: &[u8], _regions: &[RedactionRegion]) -> Result<Vec<u8>, String> {
    Err("apply_redactions is not implemented yet".to_string())
}
