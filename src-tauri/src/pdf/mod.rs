pub mod convert;
pub mod diff;
pub mod inspect;
pub mod optimize;
pub mod pages;
pub mod redact;
pub mod security;
pub mod watermark;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum PdfEngineError {
    #[error("not implemented yet: {0}")]
    NotImplemented(&'static str),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("PDF error: {0}")]
    Pdf(#[from] lopdf::Error),
    #[error("invalid argument: {0}")]
    InvalidArgument(String),
}

impl From<PdfEngineError> for String {
    fn from(err: PdfEngineError) -> Self {
        err.to_string()
    }
}
