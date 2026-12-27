use std::collections::{BTreeMap, HashMap, HashSet};

use lopdf::{dictionary, Dictionary, Document, Object, ObjectId};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use super::{
    deref, get_inherited_page_attr, get_ordered_page_ids, get_page_media_box, get_page_rotation,
    normalize_rotation, save_doc,
};

/// A 0-based inclusive range of pages (`start..=end`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PageRange {
    pub start: usize,
    pub end: usize,
}

/// Supported split strategies for `split_pdf_by_mode`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase")]
pub enum SplitMode {
    Ranges { ranges: Vec<PageRange> },
    EveryN { n: usize },
    OddEven,
    SinglePages,
}

/// Merge multiple PDF byte buffers into a single PDF, remapping all object IDs cleanly.
/// Input parsing and inherited-attribute materialization execute in parallel via `rayon`.
pub fn merge_pdfs(inputs: &[Vec<u8>]) -> Result<Vec<u8>, String> {
    if inputs.is_empty() {
        return Err("merge_pdfs requires at least one input PDF".to_string());
    }
    if inputs.len() == 1 {
        // Validate it's a readable PDF and return normalized copy
        let mut doc = Document::load_mem(&inputs[0])
            .map_err(|e| format!("failed to parse input PDF 0: {e}"))?;
        return save_doc(&mut doc);
    }

    // Parallel load + normalize page attributes for each source PDF
    let loaded: Vec<(Document, Vec<ObjectId>, String)> = inputs
        .par_iter()
        .enumerate()
        .map(|(idx, bytes)| {
            let mut doc = Document::load_mem(bytes)
                .map_err(|e| format!("failed to parse input PDF {idx}: {e}"))?;
            let page_ids = get_ordered_page_ids(&doc);
            if page_ids.is_empty() {
                return Err(format!("input PDF {idx} contains no pages"));
            }
            for &pid in &page_ids {
                materialize_inherited_page_attrs(&mut doc, pid);
            }
            let version = doc.version.clone();
            Ok((doc, page_ids, version))
        })
        .collect::<Result<Vec<_>, String>>()?;

    let mut max_version = "1.5".to_string();
    for (_, _, v) in &loaded {
        if v.as_str() > max_version.as_str() {
            max_version = v.clone();
        }
    }

    let mut merged = Document::with_version(max_version);
    let pages_root_id = merged.new_object_id();
    let mut all_page_ids = Vec::new();
    let mut first_info_id: Option<ObjectId> = None;

    for (mut src_doc, src_page_ids, _) in loaded {
        // Preserve the first document's /Info dictionary if present
        let src_old_info = src_doc
            .trailer
            .get(b"Info")
            .ok()
            .and_then(|o| o.as_reference().ok());

        // Capture old catalog / pages nodes we should not leave orphaned
        let old_catalog = src_doc
            .trailer
            .get(b"Root")
            .ok()
            .and_then(|o| o.as_reference().ok());
        let old_pages_ids: HashSet<ObjectId> = collect_pages_tree_ids(&src_doc);

        // Renumber every object in src_doc so no ID collides with merged.objects
        let start_id = merged.max_id.max(1) + 1;
        let old_to_new = compute_renumber_map(&src_doc, start_id);
        src_doc.renumber_objects_with(start_id);
        // lopdf::renumber_objects_with is sequential over BTreeMap keys in sorted order starting at start_id.
        // We compute exact page ID mapping using our identical sorted BTreeMap order.

        let mapped_pages: Vec<ObjectId> = src_page_ids
            .iter()
            .filter_map(|old_id| old_to_new.get(old_id).copied())
            .collect();

        if first_info_id.is_none() {
            if let Some(old_info) = src_old_info {
                first_info_id = old_to_new.get(&old_info).copied();
            }
        }

        let skip_ids: HashSet<ObjectId> = old_pages_ids
            .iter()
            .chain(old_catalog.iter())
            .filter_map(|old_id| old_to_new.get(old_id).copied())
            .collect();

        for (obj_id, obj) in src_doc.objects {
            if skip_ids.contains(&obj_id) {
                continue;
            }
            merged.objects.insert(obj_id, obj);
        }

        if src_doc.max_id > merged.max_id {
            merged.max_id = src_doc.max_id;
        }

        for pid in mapped_pages {
            if let Ok(dict) = merged.get_dictionary_mut(pid) {
                dict.set("Parent", Object::Reference(pages_root_id));
            }
            all_page_ids.push(pid);
        }
    }

    let kids: Vec<Object> = all_page_ids.iter().map(|&id| Object::Reference(id)).collect();
    merged.set_object(
        pages_root_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => all_page_ids.len() as i64,
        }),
    );

    let catalog_id = merged.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_root_id,
    });
    merged.trailer.set("Root", catalog_id);
    if let Some(info_id) = first_info_id {
        merged.trailer.set("Info", Object::Reference(info_id));
    }

    save_doc(&mut merged)
}

