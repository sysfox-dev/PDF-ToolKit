use std::collections::BTreeSet;

use chrono::Utc;
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};

use super::{deref, get_inherited_page_attr, get_ordered_page_ids, get_page_visible_box, save_doc};

fn default_black() -> String {
    "#000000".to_string()
}

fn default_bates_margin() -> f64 {
    28.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkConfig {
    pub text: String,
    pub opacity: f64,
    pub font_size: f64,
    pub rotation: f64,
    pub color: String,
    pub position: String,
    #[serde(default)]
    pub page_range: Option<String>,
    #[serde(default)]
    pub layer: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeaderFooterConfig {
    pub header_left: String,
    pub header_center: String,
    pub header_right: String,
    pub footer_left: String,
    pub footer_center: String,
    pub footer_right: String,
    pub font_size: f64,
    pub margin: f64,
    #[serde(default = "default_black")]
    pub color: String,
    #[serde(default)]
    pub page_range: Option<String>,
    #[serde(default)]
    pub start_number: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatesConfig {
    pub prefix: String,
    pub suffix: String,
    pub start_number: u64,
    pub digits: usize,
    pub position: String,
    pub font_size: f64,
    #[serde(default = "default_black")]
    pub color: String,
    #[serde(default = "default_bates_margin")]
    pub margin: f64,
    #[serde(default)]
    pub page_range: Option<String>,
}

/// Apply a centered, corner, or tiled rotated text watermark with ExtGState opacity.
pub fn apply_watermark(bytes: &[u8], config: &WatermarkConfig) -> Result<Vec<u8>, String> {
    if config.text.trim().is_empty() {
        return Err("watermark text must not be empty".to_string());
    }
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    let target_indices = parse_page_range_1based(config.page_range.as_deref(), page_ids.len());
    if target_indices.is_empty() {
        return save_doc(&mut doc);
    }

    let font_size = config.font_size.clamp(6.0, 300.0);
    let opacity = config.opacity.clamp(0.02, 1.0);
    let (r, g, b) = parse_hex_color(&config.color);
    let rad = config.rotation.to_radians();
    let cos = rad.cos();
    let sin = rad.sin();
    let under_layer = config
        .layer
        .as_deref()
        .map(|l| l.eq_ignore_ascii_case("under"))
        .unwrap_or(false);

    let gs_name = format!("PTK_GS_{}", (opacity * 1000.0).round() as u32);
    let font_res_name = "PTK_HelvB";

    for idx in target_indices {
        let pid = page_ids[idx];
        let mb = get_page_visible_box(&doc, pid);
        let (x0, y0, w, h) = (mb[0], mb[1], mb[2] - mb[0], mb[3] - mb[1]);

        ensure_font_resource(&mut doc, pid, font_res_name, "Helvetica-Bold")?;
        ensure_ext_gstate(&mut doc, pid, &gs_name, opacity)?;

        let tw = estimate_text_width(&config.text, font_size);
        let mut ops = vec![
            Operation::new("q", vec![]),
            Operation::new("gs", vec![Object::Name(gs_name.as_bytes().to_vec())]),
            Operation::new("rg", vec![f32_obj(r), f32_obj(g), f32_obj(b)]),
        ];

        let push_stamp = |ops: &mut Vec<Operation>, cx: f64, cy: f64| {
            let dx = -tw / 2.0;
            let dy = -font_size * 0.35;
            let tx = cx + dx * cos - dy * sin;
            let ty = cy + dx * sin + dy * cos;
            ops.push(Operation::new("BT", vec![]));
            ops.push(Operation::new(
                "Tf",
                vec![Object::Name(font_res_name.as_bytes().to_vec()), f32_obj(font_size)],
            ));
            ops.push(Operation::new(
                "Tm",
                vec![
                    f32_obj(cos),
                    f32_obj(sin),
                    f32_obj(-sin),
                    f32_obj(cos),
                    f32_obj(tx),
                    f32_obj(ty),
                ],
            ));
            ops.push(Operation::new("Tj", vec![Object::string_literal(config.text.as_str())]));
            ops.push(Operation::new("ET", vec![]));
        };

        match config.position.to_lowercase().as_str() {
            "tile" => {
                let step_x = (tw + font_size * 2.2).max(150.0);
                let step_y = (font_size * 4.2).max(130.0);
                let mut row = 0usize;
                let mut cy = y0 - step_y * 0.5;
                while cy <= y0 + h + step_y {
                    let offset_x = if row % 2 == 1 { step_x * 0.5 } else { 0.0 };
                    let mut cx = x0 - step_x * 0.5 + offset_x;
                    while cx <= x0 + w + step_x {
                        push_stamp(&mut ops, cx, cy);
                        cx += step_x;
                    }
                    cy += step_y;
                    row += 1;
                }
            }
            "top-left" => push_stamp(&mut ops, x0 + w * 0.22, y0 + h * 0.85),
            "top-right" => push_stamp(&mut ops, x0 + w * 0.78, y0 + h * 0.85),
            "bottom-left" => push_stamp(&mut ops, x0 + w * 0.22, y0 + h * 0.15),
            "bottom-right" => push_stamp(&mut ops, x0 + w * 0.78, y0 + h * 0.15),
            _ => push_stamp(&mut ops, x0 + w * 0.5, y0 + h * 0.5),
        }

        ops.push(Operation::new("Q", vec![]));
        let overlay = Content { operations: ops }
            .encode()
            .map_err(|e| format!("failed to encode watermark stream: {e}"))?;

        if under_layer {
            inject_page_content(&mut doc, pid, &overlay, true)?;
        } else {
            inject_page_content(&mut doc, pid, &overlay, false)?;
        }
    }

    save_doc(&mut doc)
}

/// Apply headers and footers with `{page}`, `{total}`, and `{date}` token substitution.
pub fn apply_header_footer(bytes: &[u8], config: &HeaderFooterConfig) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    let total_pages = page_ids.len();
    let target_indices = parse_page_range_1based(config.page_range.as_deref(), total_pages);
    if target_indices.is_empty() {
        return save_doc(&mut doc);
    }

    let font_size = config.font_size.clamp(5.0, 72.0);
    let margin = config.margin.max(6.0);
    let start_num = config.start_number.unwrap_or(1);
    let (r, g, b) = parse_hex_color(&config.color);
    let date_str = Utc::now().format("%Y-%m-%d").to_string();
    let font_res_name = "PTK_Helv";

    let resolve = |tpl: &str, page_num: u64| -> String {
        tpl.replace("{page}", &page_num.to_string())
            .replace("{total}", &total_pages.to_string())
            .replace("{date}", &date_str)
    };

    for idx in target_indices {
        let pid = page_ids[idx];
        let mb = get_page_visible_box(&doc, pid);
        let (x0, y0, w, h) = (mb[0], mb[1], mb[2] - mb[0], mb[3] - mb[1]);
        let page_num = start_num + idx as u64;

        let entries: [(&str, f64, &str); 6] = [
            (&config.header_left, y0 + h - margin - font_size * 0.8, "left"),
            (&config.header_center, y0 + h - margin - font_size * 0.8, "center"),
            (&config.header_right, y0 + h - margin - font_size * 0.8, "right"),
            (&config.footer_left, y0 + margin, "left"),
            (&config.footer_center, y0 + margin, "center"),
            (&config.footer_right, y0 + margin, "right"),
        ];

        let mut ops = vec![
            Operation::new("q", vec![]),
            Operation::new("rg", vec![f32_obj(r), f32_obj(g), f32_obj(b)]),
        ];
        let mut drew_any = false;

        for (tpl, y, align) in entries {
            let text = resolve(tpl, page_num);
            if text.is_empty() {
                continue;
            }
            drew_any = true;
            let tw = estimate_text_width(&text, font_size);
            let x = match align {
                "left" => x0 + margin,
                "center" => x0 + (w - tw) / 2.0,
                _ => x0 + w - margin - tw,
            };
            ops.push(Operation::new("BT", vec![]));
            ops.push(Operation::new(
                "Tf",
                vec![Object::Name(font_res_name.as_bytes().to_vec()), f32_obj(font_size)],
            ));
            ops.push(Operation::new("Tm", vec![1.into(), 0.into(), 0.into(), 1.into(), f32_obj(x), f32_obj(y)]));
            ops.push(Operation::new("Tj", vec![Object::string_literal(text)]));
            ops.push(Operation::new("ET", vec![]));
        }

        if !drew_any {
            continue;
        }
        ops.push(Operation::new("Q", vec![]));

        ensure_font_resource(&mut doc, pid, font_res_name, "Helvetica")?;
        let overlay = Content { operations: ops }
            .encode()
            .map_err(|e| format!("failed to encode header/footer stream: {e}"))?;
        inject_page_content(&mut doc, pid, &overlay, false)?;
    }

    save_doc(&mut doc)
}

/// Apply sequential Bates numbers (e.g. `PREFIX-000001`) across pages.
pub fn apply_bates(bytes: &[u8], config: &BatesConfig) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    let target_indices = parse_page_range_1based(config.page_range.as_deref(), page_ids.len());
    if target_indices.is_empty() {
        return save_doc(&mut doc);
    }

    let font_size = config.font_size.clamp(5.0, 72.0);
    let margin = config.margin.max(6.0);
    let digits = config.digits.max(1).min(18);
    let (r, g, b) = parse_hex_color(&config.color);
    let font_res_name = "PTK_CourB";

    for (seq, idx) in target_indices.into_iter().enumerate() {
        let pid = page_ids[idx];
        let mb = get_page_visible_box(&doc, pid);
        let (x0, y0, w, h) = (mb[0], mb[1], mb[2] - mb[0], mb[3] - mb[1]);

        let stamp = format!(
            "{}{:0width$}{}",
            config.prefix,
            config.start_number + seq as u64,
            config.suffix,
            width = digits
        );
        let tw = estimate_mono_text_width(&stamp, font_size);
        let pos = config.position.to_lowercase();
        let y = if pos.starts_with("top") {
            y0 + h - margin - font_size * 0.8
        } else {
            y0 + margin
        };
        let x = if pos.ends_with("left") {
            x0 + margin
        } else if pos.ends_with("center") {
            x0 + (w - tw) / 2.0
        } else {
            x0 + w - margin - tw
        };

        ensure_font_resource(&mut doc, pid, font_res_name, "Courier-Bold")?;
        let ops = vec![
            Operation::new("q", vec![]),
            Operation::new("rg", vec![f32_obj(r), f32_obj(g), f32_obj(b)]),
            Operation::new("BT", vec![]),
            Operation::new(
                "Tf",
                vec![Object::Name(font_res_name.as_bytes().to_vec()), f32_obj(font_size)],
            ),
            Operation::new("Tm", vec![1.into(), 0.into(), 0.into(), 1.into(), f32_obj(x), f32_obj(y)]),
            Operation::new("Tj", vec![Object::string_literal(stamp)]),
            Operation::new("ET", vec![]),
            Operation::new("Q", vec![]),
        ];
        let overlay = Content { operations: ops }
            .encode()
            .map_err(|e| format!("failed to encode Bates stream: {e}"))?;
        inject_page_content(&mut doc, pid, &overlay, false)?;
    }

    save_doc(&mut doc)
}

/* ------------------------------------------------------------------ */
/* Shared Helpers (also reused by redact.rs)                          */
/* ------------------------------------------------------------------ */

pub(crate) fn parse_hex_color(hex: &str) -> (f64, f64, f64) {
    let clean = hex.trim().trim_start_matches('#');
    let expanded = if clean.len() == 3 {
        let mut s = String::with_capacity(6);
        for c in clean.chars() {
            s.push(c);
            s.push(c);
        }
        s
    } else if clean.len() >= 6 {
        clean[..6].to_string()
    } else {
        "000000".to_string()
    };
    let val = u32::from_str_radix(&expanded, 16).unwrap_or(0);
    let r = ((val >> 16) & 0xFF) as f64 / 255.0;
    let g = ((val >> 8) & 0xFF) as f64 / 255.0;
    let b = (val & 0xFF) as f64 / 255.0;
    (r, g, b)
}

pub(crate) fn f32_obj(v: f64) -> Object {
    Object::Real(v as f32)
}

pub(crate) fn estimate_text_width(text: &str, font_size: f64) -> f64 {
    let units: f64 = text
        .chars()
        .map(|c| match c {
            ' ' | 'i' | 'l' | 'I' | '.' | ',' | ':' | ';' | '!' | '|' => 0.30,
            'W' | 'M' | 'm' | 'w' | '@' => 0.85,
            c if !c.is_ascii() => 1.0,
            _ if c.is_ascii_uppercase() => 0.66,
            _ => 0.54,
        })
        .sum();
    units * font_size
}

fn estimate_mono_text_width(text: &str, font_size: f64) -> f64 {
    text.chars().count() as f64 * 0.6 * font_size
}

pub(crate) fn parse_page_range_1based(range: Option<&str>, total_pages: usize) -> Vec<usize> {
    if total_pages == 0 {
        return Vec::new();
    }
    let Some(raw) = range.map(str::trim).filter(|s| !s.is_empty()) else {
        return (0..total_pages).collect();
    };
    let mut set = BTreeSet::new();
    for part in raw.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((a_s, b_s)) = trimmed.split_once('-') {
            if let (Ok(a), Ok(b)) = (a_s.trim().parse::<usize>(), b_s.trim().parse::<usize>()) {
                let lo = a.min(b).max(1);
                let hi = a.max(b).min(total_pages);
                for p in lo..=hi {
                    set.insert(p - 1);
                }
            }
        } else if let Ok(p) = trimmed.parse::<usize>() {
            if p >= 1 && p <= total_pages {
                set.insert(p - 1);
            }
        }
    }
    set.into_iter().collect()
}

