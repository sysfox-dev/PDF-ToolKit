use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRange {
    pub start: usize,
    pub end: usize,
}

pub fn merge_pdfs(_inputs: &[Vec<u8>]) -> Result<Vec<u8>, String> {
    Err("merge_pdfs is not implemented yet".to_string())
}

pub fn split_pdf(_bytes: &[u8], _ranges: &[PageRange]) -> Result<Vec<Vec<u8>>, String> {
    Err("split_pdf is not implemented yet".to_string())
}

pub fn reorder_pages(_bytes: &[u8], _order: &[usize]) -> Result<Vec<u8>, String> {
    Err("reorder_pages is not implemented yet".to_string())
}

pub fn rotate_pages(_bytes: &[u8], _pages: &[usize], _degrees: i32) -> Result<Vec<u8>, String> {
    Err("rotate_pages is not implemented yet".to_string())
}

pub fn crop_pages(
    _bytes: &[u8],
    _pages: &[usize],
    _box_rect: [f64; 4],
) -> Result<Vec<u8>, String> {
    Err("crop_pages is not implemented yet".to_string())
}