/// Interleave pages from multiple PDFs in round-robin order (e.g. A1, B1, A2, B2, ...).
/// When `reverse_even_inputs` is true, odd-indexed inputs (2nd, 4th, ...) are traversed in reverse
/// order to support duplex scanner workflows.
pub fn interleave_pdfs(inputs: &[Vec<u8>], reverse_even_inputs: bool) -> Result<Vec<u8>, String> {
    if inputs.is_empty() {
        return Err("interleave_pdfs requires at least one input PDF".to_string());
    }
    if inputs.len() == 1 {
        return merge_pdfs(inputs);
    }

    let mut loaded: Vec<(Document, Vec<usize>)> = Vec::with_capacity(inputs.len());
    let mut max_pages = 0usize;
    for (idx, bytes) in inputs.iter().enumerate() {
        let doc = Document::load_mem(bytes)
            .map_err(|e| format!("failed to parse input PDF {idx}: {e}"))?;
        let count = get_ordered_page_ids(&doc).len();
        if count == 0 {
            return Err(format!("input PDF {idx} contains no pages"));
        }
        let mut order: Vec<usize> = (0..count).collect();
        if reverse_even_inputs && idx % 2 == 1 {
            order.reverse();
        }
        max_pages = max_pages.max(order.len());
        loaded.push((doc, order));
    }

    let mut parts: Vec<Vec<u8>> = Vec::new();
    for round in 0..max_pages {
        for (doc, order) in &loaded {
            if let Some(&page_idx) = order.get(round) {
                parts.push(rebuild_doc_with_page_order(doc, &[page_idx])?);
            }
        }
    }

    merge_pdfs(&parts)
}

/// Split a PDF into multiple PDFs according to 0-based inclusive `PageRange` entries.
/// Chunks are generated in parallel using `rayon`.
pub fn split_pdf(bytes: &[u8], ranges: &[PageRange]) -> Result<Vec<Vec<u8>>, String> {
    if ranges.is_empty() {
        return Err("split_pdf requires at least one page range".to_string());
    }
    let base_doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let total_pages = get_ordered_page_ids(&base_doc).len();
    if total_pages == 0 {
        return Err("cannot split a PDF with zero pages".to_string());
    }

    let orders: Vec<Vec<usize>> = ranges
        .iter()
        .filter_map(|r| {
            if r.start >= total_pages {
                return None;
            }
            let end = r.end.min(total_pages - 1);
            if r.start > end {
                return None;
            }
            Some((r.start..=end).collect())
        })
        .collect();

    if orders.is_empty() {
        return Err("no valid page indices in the provided split ranges".to_string());
    }

    orders
        .par_iter()
        .map(|order| rebuild_doc_with_page_order(&base_doc, order))
        .collect()
}

