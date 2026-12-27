pub mod convert;
pub mod diff;
pub mod inspect;
pub mod optimize;
pub mod pages;
pub mod redact;
pub mod security;
pub mod watermark;
pub mod word;

use std::collections::HashSet;

use lopdf::{Document, Object, ObjectId, StringFormat};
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

/// Serialize a `lopdf::Document` into an in-memory byte vector.
pub(crate) fn save_doc(doc: &mut Document) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| format!("failed to save PDF: {e}"))?;
    Ok(out)
}

/// Decode a PDF text string supporting UTF-16BE BOM, UTF-16LE BOM, UTF-8 BOM, UTF-8, and Latin-1/PDFDocEncoding.
pub(crate) fn decode_pdf_string(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }
    bytes.iter().map(|&b| pdf_doc_encoding_char(b)).collect()
}

fn pdf_doc_encoding_char(b: u8) -> char {
    // Standard PDFDocEncoding overrides for 0x80..=0x9F; remaining bytes match Unicode Latin-1.
    match b {
        0x80 => '\u{2022}', // bullet
        0x81 => '\u{2020}', // dagger
        0x82 => '\u{2021}', // double dagger
        0x83 => '\u{2026}', // ellipsis
        0x84 => '\u{2014}', // em dash
        0x85 => '\u{2013}', // en dash
        0x86 => '\u{0192}', // florin
        0x87 => '\u{2044}', // fraction slash
        0x88 => '\u{2039}', // guilsinglleft
        0x89 => '\u{203A}', // guilsinglright
        0x8A => '\u{2212}', // minus
        0x8B => '\u{2030}', // perthousand
        0x8C => '\u{201E}', // quotedblbase
        0x8D => '\u{201C}', // quotedblleft
        0x8E => '\u{201D}', // quotedblright
        0x8F => '\u{2018}', // quoteleft
        0x90 => '\u{2019}', // quoteright
        0x91 => '\u{201A}', // quotesinglbase
        0x92 => '\u{2122}', // trademark
        0x93 => '\u{FB01}', // fi
        0x94 => '\u{FB02}', // fl
        0x95 => '\u{0141}', // Lslash
        0x96 => '\u{0152}', // OE
        0x97 => '\u{0160}', // Scaron
        0x98 => '\u{0178}', // Ydieresis
        0x99 => '\u{017D}', // Zcaron
        0x9A => '\u{0131}', // dotlessi
        0x9B => '\u{0142}', // lslash
        0x9C => '\u{0153}', // oe
        0x9D => '\u{0161}', // scaron
        0x9E => '\u{017E}', // zcaron
        0xA0 => '\u{20AC}', // Euro
        _ => b as char,
    }
}

/// Encode a Rust string as a PDF text string (ASCII literal or UTF-16BE hex with BOM).
pub(crate) fn encode_pdf_string(s: &str) -> Object {
    if s.is_ascii() {
        Object::String(s.as_bytes().to_vec(), StringFormat::Literal)
    } else {
        let mut bytes = Vec::with_capacity(2 + s.len() * 2);
        bytes.push(0xFE);
        bytes.push(0xFF);
        for unit in s.encode_utf16() {
            let be = unit.to_be_bytes();
            bytes.push(be[0]);
            bytes.push(be[1]);
        }
        Object::String(bytes, StringFormat::Hexadecimal)
    }
}

/// Extract a floating-point value from a PDF `Integer` or `Real` object.
pub(crate) fn obj_to_f64(obj: &Object) -> Option<f64> {
    match obj {
        Object::Real(v) => Some(*v as f64),
        Object::Integer(v) => Some(*v as f64),
        _ => None,
    }
}

/// Extract an integer value from a PDF `Integer` or `Real` object.
#[allow(dead_code)]
pub(crate) fn obj_to_i64(obj: &Object) -> Option<i64> {
    match obj {
        Object::Integer(v) => Some(*v),
        Object::Real(v) => Some(*v as i64),
        _ => None,
    }
}

/// Dereference an object if it is an indirect reference.
pub(crate) fn deref<'a>(doc: &'a Document, obj: &'a Object) -> Option<&'a Object> {
    match obj {
        Object::Reference(id) => doc.get_object(*id).ok(),
        other => Some(other),
    }
}

