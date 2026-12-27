use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDiffSummary {
    pub page_index: usize,
    pub status: String,
    pub added_lines: Vec<String>,
    pub removed_lines: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffResult {
    pub left_page_count: usize,
    pub right_page_count: usize,
    pub changed_pages: usize,
    pub pages: Vec<PageDiffSummary>,
}

pub fn diff_pdfs(_left: &[u8], _right: &[u8]) -> Result<DiffResult, String> {
    Err("diff_pdfs is not implemented yet".to_string())
}