/// Split a PDF using explicit ranges, every N pages, odd/even pages, or single pages.
pub fn split_pdf_by_mode(bytes: &[u8], mode: &SplitMode) -> Result<Vec<Vec<u8>>, String> {
    let base_doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let total_pages = get_ordered_page_ids(&base_doc).len();
    if total_pages == 0 {
        return Err("cannot split a PDF with zero pages".to_string());
    }

    let orders: Vec<Vec<usize>> = match mode {
        SplitMode::Ranges { ranges } => {
            return split_pdf(bytes, ranges);
        }
        SplitMode::EveryN { n } => {
            if *n == 0 {
                return Err("EveryN split size must be >= 1".to_string());
            }
            (0..total_pages)
                .collect::<Vec<_>>()
                .chunks(*n)
                .map(|c| c.to_vec())
                .collect()
        }
        SplitMode::OddEven => {
            let mut out = Vec::new();
            // Odd human pages (1, 3, 5, ...) => 0-based even indices (0, 2, 4, ...)
            let odds: Vec<usize> = (0..total_pages).filter(|i| i % 2 == 0).collect();
            let evens: Vec<usize> = (0..total_pages).filter(|i| i % 2 == 1).collect();
            if !odds.is_empty() {
                out.push(odds);
            }
            if !evens.is_empty() {
                out.push(evens);
            }
            out
        }
        SplitMode::SinglePages => (0..total_pages).map(|i| vec![i]).collect(),
    };

    orders
        .par_iter()
        .map(|order| rebuild_doc_with_page_order(&base_doc, order))
        .collect()
}

/// Reorder, delete (by omitting), or duplicate (by repeating) pages using 0-based indices.
pub fn reorder_pages(bytes: &[u8], order: &[usize]) -> Result<Vec<u8>, String> {
    if order.is_empty() {
        return Err("reorder_pages requires at least one page index".to_string());
    }
    let doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    rebuild_doc_with_page_order(&doc, order)
}

/// Rotate the specified 0-based pages by `degrees` (added to current effective rotation, normalized to 0/90/180/270).
pub fn rotate_pages(bytes: &[u8], pages: &[usize], degrees: i32) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    if page_ids.is_empty() {
        return Err("PDF contains no pages".to_string());
    }

    let targets: Vec<ObjectId> = pages
        .iter()
        .filter_map(|&idx| page_ids.get(idx).copied())
        .collect();

    // Compute updated rotations in parallel via rayon
    let updates: Vec<(ObjectId, i32)> = targets
        .par_iter()
        .map(|&pid| {
            let current = get_page_rotation(&doc, pid);
            let next = normalize_rotation(current + degrees);
            (pid, next)
        })
        .collect();

    for (pid, next_rot) in updates {
        if let Ok(dict) = doc.get_dictionary_mut(pid) {
            dict.set("Rotate", Object::Integer(next_rot as i64));
        }
    }

    save_doc(&mut doc)
}

/// Delete the specified 0-based page indices from the PDF.
pub fn delete_pages(bytes: &[u8], pages: &[usize]) -> Result<Vec<u8>, String> {
    let doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let total = get_ordered_page_ids(&doc).len();
    let remove_set: HashSet<usize> = pages.iter().copied().collect();
    let keep_order: Vec<usize> = (0..total).filter(|i| !remove_set.contains(i)).collect();
    if keep_order.is_empty() {
        return Err("cannot delete all pages from a PDF".to_string());
    }
    rebuild_doc_with_page_order(&doc, &keep_order)
}

/// Duplicate each specified 0-based page immediately after its original position.
pub fn duplicate_pages(bytes: &[u8], pages: &[usize]) -> Result<Vec<u8>, String> {
    let doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let total = get_ordered_page_ids(&doc).len();
    let dup_set: HashSet<usize> = pages.iter().copied().collect();
    let mut order = Vec::with_capacity(total + dup_set.len());
    for i in 0..total {
        order.push(i);
        if dup_set.contains(&i) {
            order.push(i);
        }
    }
    rebuild_doc_with_page_order(&doc, &order)
}

/// Extract a subset of 0-based page indices into a new PDF (preserving order given).
pub fn extract_pages(bytes: &[u8], pages: &[usize]) -> Result<Vec<u8>, String> {
    if pages.is_empty() {
        return Err("extract_pages requires at least one page index".to_string());
    }
    reorder_pages(bytes, pages)
}

