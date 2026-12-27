use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Write};
use std::path::Path;

use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::codecs::jpeg::JpegEncoder;
use image::{ColorType, DynamicImage, GenericImageView, ImageFormat, Rgb, RgbImage};
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};

use super::watermark::f32_obj;
use super::{
    decode_pdf_string, deref, get_inherited_page_attr, get_ordered_page_ids, obj_to_f64, save_doc,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagesToPdfOptions {
    /// `"fit"` | `"a4"` | `"letter"`
    #[serde(default = "default_page_size")]
    pub page_size: String,
    /// Page margin in PDF points (72 pt = 1 in)
    #[serde(default)]
    pub margin: f64,
    /// `"auto"` | `"portrait"` | `"landscape"`
    #[serde(default = "default_orientation")]
    pub orientation: String,
    /// Optional JPEG quality hint (used only if converting images to JPEG; PNG/WebP default to lossless Flate)
    #[serde(default)]
    pub jpeg_quality: Option<u8>,
}

fn default_page_size() -> String {
    "fit".to_string()
}

fn default_orientation() -> String {
    "auto".to_string()
}

impl Default for ImagesToPdfOptions {
    fn default() -> Self {
        Self {
            page_size: "fit".to_string(),
            margin: 0.0,
            orientation: "auto".to_string(),
            jpeg_quality: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StyledLine {
    pub y: f64,
    pub font_size: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageText {
    pub page_index: usize,
    pub text: String,
    pub lines: Vec<String>,
    pub styled_lines: Vec<StyledLine>,
}

/// Convert PNG/JPG/WebP byte slices into a multi-page PDF sized to fit each image.
pub fn images_to_pdf(images: &[Vec<u8>]) -> Result<Vec<u8>, String> {
    images_to_pdf_with_options(images, &ImagesToPdfOptions::default())
}

/// Convert PNG/JPG/WebP byte slices into a multi-page PDF with configurable page size, orientation, and margins.
pub fn images_to_pdf_with_options(
    images: &[Vec<u8>],
    options: &ImagesToPdfOptions,
) -> Result<Vec<u8>, String> {
    if images.is_empty() {
        return Err("images_to_pdf requires at least one image".to_string());
    }

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut page_ids = Vec::with_capacity(images.len());
    let margin = options.margin.max(0.0);

    for (idx, raw_bytes) in images.iter().enumerate() {
        let format = image::guess_format(raw_bytes)
            .map_err(|e| format!("failed to detect image format at index {idx}: {e}"))?;
        let img = image::load_from_memory_with_format(raw_bytes, format)
            .map_err(|e| format!("failed to decode image at index {idx}: {e}"))?;
        let (img_w, img_h) = img.dimensions();
        if img_w == 0 || img_h == 0 {
            return Err(format!("image at index {idx} has zero dimensions"));
        }

        let img_obj_id = embed_image(&mut doc, raw_bytes, format, &img)?;

        // Resolve page dimensions in PDF points
        let (page_w, page_h) = resolve_page_dimensions(
            &options.page_size,
            &options.orientation,
            img_w as f64,
            img_h as f64,
            margin,
        );

        let avail_w = (page_w - 2.0 * margin).max(1.0);
        let avail_h = (page_h - 2.0 * margin).max(1.0);
        let scale = (avail_w / img_w as f64).min(avail_h / img_h as f64);
        let draw_w = img_w as f64 * scale;
        let draw_h = img_h as f64 * scale;
        let draw_x = (page_w - draw_w) * 0.5;
        let draw_y = (page_h - draw_h) * 0.5;

        let ops = vec![
            Operation::new("q", vec![]),
            Operation::new(
                "cm",
                vec![
                    f32_obj(draw_w),
                    0.into(),
                    0.into(),
                    f32_obj(draw_h),
                    f32_obj(draw_x),
                    f32_obj(draw_y),
                ],
            ),
            Operation::new("Do", vec![Object::Name(b"Im0".to_vec())]),
            Operation::new("Q", vec![]),
        ];
        let content_bytes = Content { operations: ops }
            .encode()
            .map_err(|e| format!("failed to encode image page stream: {e}"))?;
        let content_id = doc.add_object(Stream::new(dictionary! {}, content_bytes));

        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), f32_obj(page_w), f32_obj(page_h)],
            "Resources" => dictionary! {
                "XObject" => dictionary! {
                    "Im0" => Object::Reference(img_obj_id),
                },
            },
            "Contents" => Object::Reference(content_id),
        });
        page_ids.push(page_id);
    }

    let kids: Vec<Object> = page_ids.iter().map(|&id| Object::Reference(id)).collect();
    doc.set_object(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => page_ids.len() as i64,
        }),
    );

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    save_doc(&mut doc)
}

