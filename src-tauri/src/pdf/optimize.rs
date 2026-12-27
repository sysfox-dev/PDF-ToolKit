use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressOptions {
    pub quality: String,
    pub remove_unused_objects: bool,
    pub compress_streams: bool,
    pub downsample_dpi: Option<u32>,
    pub jpeg_quality: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeResult {
    pub original_size: u64,
    pub optimized_size: u64,
    pub savings_percent: f64,
    pub objects_removed: usize,
    pub streams_compressed: usize,
}

pub fn optimize_pdf(
    _bytes: &[u8],
    _options: &CompressOptions,
) -> Result<(Vec<u8>, OptimizeResult), String> {
    Err("optimize_pdf is not implemented yet".to_string())
}