/// Insert a blank page of size `(width, height)` points at 0-based position `at_index` (clamped to `0..=page_count`).
pub fn insert_blank_page(
    bytes: &[u8],
    at_index: usize,
    width: f64,
    height: f64,
) -> Result<Vec<u8>, String> {
    if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 {
        return Err("blank page width and height must be positive finite numbers".to_string());
    }

    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let mut page_ids = get_ordered_page_ids(&doc);
    let pages_root_id = ensure_flat_pages_root(&mut doc, &page_ids)?;

    let blank_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_root_id,
        "MediaBox" => vec![
            0.0f32.into(),
            0.0f32.into(),
            (width as f32).into(),
            (height as f32).into(),
        ],
        "Resources" => Dictionary::new(),
    });

    let insert_pos = at_index.min(page_ids.len());
    page_ids.insert(insert_pos, blank_id);

    for &pid in &page_ids {
        if let Ok(d) = doc.get_dictionary_mut(pid) {
            d.set("Parent", Object::Reference(pages_root_id));
        }
    }
    let kids: Vec<Object> = page_ids.iter().map(|&id| Object::Reference(id)).collect();
    doc.set_object(
        pages_root_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => page_ids.len() as i64,
        }),
    );

    save_doc(&mut doc)
}

/// Insert pages from an external PDF (`source_bytes`) into `target_bytes` at 0-based position `at_index`.
/// If `source_pages` is `None`, all pages from `source_bytes` are inserted in order.
pub fn insert_from_pdf(
    target_bytes: &[u8],
    source_bytes: &[u8],
    source_pages: Option<&[usize]>,
    at_index: usize,
) -> Result<Vec<u8>, String> {
    let target_doc =
        Document::load_mem(target_bytes).map_err(|e| format!("failed to parse target PDF: {e}"))?;
    let target_count = get_ordered_page_ids(&target_doc).len();
    let insert_pos = at_index.min(target_count);

    let prepared_source = match source_pages {
        Some(indices) => extract_pages(source_bytes, indices)?,
        None => source_bytes.to_vec(),
    };
    let source_doc = Document::load_mem(&prepared_source)
        .map_err(|e| format!("failed to parse source PDF: {e}"))?;
    let source_count = get_ordered_page_ids(&source_doc).len();

    let mut parts = Vec::new();
    if insert_pos > 0 {
        let prefix = extract_pages(target_bytes, &(0..insert_pos).collect::<Vec<_>>())?;
        parts.push(prefix);
    }
    if source_count > 0 {
        parts.push(prepared_source);
    }
    if insert_pos < target_count {
        let suffix =
            extract_pages(target_bytes, &(insert_pos..target_count).collect::<Vec<_>>())?;
        parts.push(suffix);
    }

    merge_pdfs(&parts)
}

/// Apply inset crop margins `[left, bottom, right, top]` in PDF points to the specified 0-based pages.
pub fn crop_pages(bytes: &[u8], pages: &[usize], box_rect: [f64; 4]) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    let [left, bottom, right, top] = box_rect;

    if left < 0.0 || bottom < 0.0 || right < 0.0 || top < 0.0 {
        return Err("crop margins must be non-negative".to_string());
    }

    for &idx in pages {
        let Some(&pid) = page_ids.get(idx) else {
            continue;
        };
        let mb = get_page_media_box(&doc, pid);
        let new_llx = mb[0] + left;
        let new_lly = mb[1] + bottom;
        let new_urx = (mb[2] - right).max(new_llx + 10.0);
        let new_ury = (mb[3] - top).max(new_lly + 10.0);

        if let Ok(dict) = doc.get_dictionary_mut(pid) {
            dict.set(
                "CropBox",
                Object::Array(vec![
                    Object::Real(new_llx as f32),
                    Object::Real(new_lly as f32),
                    Object::Real(new_urx as f32),
                    Object::Real(new_ury as f32),
                ]),
            );
        }
    }

    save_doc(&mut doc)
}