/// Extract per-page plain text from a PDF (0-based page indices; `None` extracts all pages).
pub fn extract_text(bytes: &[u8], pages: Option<&[usize]>) -> Result<String, String> {
    let structured = extract_pages_structured(bytes, pages)?;
    let chunks: Vec<String> = structured
        .into_iter()
        .map(|p| format!("--- Page {} ---\n{}", p.page_index + 1, p.text))
        .collect();
    Ok(chunks.join("\n\n"))
}

/// Extract structured Markdown from a PDF, inferring headings from relative font sizes and preserving lists.
pub fn extract_markdown(bytes: &[u8], pages: Option<&[usize]>) -> Result<String, String> {
    let structured = extract_pages_structured(bytes, pages)?;
    if structured.is_empty() {
        return Ok(String::new());
    }

    // Compute median body font size across all extracted lines
    let mut sizes: Vec<f64> = structured
        .iter()
        .flat_map(|p| p.styled_lines.iter().map(|l| l.font_size))
        .filter(|&s| s > 0.5)
        .collect();
    sizes.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let body_size = if sizes.is_empty() {
        12.0
    } else {
        sizes[sizes.len() / 2]
    };

    let mut sections = Vec::with_capacity(structured.len());
    for page in structured {
        let mut md_lines = vec![format!("## Page {}", page.page_index + 1)];
        let mut prev_y: Option<f64> = None;

        for line in page.styled_lines {
            let trimmed = line.text.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(py) = prev_y {
                let gap = (py - line.y).abs();
                if gap > line.font_size * 1.9 {
                    md_lines.push(String::new());
                }
            }
            prev_y = Some(line.y);

            if line.font_size >= body_size * 1.55 {
                md_lines.push(format!("# {trimmed}"));
            } else if line.font_size >= body_size * 1.25 {
                md_lines.push(format!("### {trimmed}"));
            } else if let Some(rest) = trimmed
                .strip_prefix("• ")
                .or_else(|| trimmed.strip_prefix("* "))
            {
                md_lines.push(format!("- {rest}"));
            } else {
                md_lines.push(trimmed.to_string());
            }
        }

        sections.push(md_lines.join("\n"));
    }

    Ok(sections.join("\n\n---\n\n"))
}

/// Extract structured per-page text, plain lines, and baseline-sorted styled lines.
pub fn extract_pages_structured(
    bytes: &[u8],
    pages: Option<&[usize]>,
) -> Result<Vec<PageText>, String> {
    let doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    let targets: Vec<usize> = match pages {
        Some(list) => list
            .iter()
            .copied()
            .filter(|&i| i < page_ids.len())
            .collect(),
        None => (0..page_ids.len()).collect(),
    };

    let mut out = Vec::with_capacity(targets.len());
    for page_index in targets {
        let pid = page_ids[page_index];
        let cmaps = collect_page_tounicode_cmaps(&doc, pid);
        let styled_lines = extract_page_lines(&doc, pid, &cmaps);
        let lines: Vec<String> = styled_lines.iter().map(|l| l.text.clone()).collect();
        let text = lines.join("\n");
        out.push(PageText {
            page_index,
            text,
            lines,
            styled_lines,
        });
    }
    Ok(out)
}

/* ------------------------------------------------------------------ */
/* Image Embedding Helpers                                            */
/* ------------------------------------------------------------------ */

