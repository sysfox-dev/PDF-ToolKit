use std::collections::HashMap;

use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, Stream};
use serde::{Deserialize, Serialize};

use super::watermark::{ensure_font_resource, estimate_text_width, f32_obj, parse_hex_color};
use super::{get_ordered_page_ids, get_page_visible_box, obj_to_f64, save_doc};

/// Redaction rectangle specified in normalized `[0..1]` top-left coordinates.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactionRegion {
    pub page_index: usize,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub fill_color: Option<String>,
    pub overlay_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RedactionReport {
    pub regions_applied: usize,
    pub text_ops_removed: usize,
}

#[derive(Debug, Clone, Copy)]
struct PdfRect {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

impl PdfRect {
    fn intersects(&self, other: &PdfRect) -> bool {
        self.x0 < other.x1 && self.x1 > other.x0 && self.y0 < other.y1 && self.y1 > other.y0
    }
}

type Mat = [f64; 6];
const IDENTITY: Mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// Multiply two 2D affine matrices in PDF row-vector order: `p' = p * a * b`.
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

fn transform_point(m: Mat, x: f64, y: f64) -> (f64, f64) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}

fn text_box_in_user_space(tm: Mat, ctm: Mat, x_start: f64, x_end: f64, font_size: f64) -> PdfRect {
    let m = mat_mul(tm, ctm);
    let y_lo = -0.25 * font_size;
    let y_hi = 0.90 * font_size;
    let corners = [
        transform_point(m, x_start, y_lo),
        transform_point(m, x_end, y_lo),
        transform_point(m, x_start, y_hi),
        transform_point(m, x_end, y_hi),
    ];
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for (cx, cy) in corners {
        x0 = x0.min(cx);
        y0 = y0.min(cy);
        x1 = x1.max(cx);
        y1 = y1.max(cy);
    }
    PdfRect { x0, y0, x1, y1 }
}

/// Permanently redact regions by removing intersecting text operators (`Tj`, `TJ`, `'`, `"`)
/// from each page's content stream, burning opaque rectangles with optional overlay labels,
/// and pruning orphaned objects so redacted bytes no longer exist in the output PDF.
pub fn apply_redactions(bytes: &[u8], regions: &[RedactionRegion]) -> Result<Vec<u8>, String> {
    let (out, _report) = apply_redactions_with_report(bytes, regions)?;
    Ok(out)
}

