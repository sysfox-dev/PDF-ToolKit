use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityOptions {
    pub user_password: Option<String>,
    pub owner_password: Option<String>,
    pub allow_print: bool,
    pub allow_copy: bool,
    pub allow_modify: bool,
    pub allow_annotate: bool,
}

pub fn encrypt_pdf(_bytes: &[u8], _options: &SecurityOptions) -> Result<Vec<u8>, String> {
    Err("encrypt_pdf is not implemented yet".to_string())
}

pub fn decrypt_pdf(_bytes: &[u8], _password: &str) -> Result<Vec<u8>, String> {
    Err("decrypt_pdf is not implemented yet".to_string())
}

pub fn sanitize_pdf(_bytes: &[u8]) -> Result<Vec<u8>, String> {
    Err("sanitize_pdf is not implemented yet".to_string())
}