fn resolve_page_dimensions(
    page_size: &str,
    orientation: &str,
    img_w: f64,
    img_h: f64,
    margin: f64,
) -> (f64, f64) {
    let (base_w, base_h) = match page_size.to_lowercase().as_str() {
        "a4" => (595.28, 841.89),
        "letter" => (612.0, 792.0),
        _ => return (img_w + 2.0 * margin, img_h + 2.0 * margin),
    };

    let landscape = match orientation.to_lowercase().as_str() {
        "landscape" => true,
        "portrait" => false,
        _ => img_w > img_h,
    };
    if landscape {
        (base_h, base_w)
    } else {
        (base_w, base_h)
    }
}

fn embed_image(
    doc: &mut Document,
    raw_bytes: &[u8],
    format: ImageFormat,
    img: &DynamicImage,
) -> Result<ObjectId, String> {
    let (w, h) = img.dimensions();

    // Direct lossless pass-through for JPEG
    if format == ImageFormat::Jpeg {
        let color_space = match img.color() {
            ColorType::L8 | ColorType::La8 | ColorType::L16 | ColorType::La16 => "DeviceGray",
            _ => "DeviceRGB",
        };
        let stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => color_space,
                "BitsPerComponent" => 8_i64,
                "Filter" => "DCTDecode",
            },
            raw_bytes.to_vec(),
        );
        return Ok(doc.add_object(stream));
    }

    // PNG / WebP: lossless FlateDecode (+ /SMask if image carries non-opaque alpha)
    let has_alpha = img.color().has_alpha();
    let (color_space, raw_pixels, smask_id) = match img.color() {
        ColorType::L8 | ColorType::L16 => {
            ("DeviceGray", img.to_luma8().into_raw(), None)
        }
        _ if has_alpha => {
            let rgba = img.to_rgba8();
            let mut rgb = Vec::with_capacity((w * h * 3) as usize);
            let mut alpha = Vec::with_capacity((w * h) as usize);
            let mut any_transparent = false;
            for px in rgba.pixels() {
                rgb.push(px[0]);
                rgb.push(px[1]);
                rgb.push(px[2]);
                alpha.push(px[3]);
                if px[3] < 255 {
                    any_transparent = true;
                }
            }
            let smask = if any_transparent {
                let comp_alpha = zlib_compress(&alpha)?;
                let smask_stream = Stream::new(
                    dictionary! {
                        "Type" => "XObject",
                        "Subtype" => "Image",
                        "Width" => w as i64,
                        "Height" => h as i64,
                        "ColorSpace" => "DeviceGray",
                        "BitsPerComponent" => 8_i64,
                        "Filter" => "FlateDecode",
                    },
                    comp_alpha,
                );
                Some(doc.add_object(smask_stream))
            } else {
                None
            };
            ("DeviceRGB", rgb, smask)
        }
        _ => ("DeviceRGB", img.to_rgb8().into_raw(), None),
    };

    let compressed = zlib_compress(&raw_pixels)?;
    let mut dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Image",
        "Width" => w as i64,
        "Height" => h as i64,
        "ColorSpace" => color_space,
        "BitsPerComponent" => 8_i64,
        "Filter" => "FlateDecode",
    };
    if let Some(sid) = smask_id {
        dict.set("SMask", Object::Reference(sid));
    }
    Ok(doc.add_object(Stream::new(dict, compressed)))
}

fn zlib_compress(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(data)
        .map_err(|e| format!("zlib write error: {e}"))?;
    encoder
        .finish()
        .map_err(|e| format!("zlib finish error: {e}"))
}

/* ------------------------------------------------------------------ */
/* Text Extraction & Lightweight /ToUnicode CMap Parser               */
/* ------------------------------------------------------------------ */

type Mat = [f64; 6];
const IDENTITY: Mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