/// Explicitly set absolute `MediaBox` and/or `CropBox` rectangles `[llx, lly, urx, ury]` on specified 0-based pages.
pub fn set_page_boxes(
    bytes: &[u8],
    pages: &[usize],
    media_box: Option<[f64; 4]>,
    crop_box: Option<[f64; 4]>,
) -> Result<Vec<u8>, String> {
    if let Some(mb) = media_box {
        if mb[2] <= mb[0] || mb[3] <= mb[1] {
            return Err("MediaBox width and height must be positive".to_string());
        }
    }
    if let Some(cb) = crop_box {
        if cb[2] <= cb[0] || cb[3] <= cb[1] {
            return Err("CropBox width and height must be positive".to_string());
        }
    }

    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);

    for &idx in pages {
        let Some(&pid) = page_ids.get(idx) else {
            continue;
        };
        if let Ok(dict) = doc.get_dictionary_mut(pid) {
            if let Some(mb) = media_box {
                dict.set(
                    "MediaBox",
                    Object::Array(mb.iter().map(|&v| Object::Real(v as f32)).collect()),
                );
            }
            if let Some(cb) = crop_box {
                dict.set(
                    "CropBox",
                    Object::Array(cb.iter().map(|&v| Object::Real(v as f32)).collect()),
                );
            }
        }
    }

    save_doc(&mut doc)
}

/* ------------------------------------------------------------------ */
/* Internal Helpers                                                   */
/* ------------------------------------------------------------------ */

/// Copy inheritable page attributes (`MediaBox`, `CropBox`, `Rotate`, `Resources`) directly onto a page dictionary.
fn materialize_inherited_page_attrs(doc: &mut Document, page_id: ObjectId) {
    let keys: [&[u8]; 4] = [b"MediaBox", b"CropBox", b"Rotate", b"Resources"];
    let mut to_set: Vec<(&[u8], Object)> = Vec::new();

    for key in keys {
        let already_present = doc
            .get_dictionary(page_id)
            .map(|d| d.has(key))
            .unwrap_or(false);
        if !already_present {
            if let Some(inherited) = get_inherited_page_attr(doc, page_id, key) {
                to_set.push((key, inherited.clone()));
            }
        }
    }

    if let Ok(dict) = doc.get_dictionary_mut(page_id) {
        for (k, v) in to_set {
            dict.set(k, v);
        }
    }
}

fn collect_pages_tree_ids(doc: &Document) -> HashSet<ObjectId> {
    let mut ids = HashSet::new();
    for (&obj_id, obj) in &doc.objects {
        if let Object::Dictionary(d) = obj {
            let is_pages = d
                .get(b"Type")
                .ok()
                .and_then(|o| o.as_name().ok())
                .map(|n| n == b"Pages")
                .unwrap_or(false);
            if is_pages {
                ids.insert(obj_id);
            }
        }
    }
    ids
}

fn compute_renumber_map(doc: &Document, start_id: u32) -> HashMap<ObjectId, ObjectId> {
    let mut map = HashMap::with_capacity(doc.objects.len());
    let mut next = start_id;
    // Mirror lopdf::Document::renumber_objects_with order (BTreeMap keys sorted ascending)
    let sorted: BTreeMap<ObjectId, &Object> = doc.objects.iter().map(|(&k, v)| (k, v)).collect();
    for old_id in sorted.into_keys() {
        map.insert(old_id, (next, 0));
        next += 1;
    }
    map
}