/// Permanently redact regions and return both the cleaned PDF bytes and a removal report.
pub fn apply_redactions_with_report(
    bytes: &[u8],
    regions: &[RedactionRegion],
) -> Result<(Vec<u8>, RedactionReport), String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    let mut report = RedactionReport::default();

    if regions.is_empty() {
        return Ok((save_doc(&mut doc)?, report));
    }

    let mut by_page: HashMap<usize, Vec<&RedactionRegion>> = HashMap::new();
    for r in regions {
        if r.page_index < page_ids.len() && r.width > 0.0 && r.height > 0.0 {
            by_page.entry(r.page_index).or_default().push(r);
        }
    }

    let overlay_font_name = "PTK_RedactFont";

    for (page_index, page_regions) in by_page {
        let pid = page_ids[page_index];
        let mb = get_page_visible_box(&doc, pid);
        let pw = mb[2] - mb[0];
        let ph = mb[3] - mb[1];

        let pdf_rects: Vec<PdfRect> = page_regions
            .iter()
            .map(|r| PdfRect {
                x0: mb[0] + r.x * pw,
                x1: mb[0] + (r.x + r.width) * pw,
                y1: mb[3] - r.y * ph,
                y0: mb[3] - (r.y + r.height) * ph,
            })
            .collect();

        // 1. Parse and purge intersecting text operators from the page content stream
        let raw_content = doc.get_page_content(pid).unwrap_or_default();
        let mut ops = if !raw_content.is_empty() {
            match Content::decode(&raw_content) {
                Ok(decoded) => {
                    let (filtered, removed) = filter_redacted_text_ops(&decoded.operations, &pdf_rects);
                    report.text_ops_removed += removed;
                    filtered
                }
                Err(_) => Vec::new(),
            }
        } else {
            Vec::new()
        };

        // 2. Burn opaque solid redaction rectangles + optional centered overlay text
        let needs_font = page_regions
            .iter()
            .any(|r| r.overlay_text.as_deref().map(|s| !s.is_empty()).unwrap_or(false));
        if needs_font {
            ensure_font_resource(&mut doc, pid, overlay_font_name, "Helvetica-Bold")?;
        }

        ops.push(Operation::new("q", vec![]));
        for (region, rect) in page_regions.iter().zip(pdf_rects.iter()) {
            let color_hex = region.fill_color.as_deref().unwrap_or("#000000");
            let (r, g, b) = parse_hex_color(color_hex);
            let rw = (rect.x1 - rect.x0).max(0.0);
            let rh = (rect.y1 - rect.y0).max(0.0);

            ops.push(Operation::new("rg", vec![f32_obj(r), f32_obj(g), f32_obj(b)]));
            ops.push(Operation::new(
                "re",
                vec![f32_obj(rect.x0), f32_obj(rect.y0), f32_obj(rw), f32_obj(rh)],
            ));
            ops.push(Operation::new("f", vec![]));

            if let Some(label) = region.overlay_text.as_deref().filter(|s| !s.is_empty()) {
                let luma = 0.299 * r + 0.587 * g + 0.114 * b;
                let (tr, tg, tb) = if luma < 0.5 {
                    (1.0, 1.0, 1.0)
                } else {
                    (0.0, 0.0, 0.0)
                };
                let font_size = (rh * 0.55).clamp(5.0, 14.0);
                let tw = estimate_text_width(label, font_size);
                let tx = rect.x0 + (rw - tw) * 0.5;
                let ty = rect.y0 + (rh - font_size * 0.72) * 0.5;
                ops.push(Operation::new("rg", vec![f32_obj(tr), f32_obj(tg), f32_obj(tb)]));
                ops.push(Operation::new("BT", vec![]));
                ops.push(Operation::new(
                    "Tf",
                    vec![
                        Object::Name(overlay_font_name.as_bytes().to_vec()),
                        f32_obj(font_size),
                    ],
                ));
                ops.push(Operation::new(
                    "Tm",
                    vec![1.into(), 0.into(), 0.into(), 1.into(), f32_obj(tx), f32_obj(ty)],
                ));
                ops.push(Operation::new("Tj", vec![Object::string_literal(label)]));
                ops.push(Operation::new("ET", vec![]));
            }

            report.regions_applied += 1;
        }
        ops.push(Operation::new("Q", vec![]));

        let encoded = Content { operations: ops }
            .encode()
            .map_err(|e| format!("failed to encode redacted page stream: {e}"))?;
        // Replace /Contents completely so previous unredacted stream objects become orphaned
        let new_stream = Stream::new(dictionary! {}, encoded);
        let stream_id = doc.add_object(new_stream);
        if let Ok(page_dict) = doc.get_dictionary_mut(pid) {
            page_dict.set("Contents", Object::Reference(stream_id));
        }
    }

    // Permanently purge orphaned unredacted content stream objects
    let _ = doc.prune_objects();

    Ok((save_doc(&mut doc)?, report))
}