fn mat_mul(a: Mat, b: Mat) -> Mat {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

struct TextRun {
    x: f64,
    y: f64,
    end_x: f64,
    font_size: f64,
    text: String,
}

type ToUnicodeMap = HashMap<Vec<u8>, String>;

fn collect_page_tounicode_cmaps(doc: &Document, page_id: ObjectId) -> HashMap<Vec<u8>, ToUnicodeMap> {
    let mut result = HashMap::new();
    let Some(res_obj) = get_inherited_page_attr(doc, page_id, b"Resources") else {
        return result;
    };
    let Some(Object::Dictionary(res_dict)) = deref(doc, res_obj) else {
        return result;
    };
    let Ok(font_map_obj) = res_dict.get(b"Font") else {
        return result;
    };
    let Some(Object::Dictionary(font_map)) = deref(doc, font_map_obj) else {
        return result;
    };

    for (font_key, f_obj) in font_map.iter() {
        let Some(Object::Dictionary(f_dict)) = deref(doc, f_obj) else {
            continue;
        };
        let Ok(tu_obj) = f_dict.get(b"ToUnicode") else {
            continue;
        };
        let Some(Object::Stream(tu_stream)) = deref(doc, tu_obj) else {
            continue;
        };
        let decoded = tu_stream
            .decompressed_content()
            .unwrap_or_else(|_| tu_stream.content.clone());
        let map = parse_tounicode_cmap(&decoded);
        if !map.is_empty() {
            result.insert(font_key.clone(), map);
        }
    }
    result
}

fn parse_tounicode_cmap(bytes: &[u8]) -> ToUnicodeMap {
    let text = String::from_utf8_lossy(bytes);
    let mut map = HashMap::new();

    // Parse beginbfchar ... endbfchar
    let mut rest = text.as_ref();
    while let Some(start) = rest.find("beginbfchar") {
        let after = &rest[start + "beginbfchar".len()..];
        let Some(end) = after.find("endbfchar") else {
            break;
        };
        let block = &after[..end];
        let hex_tokens = extract_hex_tokens(block);
        let mut i = 0;
        while i + 1 < hex_tokens.len() {
            if let Some(src) = parse_hex_bytes(&hex_tokens[i]) {
                if let Some(dst) = decode_utf16be_hex(&hex_tokens[i + 1]) {
                    map.insert(src, dst);
                }
            }
            i += 2;
        }
        rest = &after[end + "endbfchar".len()..];
    }

    // Parse beginbfrange ... endbfrange
    let mut rest = text.as_ref();
    while let Some(start) = rest.find("beginbfrange") {
        let after = &rest[start + "beginbfrange".len()..];
        let Some(end) = after.find("endbfrange") else {
            break;
        };
        let block = &after[..end];
        for line in block.lines() {
            let toks = extract_hex_tokens(line);
            if toks.len() >= 3 && !line.contains('[') {
                if let (Some(lo), Some(hi), Some(dst_start)) = (
                    parse_hex_bytes(&toks[0]),
                    parse_hex_bytes(&toks[1]),
                    parse_hex_bytes(&toks[2]),
                ) {
                    if lo.len() == hi.len() && lo.len() <= 2 && dst_start.len() == 2 {
                        let lo_v = bytes_to_u32(&lo);
                        let hi_v = bytes_to_u32(&hi);
                        let mut code = u16::from_be_bytes([dst_start[0], dst_start[1]]);
                        if hi_v >= lo_v && hi_v - lo_v <= 1024 {
                            for src_v in lo_v..=hi_v {
                                let src_b = if lo.len() == 1 {
                                    vec![src_v as u8]
                                } else {
                                    (src_v as u16).to_be_bytes().to_vec()
                                };
                                if let Some(ch) = char::from_u32(code as u32) {
                                    map.insert(src_b, ch.to_string());
                                }
                                code = code.wrapping_add(1);
                            }
                        }
                    }
                }
            }
        }
        rest = &after[end + "endbfrange".len()..];
    }

    map
}

fn extract_hex_tokens(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = s;
    while let Some(open) = rest.find('<') {
        let after = &rest[open + 1..];
        let Some(close) = after.find('>') else {
            break;
        };
        out.push(after[..close].trim().to_string());
        rest = &after[close + 1..];
    }
    out
}

fn parse_hex_bytes(hex: &str) -> Option<Vec<u8>> {
    let clean: String = hex.chars().filter(|c| !c.is_whitespace()).collect();
    if clean.is_empty() || clean.len() % 2 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(clean.len() / 2);
    for i in (0..clean.len()).step_by(2) {
        out.push(u8::from_str_radix(&clean[i..i + 2], 16).ok()?);
    }
    Some(out)
}

fn decode_utf16be_hex(hex: &str) -> Option<String> {
    let bytes = parse_hex_bytes(hex)?;
    if bytes.len() % 2 != 0 {
        return None;
    }
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|c| u16::from_be_bytes([c[0], c[1]]))
        .collect();
    Some(String::from_utf16_lossy(&units))
}

