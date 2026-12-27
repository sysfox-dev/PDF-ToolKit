pub fn images_to_pdf(_images: &[Vec<u8>]) -> Result<Vec<u8>, String> {
    Err("images_to_pdf is not implemented yet".to_string())
}

pub fn extract_text(_bytes: &[u8], _pages: Option<&[usize]>) -> Result<String, String> {
    Err("extract_text is not implemented yet".to_string())
}

pub fn extract_markdown(_bytes: &[u8], _pages: Option<&[usize]>) -> Result<String, String> {
    Err("extract_markdown is not implemented yet".to_string())
}
