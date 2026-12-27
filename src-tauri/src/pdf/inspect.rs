use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectResult {
    pub page_count: usize,
    pub pdf_version: String,
    pub file_size_bytes: u64,
    pub encrypted: bool,
    pub title: Option<String>,
    pub author: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
    pub creator: Option<String>,
    pub producer: Option<String>,
}

pub fn inspect_bytes(_bytes: &[u8]) -> Result<InspectResult, String> {
    Err("inspect_bytes is not implemented yet".to_string())
}