fn bytes_to_u32(b: &[u8]) -> u32 {
    let mut acc = 0u32;
    for &byte in b {
        acc = (acc << 8) | byte as u32;
    }
    acc
}

fn decode_pdf_text_with_cmap(bytes: &[u8], cmap: Option<&ToUnicodeMap>) -> String {
    if let Some(map) = cmap {
        let mut out = String::new();
        let mut i = 0;
        let mut matched_any = false;
        while i < bytes.len() {
            if i + 1 < bytes.len() {
                if let Some(s) = map.get(&bytes[i..i + 2]) {
                    out.push_str(s);
                    i += 2;
                    matched_any = true;
                    continue;
                }
            }
            if let Some(s) = map.get(&bytes[i..i + 1]) {
                out.push_str(s);
                i += 1;
                matched_any = true;
                continue;
            }
            out.push(bytes[i] as char);
            i += 1;
        }
        if matched_any {
            return out;
        }
    }
    decode_pdf_string(bytes)
}

fn extract_page_lines(
    doc: &Document,
    page_id: ObjectId,
    cmaps: &HashMap<Vec<u8>, ToUnicodeMap>,
) -> Vec<StyledLine> {
    let raw = doc.get_page_content(page_id).unwrap_or_default();
    if raw.is_empty() {
        return Vec::new();
    }
    let Ok(content) = Content::decode(&raw) else {
        return Vec::new();
    };

    let mut runs: Vec<TextRun> = Vec::new();
    let mut ctm = IDENTITY;
    let mut ctm_stack: Vec<Mat> = Vec::new();
    let mut tm = IDENTITY;
    let mut tlm = IDENTITY;
    let mut font_size = 12.0f64;
    let mut leading = 14.0f64;
    let mut current_font: Vec<u8> = Vec::new();

    for op in &content.operations {
        match op.operator.as_str() {
            "q" => ctm_stack.push(ctm),
            "Q" => {
                if let Some(prev) = ctm_stack.pop() {
                    ctm = prev;
                }
            }
            "cm" if op.operands.len() == 6 => {
                if let Some(m) = operands_to_mat(&op.operands) {
                    ctm = mat_mul(m, ctm);
                }
            }
            "BT" => {
                tm = IDENTITY;
                tlm = IDENTITY;
            }
            "Tf" if op.operands.len() >= 2 => {
                if let Ok(name) = op.operands[0].as_name() {
                    current_font = name.to_vec();
                }
                if let Some(fs) = obj_to_f64(&op.operands[1]) {
                    font_size = fs.abs().max(1.0);
                }
            }
            "TL" if !op.operands.is_empty() => {
                if let Some(tl) = obj_to_f64(&op.operands[0]) {
                    leading = tl;
                }
            }
            "Tm" if op.operands.len() == 6 => {
                if let Some(m) = operands_to_mat(&op.operands) {
                    tm = m;
                    tlm = m;
                }
            }
            "Td" if op.operands.len() == 2 => {
                if let (Some(tx), Some(ty)) =
                    (obj_to_f64(&op.operands[0]), obj_to_f64(&op.operands[1]))
                {
                    tlm = mat_mul([1.0, 0.0, 0.0, 1.0, tx, ty], tlm);
                    tm = tlm;
                }
            }
            "TD" if op.operands.len() == 2 => {
                if let (Some(tx), Some(ty)) =
                    (obj_to_f64(&op.operands[0]), obj_to_f64(&op.operands[1]))
                {
                    leading = -ty;
                    tlm = mat_mul([1.0, 0.0, 0.0, 1.0, tx, ty], tlm);
                    tm = tlm;
                }
            }
            "T*" => {
                tlm = mat_mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                tm = tlm;
            }
            "Tj" => {
                if let Some(Object::String(bytes, _)) = op.operands.first() {
                    let s = decode_pdf_text_with_cmap(bytes, cmaps.get(&current_font));
                    push_run(&mut runs, tm, ctm, font_size, s);
                    let w = bytes.len() as f64 * font_size * 0.52;
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, w, 0.0], tm);
                }
            }
            "'" => {
                tlm = mat_mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                tm = tlm;
                if let Some(Object::String(bytes, _)) = op.operands.first() {
                    let s = decode_pdf_text_with_cmap(bytes, cmaps.get(&current_font));
                    push_run(&mut runs, tm, ctm, font_size, s);
                    let w = bytes.len() as f64 * font_size * 0.52;
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, w, 0.0], tm);
                }
            }
            "\"" => {
                tlm = mat_mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                tm = tlm;
                if let Some(Object::String(bytes, _)) = op.operands.get(2) {
                    let s = decode_pdf_text_with_cmap(bytes, cmaps.get(&current_font));
                    push_run(&mut runs, tm, ctm, font_size, s);
                    let w = bytes.len() as f64 * font_size * 0.52;
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, w, 0.0], tm);
                }
            }
            "TJ" => {
                if let Some(Object::Array(items)) = op.operands.first() {
                    let mut combined = String::new();
                    let mut total_w = 0.0f64;
                    let cmap = cmaps.get(&current_font);
                    for item in items {
                        match item {
                            Object::String(bytes, _) => {
                                combined.push_str(&decode_pdf_text_with_cmap(bytes, cmap));
                                total_w += bytes.len() as f64 * font_size * 0.52;
                            }
                            other => {
                                if let Some(kern) = obj_to_f64(other) {
                                    // Negative kerning pushes cursor right; big gap => word space
                                    if kern < -180.0 && !combined.ends_with(' ') && !combined.is_empty() {
                                        combined.push(' ');
                                    }
                                    total_w -= (kern / 1000.0) * font_size;
                                }
                            }
                        }
                    }
                    push_run(&mut runs, tm, ctm, font_size, combined);
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, total_w, 0.0], tm);
                }
            }
            _ => {}
        }
    }

    // Group runs into lines sorted top-to-bottom (descending y) and left-to-right (ascending x)
    runs.sort_by(|a, b| {
        let dy = (b.y - a.y).abs();
        let tol = a.font_size.max(b.font_size) * 0.35;
        if dy <= tol {
            a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal)
        } else {
            b.y.partial_cmp(&a.y).unwrap_or(std::cmp::Ordering::Equal)
        }
    });

    let mut lines: Vec<StyledLine> = Vec::new();
    let mut last_end_x = 0.0f64;

    for run in runs {
        if run.text.is_empty() {
            continue;
        }
        if let Some(last) = lines.last_mut() {
            let tol = last.font_size.max(run.font_size) * 0.35;
            if (last.y - run.y).abs() <= tol {
                let gap = run.x - last_end_x;
                if gap > run.font_size * 0.18
                    && !last.text.ends_with(' ')
                    && !run.text.starts_with(' ')
                {
                    last.text.push(' ');
                }
                last.text.push_str(&run.text);
                last.font_size = last.font_size.max(run.font_size);
                last_end_x = run.end_x;
                continue;
            }
        }
        last_end_x = run.end_x;
        lines.push(StyledLine {
            y: run.y,
            font_size: run.font_size,
            text: run.text,
        });
    }

    lines
}