/// Resolve a PDF rectangle array `[llx, lly, urx, ury]` into normalized `[f64; 4]`.
pub(crate) fn resolve_rect(doc: &Document, obj: &Object) -> Option<[f64; 4]> {
    let arr = deref(doc, obj)?.as_array().ok()?;
    if arr.len() != 4 {
        return None;
    }
    let mut coords = [0.0f64; 4];
    for (i, item) in arr.iter().enumerate() {
        let resolved = deref(doc, item)?;
        coords[i] = obj_to_f64(resolved)?;
    }
    Some(coords)
}

/// Walk a page object and its `/Parent` chain to find an inheritable attribute (e.g. `MediaBox`, `CropBox`, `Rotate`).
pub(crate) fn get_inherited_page_attr<'a>(
    doc: &'a Document,
    page_id: ObjectId,
    key: &[u8],
) -> Option<&'a Object> {
    let mut current_id = Some(page_id);
    let mut visited = HashSet::new();
    while let Some(id) = current_id {
        if !visited.insert(id) {
            break;
        }
        let dict = doc.get_dictionary(id).ok()?;
        if let Ok(val) = dict.get(key) {
            return Some(val);
        }
        current_id = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
    }
    None
}

/// Return a page's effective `MediaBox` (defaults to US Letter `[0, 0, 612, 792]` if missing).
pub(crate) fn get_page_media_box(doc: &Document, page_id: ObjectId) -> [f64; 4] {
    get_inherited_page_attr(doc, page_id, b"MediaBox")
        .and_then(|obj| resolve_rect(doc, obj))
        .unwrap_or([0.0, 0.0, 612.0, 792.0])
}

/// Return a page's effective `CropBox` if explicitly set on the page or an ancestor.
pub(crate) fn get_page_crop_box(doc: &Document, page_id: ObjectId) -> Option<[f64; 4]> {
    get_inherited_page_attr(doc, page_id, b"CropBox").and_then(|obj| resolve_rect(doc, obj))
}

fn normalize_rect(r: [f64; 4]) -> [f64; 4] {
    [r[0].min(r[2]), r[1].min(r[3]), r[0].max(r[2]), r[1].max(r[3])]
}

/// Return a page's visible box (`CropBox` intersected with `MediaBox`),
/// falling back to `MediaBox` if `CropBox` is absent or the intersection is degenerate.
pub(crate) fn get_page_visible_box(doc: &Document, page_id: ObjectId) -> [f64; 4] {
    let mb = normalize_rect(get_page_media_box(doc, page_id));
    let Some(raw_cb) = get_page_crop_box(doc, page_id) else {
        return mb;
    };
    let cb = normalize_rect(raw_cb);
    let llx = mb[0].max(cb[0]);
    let lly = mb[1].max(cb[1]);
    let urx = mb[2].min(cb[2]);
    let ury = mb[3].min(cb[3]);
    if llx.is_finite()
        && lly.is_finite()
        && urx.is_finite()
        && ury.is_finite()
        && urx > llx
        && ury > lly
    {
        [llx, lly, urx, ury]
    } else {
        mb
    }
}

/// Normalize any degree rotation into `{0, 90, 180, 270}`.
pub(crate) fn normalize_rotation(deg: i32) -> i32 {
    let r = deg.rem_euclid(360);
    match r {
        0..=44 | 315..=359 => 0,
        45..=134 => 90,
        135..=224 => 180,
        _ => 270,
    }
}

/// Return a page's effective rotation normalized to `0`, `90`, `180`, or `270`.
pub(crate) fn get_page_rotation(doc: &Document, page_id: ObjectId) -> i32 {
    get_inherited_page_attr(doc, page_id, b"Rotate")
        .and_then(|obj| deref(doc, obj))
        .and_then(obj_to_i64)
        .map(|v| normalize_rotation(v as i32))
        .unwrap_or(0)
}

/// Return ordered page `ObjectId`s (0-indexed position corresponds to `page_index`).
pub(crate) fn get_ordered_page_ids(doc: &Document) -> Vec<ObjectId> {
    doc.get_pages().into_values().collect()
}