fn filter_redacted_text_ops(ops: &[Operation], rects: &[PdfRect]) -> (Vec<Operation>, usize) {
    let mut out = Vec::with_capacity(ops.len());
    let mut removed = 0usize;

    let mut ctm = IDENTITY;
    let mut ctm_stack: Vec<Mat> = Vec::new();
    let mut tm = IDENTITY;
    let mut tlm = IDENTITY;
    let mut font_size = 12.0f64;
    let mut leading = 14.0f64;
    let mut h_scale = 1.0f64;

    let hits_any = |bbox: &PdfRect| rects.iter().any(|r| bbox.intersects(r));

    for op in ops {
        match op.operator.as_str() {
            "q" => {
                ctm_stack.push(ctm);
                out.push(op.clone());
            }
            "Q" => {
                if let Some(prev) = ctm_stack.pop() {
                    ctm = prev;
                }
                out.push(op.clone());
            }
            "cm" if op.operands.len() == 6 => {
                if let Some(m) = operands_to_mat(&op.operands) {
                    ctm = mat_mul(m, ctm);
                }
                out.push(op.clone());
            }
            "BT" => {
                tm = IDENTITY;
                tlm = IDENTITY;
                out.push(op.clone());
            }
            "ET" => {
                out.push(op.clone());
            }
            "Tf" if op.operands.len() >= 2 => {
                if let Some(fs) = obj_to_f64(&op.operands[1]) {
                    font_size = fs.abs().max(1.0);
                }
                out.push(op.clone());
            }
            "TL" if !op.operands.is_empty() => {
                if let Some(tl) = obj_to_f64(&op.operands[0]) {
                    leading = tl;
                }
                out.push(op.clone());
            }
            "Tz" if !op.operands.is_empty() => {
                if let Some(tz) = obj_to_f64(&op.operands[0]) {
                    h_scale = (tz / 100.0).max(0.01);
                }
                out.push(op.clone());
            }
            "Tm" if op.operands.len() == 6 => {
                if let Some(m) = operands_to_mat(&op.operands) {
                    tm = m;
                    tlm = m;
                }
                out.push(op.clone());
            }
            "Td" if op.operands.len() == 2 => {
                if let (Some(tx), Some(ty)) =
                    (obj_to_f64(&op.operands[0]), obj_to_f64(&op.operands[1]))
                {
                    tlm = mat_mul([1.0, 0.0, 0.0, 1.0, tx, ty], tlm);
                    tm = tlm;
                }
                out.push(op.clone());
            }
            "TD" if op.operands.len() == 2 => {
                if let (Some(tx), Some(ty)) =
                    (obj_to_f64(&op.operands[0]), obj_to_f64(&op.operands[1]))
                {
                    leading = -ty;
                    tlm = mat_mul([1.0, 0.0, 0.0, 1.0, tx, ty], tlm);
                    tm = tlm;
                }
                out.push(op.clone());
            }
            "T*" => {
                tlm = mat_mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                tm = tlm;
                out.push(op.clone());
            }
            "Tj" => {
                let raw_len = op
                    .operands
                    .first()
                    .and_then(|o| o.as_str().ok())
                    .map(|b| b.len())
                    .unwrap_or(0);
                let width = raw_len as f64 * font_size * 0.55 * h_scale;
                let bbox = text_box_in_user_space(tm, ctm, 0.0, width.max(font_size * 0.5), font_size);
                if hits_any(&bbox) {
                    removed += 1;
                    // Advance tm horizontally without emitting the redacted string
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, width, 0.0], tm);
                    out.push(Operation::new("Tm", mat_to_operands(tm)));
                } else {
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, width, 0.0], tm);
                    out.push(op.clone());
                }
            }
            "'" => {
                tlm = mat_mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                tm = tlm;
                let raw_len = op
                    .operands
                    .first()
                    .and_then(|o| o.as_str().ok())
                    .map(|b| b.len())
                    .unwrap_or(0);
                let width = raw_len as f64 * font_size * 0.55 * h_scale;
                let bbox = text_box_in_user_space(tm, ctm, 0.0, width.max(font_size * 0.5), font_size);
                if hits_any(&bbox) {
                    removed += 1;
                    // Keep the line advance while dropping the redacted string
                    out.push(Operation::new("T*", vec![]));
                } else {
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, width, 0.0], tm);
                    out.push(op.clone());
                }
            }
            "\"" => {
                tlm = mat_mul([1.0, 0.0, 0.0, 1.0, 0.0, -leading], tlm);
                tm = tlm;
                let raw_len = op
                    .operands
                    .get(2)
                    .and_then(|o| o.as_str().ok())
                    .map(|b| b.len())
                    .unwrap_or(0);
                let width = raw_len as f64 * font_size * 0.55 * h_scale;
                let bbox = text_box_in_user_space(tm, ctm, 0.0, width.max(font_size * 0.5), font_size);
                if hits_any(&bbox) {
                    removed += 1;
                    out.push(Operation::new("T*", vec![]));
                } else {
                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, width, 0.0], tm);
                    out.push(op.clone());
                }
            }
            "TJ" => {
                if let Some(Object::Array(items)) = op.operands.first() {
                    let mut kept_items = Vec::with_capacity(items.len());
                    let mut kept_any_string = false;
                    let mut cursor_x = 0.0f64;

                    for item in items {
                        match item {
                            Object::String(bytes, _) => {
                                let w = bytes.len() as f64 * font_size * 0.55 * h_scale;
                                let bbox = text_box_in_user_space(
                                    tm,
                                    ctm,
                                    cursor_x,
                                    cursor_x + w.max(font_size * 0.4),
                                    font_size,
                                );
                                if hits_any(&bbox) {
                                    removed += 1;
                                    // Replace purged chunk with equivalent horizontal shift in TJ units
                                    let shift = -(w / (font_size * h_scale)) * 1000.0;
                                    kept_items.push(Object::Real(shift as f32));
                                } else {
                                    kept_any_string = true;
                                    kept_items.push(item.clone());
                                }
                                cursor_x += w;
                            }
                            other => {
                                if let Some(kern) = obj_to_f64(other) {
                                    cursor_x -= (kern / 1000.0) * font_size * h_scale;
                                }
                                kept_items.push(other.clone());
                            }
                        }
                    }

                    tm = mat_mul([1.0, 0.0, 0.0, 1.0, cursor_x, 0.0], tm);
                    if kept_any_string {
                        out.push(Operation::new("TJ", vec![Object::Array(kept_items)]));
                    } else {
                        out.push(Operation::new("Tm", mat_to_operands(tm)));
                    }
                } else {
                    out.push(op.clone());
                }
            }
            _ => {
                out.push(op.clone());
            }
        }
    }

    (out, removed)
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

fn mat_to_operands(m: Mat) -> Vec<Object> {
    m.iter().map(|&v| f32_obj(v)).collect()
}