fn push_run(runs: &mut Vec<TextRun>, tm: Mat, ctm: Mat, font_size: f64, text: String) {
    if text.trim().is_empty() {
        return;
    }
    let m = mat_mul(tm, ctm);
    let x = m[4];
    let y = m[5];
    let eff_scale = (m[0] * m[0] + m[1] * m[1]).sqrt().max(0.01);
    let eff_font_size = font_size * eff_scale;
    let width = text.chars().count() as f64 * eff_font_size * 0.52;
    runs.push(TextRun {
        x,
        y,
        end_x: x + width,
        font_size: eff_font_size,
        text,
    });
}

fn operands_to_mat(operands: &[Object]) -> Option<Mat> {
    if operands.len() != 6 {
        return None;
    }
    Some([
        obj_to_f64(&operands[0])?,
        obj_to_f64(&operands[1])?,
        obj_to_f64(&operands[2])?,
        obj_to_f64(&operands[3])?,
        obj_to_f64(&operands[4])?,
        obj_to_f64(&operands[5])?,
    ])
}

/* ------------------------------------------------------------------ */
/* Vertical Long-Image Stitching & Safe Batch File Writer             */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StitchImagesOptions {
    /// `"png"` | `"jpeg"` | `"webp"`
    #[serde(default = "default_stitch_format")]
    pub format: String,
    /// Encoder quality hint (10..=100), used for JPEG
    #[serde(default = "default_stitch_quality")]
    pub quality: u8,
    /// Vertical gap in pixels between consecutive pages
    #[serde(default)]
    pub gap: u32,
    /// Background color hex string (`#RRGGBB` or `#RGB`), defaults to `#ffffff`
    #[serde(default = "default_stitch_bg")]
    pub background_hex: String,
}