fn rebuild_doc_with_page_order(src_doc: &Document, order: &[usize]) -> Result<Vec<u8>, String> {
    let mut doc = src_doc.clone();
    let original_page_ids = get_ordered_page_ids(&doc);
    if original_page_ids.is_empty() {
        return Err("PDF contains no pages".to_string());
    }

    // Materialize inherited attrs on every page before rebuilding /Pages flat
    for &pid in &original_page_ids {
        materialize_inherited_page_attrs(&mut doc, pid);
    }

    let mut valid_indices = Vec::with_capacity(order.len());
    for &idx in order {
        if idx < original_page_ids.len() {
            valid_indices.push(idx);
        } else {
            return Err(format!(
                "page index {idx} out of bounds (page count: {})",
                original_page_ids.len()
            ));
        }
    }
    if valid_indices.is_empty() {
        return Err("resulting PDF would contain zero pages".to_string());
    }

    let pages_root_id = ensure_flat_pages_root(&mut doc, &original_page_ids)?;

    // Track already-used page ObjectIds so duplicated pages receive distinct page dictionaries
    let mut used = HashSet::new();
    let mut new_page_ids = Vec::with_capacity(valid_indices.len());

    for idx in valid_indices {
        let orig_id = original_page_ids[idx];
        let pid = if used.insert(orig_id) {
            orig_id
        } else {
            // Clone page dictionary into a new object ID while sharing immutable stream/resource refs
            let cloned_dict = doc
                .get_dictionary(orig_id)
                .cloned()
                .map_err(|e| format!("failed to clone page dict: {e}"))?;
            doc.add_object(Object::Dictionary(cloned_dict))
        };
        if let Ok(d) = doc.get_dictionary_mut(pid) {
            d.set("Parent", Object::Reference(pages_root_id));
        }
        new_page_ids.push(pid);
    }

    let kids: Vec<Object> = new_page_ids.iter().map(|&id| Object::Reference(id)).collect();
    doc.set_object(
        pages_root_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => new_page_ids.len() as i64,
        }),
    );

    // Drop old intermediate /Pages nodes and unreferenced page objects
    let keep_pages: HashSet<ObjectId> = new_page_ids.iter().copied().collect();
    let old_pages_nodes = collect_pages_tree_ids(&doc);
    for old_node in old_pages_nodes {
        if old_node != pages_root_id {
            doc.objects.remove(&old_node);
        }
    }
    for orig_id in original_page_ids {
        if !keep_pages.contains(&orig_id) {
            doc.objects.remove(&orig_id);
        }
    }

    // Prune unused orphaned objects to keep split/extracted PDFs compact
    let _ = doc.prune_objects();

    // Update catalog to point to our flat pages root (already set by ensure_flat_pages_root)
    if let Ok(cat_id) = doc.trailer.get(b"Root").and_then(|o| o.as_reference()) {
        if let Ok(cat) = doc.get_dictionary_mut(cat_id) {
            cat.set("Pages", Object::Reference(pages_root_id));
        }
    }

    // Normalize page resources in case any page dict still lacks /MediaBox
    for &pid in &new_page_ids {
        let needs_mb = doc
            .get_dictionary(pid)
            .map(|d| !d.has(b"MediaBox"))
            .unwrap_or(false);
        if needs_mb {
            let mb = deref(&doc, &Object::Reference(pid))
                .and_then(|_| Some([0.0f32, 0.0, 612.0, 792.0]))
                .unwrap();
            if let Ok(d) = doc.get_dictionary_mut(pid) {
                d.set("MediaBox", mb.iter().map(|&v| Object::Real(v)).collect::<Vec<_>>());
            }
        }
    }

    save_doc(&mut doc)
}

fn ensure_flat_pages_root(doc: &mut Document, _page_ids: &[ObjectId]) -> Result<ObjectId, String> {
    let catalog_id = doc
        .trailer
        .get(b"Root")
        .and_then(|o| o.as_reference())
        .map_err(|e| format!("missing catalog root: {e}"))?;

    if let Ok(existing_pages_id) = doc
        .get_dictionary(catalog_id)
        .and_then(|c| c.get(b"Pages"))
        .and_then(|o| o.as_reference())
    {
        return Ok(existing_pages_id);
    }

    let pages_root_id = doc.add_object(dictionary! {
        "Type" => "Pages",
        "Kids" => Vec::<Object>::new(),
        "Count" => 0,
    });
    if let Ok(cat) = doc.get_dictionary_mut(catalog_id) {
        cat.set("Pages", Object::Reference(pages_root_id));
    }
    Ok(pages_root_id)
}