pub(crate) fn ensure_page_local_resources(
    doc: &mut Document,
    page_id: ObjectId,
) -> Result<Dictionary, String> {
    let existing = get_inherited_page_attr(doc, page_id, b"Resources")
        .and_then(|o| deref(doc, o))
        .and_then(|o| o.as_dict().ok())
        .cloned()
        .unwrap_or_default();
    Ok(existing)
}

pub(crate) fn ensure_font_resource(
    doc: &mut Document,
    page_id: ObjectId,
    res_name: &str,
    base_font: &str,
) -> Result<(), String> {
    let mut resources = ensure_page_local_resources(doc, page_id)?;
    let mut font_dict = match resources.get(b"Font").ok() {
        Some(obj) => deref(doc, obj)
            .and_then(|o| o.as_dict().ok())
            .cloned()
            .unwrap_or_default(),
        None => Dictionary::new(),
    };

    if !font_dict.has(res_name.as_bytes()) {
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => base_font,
            "Encoding" => "WinAnsiEncoding",
        });
        font_dict.set(res_name, Object::Reference(font_id));
        resources.set("Font", Object::Dictionary(font_dict));
        if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
            page_dict.set("Resources", Object::Dictionary(resources));
        }
    }
    Ok(())
}

fn ensure_ext_gstate(
    doc: &mut Document,
    page_id: ObjectId,
    gs_name: &str,
    opacity: f64,
) -> Result<(), String> {
    let mut resources = ensure_page_local_resources(doc, page_id)?;
    let mut gs_dict = match resources.get(b"ExtGState").ok() {
        Some(obj) => deref(doc, obj)
            .and_then(|o| o.as_dict().ok())
            .cloned()
            .unwrap_or_default(),
        None => Dictionary::new(),
    };

    let gs_obj_id = doc.add_object(dictionary! {
        "Type" => "ExtGState",
        "ca" => Object::Real(opacity as f32),
        "CA" => Object::Real(opacity as f32),
    });
    gs_dict.set(gs_name, Object::Reference(gs_obj_id));
    resources.set("ExtGState", Object::Dictionary(gs_dict));
    if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
        page_dict.set("Resources", Object::Dictionary(resources));
    }
    Ok(())
}

pub(crate) fn inject_page_content(
    doc: &mut Document,
    page_id: ObjectId,
    snippet: &[u8],
    prepend: bool,
) -> Result<(), String> {
    let existing_bytes = doc.get_page_content(page_id).unwrap_or_default();
    let mut combined = Vec::with_capacity(existing_bytes.len() + snippet.len() + 8);
    if prepend {
        combined.extend_from_slice(snippet);
        combined.push(b'\n');
        combined.extend_from_slice(b"q\n");
        combined.extend_from_slice(&existing_bytes);
        combined.extend_from_slice(b"\nQ\n");
    } else {
        if !existing_bytes.is_empty() {
            combined.extend_from_slice(b"q\n");
            combined.extend_from_slice(&existing_bytes);
            combined.extend_from_slice(b"\nQ\n");
        }
        combined.extend_from_slice(snippet);
        combined.push(b'\n');
    }

    let mut stream = Stream::new(dictionary! {}, combined);
    let _ = stream.compress();
    let stream_id = doc.add_object(stream);
    if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
        page_dict.set("Contents", Object::Reference(stream_id));
    }
    Ok(())
}