fn default_stitch_format() -> String {
    "png".to_string()
}

fn default_stitch_quality() -> u8 {
    92
}

fn default_stitch_bg() -> String {
    "#ffffff".to_string()
}

impl Default for StitchImagesOptions {
    fn default() -> Self {
        Self {
            format: default_stitch_format(),
            quality: default_stitch_quality(),
            gap: 0,
            background_hex: default_stitch_bg(),
        }
    }
}

fn parse_hex_rgb(hex: &str) -> [u8; 3] {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 3 {
        let mut chars = clean.chars();
        let expand = |c: Option<char>| -> u8 {
            c.and_then(|ch| ch.to_digit(16))
                .map(|v| (v * 17) as u8)
                .unwrap_or(255)
        };
        return [expand(chars.next()), expand(chars.next()), expand(chars.next())];
    }
    if clean.len() >= 6 {
        let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(255);
        let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(255);
        let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(255);
        return [r, g, b];
    }
    [255, 255, 255]
}

/// Stitch multiple encoded images vertically into a single long image.
pub fn stitch_images_vertical(
    images: &[Vec<u8>],
    options: &StitchImagesOptions,
) -> Result<Vec<u8>, String> {
    if images.is_empty() {
        return Err("stitch_images_vertical requires at least one image".to_string());
    }

    let bg = parse_hex_rgb(&options.background_hex);
    let mut decoded = Vec::with_capacity(images.len());
    let mut max_width: u32 = 0;
    let mut total_height: u32 = 0;

    for (idx, raw) in images.iter().enumerate() {
        let img = image::load_from_memory(raw)
            .map_err(|e| format!("failed to decode image at index {idx}: {e}"))?;
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        if w == 0 || h == 0 {
            return Err(format!("image at index {idx} has zero dimensions"));
        }
        max_width = max_width.max(w);
        total_height = total_height
            .checked_add(h)
            .ok_or_else(|| "stitched image height overflow".to_string())?;
        if idx > 0 {
            total_height = total_height
                .checked_add(options.gap)
                .ok_or_else(|| "stitched image height overflow".to_string())?;
        }
        decoded.push(rgba);
    }

    let total_pixels = (max_width as u64).saturating_mul(total_height as u64);
    if total_pixels > 250_000_000 {
        return Err(
            "合成长图尺寸过大（超过 2.5 亿像素），请降低 DPI 或减少页码范围后重试。".to_string(),
        );
    }

    let mut canvas = RgbImage::from_pixel(max_width, total_height, Rgb(bg));
    let mut cursor_y: u32 = 0;
    for (idx, rgba) in decoded.iter().enumerate() {
        let (w, h) = rgba.dimensions();
        let offset_x = (max_width - w) / 2;
        for y in 0..h {
            for x in 0..w {
                let px = rgba.get_pixel(x, y);
                let alpha = px[3] as u32;
                let out_px = if alpha == 255 {
                    Rgb([px[0], px[1], px[2]])
                } else if alpha == 0 {
                    Rgb(bg)
                } else {
                    let inv = 255 - alpha;
                    Rgb([
                        ((px[0] as u32 * alpha + bg[0] as u32 * inv + 127) / 255) as u8,
                        ((px[1] as u32 * alpha + bg[1] as u32 * inv + 127) / 255) as u8,
                        ((px[2] as u32 * alpha + bg[2] as u32 * inv + 127) / 255) as u8,
                    ])
                };
                canvas.put_pixel(offset_x + x, cursor_y + y, out_px);
            }
        }
        cursor_y = cursor_y.saturating_add(h);
        if idx + 1 < decoded.len() {
            cursor_y = cursor_y.saturating_add(options.gap);
        }
    }

    let quality = options.quality.clamp(10, 100);
    let mut buf = Vec::new();
    match options.format.trim().to_ascii_lowercase().as_str() {
        "jpeg" | "jpg" => {
            let mut encoder = JpegEncoder::new_with_quality(&mut buf, quality);
            encoder
                .encode_image(&DynamicImage::ImageRgb8(canvas))
                .map_err(|e| format!("failed to encode stitched JPEG: {e}"))?;
        }
        "webp" => {
            DynamicImage::ImageRgb8(canvas)
                .write_to(&mut Cursor::new(&mut buf), ImageFormat::WebP)
                .map_err(|e| format!("failed to encode stitched WebP: {e}"))?;
        }
        _ => {
            DynamicImage::ImageRgb8(canvas)
                .write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
                .map_err(|e| format!("failed to encode stitched PNG: {e}"))?;
        }
    }
    Ok(buf)
}

/// Safely write a batch of `(file_name, bytes)` entries into `dir_path`, rejecting path traversal.
pub fn save_files_to_dir(
    dir_path: &Path,
    files: &[(String, Vec<u8>)],
) -> Result<Vec<String>, String> {
    if dir_path.as_os_str().is_empty() {
        return Err("target directory path must not be empty".to_string());
    }
    fs::create_dir_all(dir_path)
        .map_err(|e| format!("failed to create directory {}: {e}", dir_path.display()))?;

    let mut written = Vec::with_capacity(files.len());
    for (file_name, data) in files {
        if file_name.is_empty()
            || file_name.contains('/')
            || file_name.contains('\\')
            || file_name.contains("..")
            || Path::new(file_name)
                .file_name()
                .and_then(|n| n.to_str())
                != Some(file_name.as_str())
        {
            return Err(format!("invalid output file name: \"{file_name}\""));
        }
        let target = dir_path.join(file_name);
        fs::write(&target, data)
            .map_err(|e| format!("failed to write {}: {e}", target.display()))?;
        written.push(target.to_string_lossy().to_string());
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    fn make_encoded_image(format: ImageFormat) -> Vec<u8> {
        let img = ImageBuffer::from_pixel(4, 3, Rgba([24u8, 120u8, 220u8, 255u8]));
        let mut buf = Vec::new();
        DynamicImage::ImageRgba8(img)
            .write_to(&mut Cursor::new(&mut buf), format)
            .expect("encode test image");
        buf
    }

    #[test]
    fn converts_extended_image_formats_to_pdf() {
        let images = vec![
            make_encoded_image(ImageFormat::Png),
            make_encoded_image(ImageFormat::Jpeg),
            make_encoded_image(ImageFormat::Bmp),
            make_encoded_image(ImageFormat::Gif),
            make_encoded_image(ImageFormat::Tiff),
            make_encoded_image(ImageFormat::Ico),
        ];
        let options = ImagesToPdfOptions {
            page_size: "a4".to_string(),
            margin: 18.0,
            orientation: "auto".to_string(),
            jpeg_quality: None,
        };
        let pdf_bytes = images_to_pdf_with_options(&images, &options)
            .expect("convert extended formats to pdf");
        assert!(pdf_bytes.starts_with(b"%PDF"));
        let doc = Document::load_mem(&pdf_bytes).expect("parse generated pdf");
        assert_eq!(doc.get_pages().len(), 6);
    }
}
