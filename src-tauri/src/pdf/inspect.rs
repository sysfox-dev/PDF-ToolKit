use std::collections::{BTreeSet, HashMap, HashSet};

use lopdf::{dictionary, Dictionary, Document, Object, ObjectId};
use serde::{Deserialize, Serialize};

use super::{
    decode_pdf_string, deref, encode_pdf_string, get_inherited_page_attr, get_ordered_page_ids,
    get_page_crop_box, get_page_media_box, get_page_rotation, obj_to_f64, obj_to_i64, save_doc,
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageInfo {
    pub page_index: usize,
    pub media_box: [f64; 4],
    pub crop_box: Option<[f64; 4]>,
    pub width: f64,
    pub height: f64,
    pub rotation: i32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PdfMetadata {
    pub title: Option<String>,
    pub author: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
    pub creator: Option<String>,
    pub producer: Option<String>,
    pub creation_date: Option<String>,
    pub modification_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutlineNode {
    pub title: String,
    pub page_index: usize,
    #[serde(default)]
    pub dest_y: Option<f64>,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    #[serde(default)]
    pub children: Vec<OutlineNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectResult {
    pub page_count: usize,
    pub pdf_version: String,
    pub file_size_bytes: u64,
    pub encrypted: bool,
    pub title: Option<String>,
    pub author: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
    pub creator: Option<String>,
    pub producer: Option<String>,
    pub creation_date: Option<String>,
    pub modification_date: Option<String>,
    pub object_count: usize,
    pub fonts: Vec<String>,
    pub pages: Vec<PageInfo>,
    pub outlines: Vec<OutlineNode>,
}

/// Inspect a PDF's structure, page geometry, version, encryption status, metadata, fonts, object count, and outline tree.
pub fn inspect_bytes(bytes: &[u8]) -> Result<InspectResult, String> {
    let file_size_bytes = bytes.len() as u64;
    let doc = match Document::load_mem(bytes) {
        Ok(d) => d,
        Err(err) => {
            let msg = err.to_string();
            // If lopdf refused to load because the document is encrypted, return an honest encrypted summary.
            let lower = msg.to_lowercase();
            if lower.contains("encrypt") || lower.contains("decrypt") || lower.contains("password")
            {
                let version = extract_header_version(bytes).unwrap_or_else(|| "1.7".to_string());
                return Ok(InspectResult {
                    page_count: 0,
                    pdf_version: version,
                    file_size_bytes,
                    encrypted: true,
                    title: None,
                    author: None,
                    subject: None,
                    keywords: None,
                    creator: None,
                    producer: None,
                    creation_date: None,
                    modification_date: None,
                    object_count: 0,
                    fonts: Vec::new(),
                    pages: Vec::new(),
                    outlines: Vec::new(),
                });
            }
            return Err(format!("failed to parse PDF: {err}"));
        }
    };

    let encrypted = doc.is_encrypted() || doc.trailer.has(b"Encrypt");
    let metadata = extract_metadata_from_doc(&doc);
    let page_ids = get_ordered_page_ids(&doc);
    let pages: Vec<PageInfo> = page_ids
        .iter()
        .enumerate()
        .map(|(page_index, &page_id)| {
            let media_box = get_page_media_box(&doc, page_id);
            let crop_box = get_page_crop_box(&doc, page_id);
            let rotation = get_page_rotation(&doc, page_id);
            let width = (media_box[2] - media_box[0]).abs();
            let height = (media_box[3] - media_box[1]).abs();
            PageInfo {
                page_index,
                media_box,
                crop_box,
                width,
                height,
                rotation,
            }
        })
        .collect();

    let fonts = collect_fonts(&doc, &page_ids);
    let outlines = extract_outlines_from_doc(&doc, &page_ids);

    Ok(InspectResult {
        page_count: pages.len(),
        pdf_version: doc.version.clone(),
        file_size_bytes,
        encrypted,
        title: metadata.title,
        author: metadata.author,
        subject: metadata.subject,
        keywords: metadata.keywords,
        creator: metadata.creator,
        producer: metadata.producer,
        creation_date: metadata.creation_date,
        modification_date: metadata.modification_date,
        object_count: doc.objects.len(),
        fonts,
        pages,
        outlines,
    })
}

/// Read the PDF `/Info` dictionary metadata fields.
pub fn read_metadata(bytes: &[u8]) -> Result<PdfMetadata, String> {
    let doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    Ok(extract_metadata_from_doc(&doc))
}

/// Replace standard `/Info` dictionary metadata fields in the PDF.
/// Fields set to `None` or an empty string are removed from `/Info`.
pub fn write_metadata(bytes: &[u8], metadata: &PdfMetadata) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;

    let mut info_dict = match doc.trailer.get(b"Info").ok() {
        Some(Object::Reference(id)) => doc.get_dictionary(*id).cloned().unwrap_or_default(),
        Some(Object::Dictionary(d)) => d.clone(),
        _ => Dictionary::new(),
    };

    set_or_remove_info_field(&mut info_dict, b"Title", metadata.title.as_deref());
    set_or_remove_info_field(&mut info_dict, b"Author", metadata.author.as_deref());
    set_or_remove_info_field(&mut info_dict, b"Subject", metadata.subject.as_deref());
    set_or_remove_info_field(&mut info_dict, b"Keywords", metadata.keywords.as_deref());
    set_or_remove_info_field(&mut info_dict, b"Creator", metadata.creator.as_deref());
    set_or_remove_info_field(&mut info_dict, b"Producer", metadata.producer.as_deref());
    set_or_remove_info_field(
        &mut info_dict,
        b"CreationDate",
        metadata.creation_date.as_deref(),
    );
    set_or_remove_info_field(
        &mut info_dict,
        b"ModDate",
        metadata.modification_date.as_deref(),
    );

    if let Ok(Object::Reference(existing_id)) = doc.trailer.get(b"Info") {
        let id = *existing_id;
        doc.set_object(id, Object::Dictionary(info_dict));
    } else {
        let info_id = doc.add_object(Object::Dictionary(info_dict));
        doc.trailer.set("Info", Object::Reference(info_id));
    }

    save_doc(&mut doc)
}

/// Read the PDF `/Outlines` bookmark tree recursively with page destination resolution.
pub fn read_outlines(bytes: &[u8]) -> Result<Vec<OutlineNode>, String> {
    let doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    Ok(extract_outlines_from_doc(&doc, &page_ids))
}

/// Replace the PDF `/Outlines` bookmark tree with the provided recursive outline nodes.
/// Passing an empty slice removes `/Outlines` from the document catalog.
pub fn write_outlines(bytes: &[u8], outlines: &[OutlineNode]) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let page_ids = get_ordered_page_ids(&doc);
    let catalog_id = doc
        .trailer
        .get(b"Root")
        .and_then(|o| o.as_reference())
        .map_err(|e| format!("missing catalog root: {e}"))?;

    // Detach previous outline object subtree if present.
    let old_outline_id = doc
        .get_dictionary(catalog_id)
        .ok()
        .and_then(|cat| cat.get(b"Outlines").ok())
        .and_then(|o| o.as_reference().ok());

    if outlines.is_empty() {
        if let Ok(cat) = doc.get_dictionary_mut(catalog_id) {
            cat.remove(b"Outlines");
        }
        if let Some(old_id) = old_outline_id {
            remove_outline_subtree(&mut doc, old_id);
        }
        return save_doc(&mut doc);
    }

    if page_ids.is_empty() {
        return Err("cannot write outlines to a PDF with zero pages".to_string());
    }

    let root_id = doc.new_object_id();
    let (first_id, last_id, total_count) =
        build_outline_level(&mut doc, root_id, outlines, &page_ids);

    let mut root_dict = dictionary! {
        "Type" => "Outlines",
        "Count" => total_count as i64,
    };
    if let (Some(first), Some(last)) = (first_id, last_id) {
        root_dict.set("First", Object::Reference(first));
        root_dict.set("Last", Object::Reference(last));
    }
    doc.set_object(root_id, Object::Dictionary(root_dict));

    if let Ok(cat) = doc.get_dictionary_mut(catalog_id) {
        cat.set("Outlines", Object::Reference(root_id));
    }
    if let Some(old_id) = old_outline_id {
        remove_outline_subtree(&mut doc, old_id);
    }

    save_doc(&mut doc)
}

fn extract_header_version(bytes: &[u8]) -> Option<String> {
    let prefix = std::str::from_utf8(bytes.get(..16)?).ok()?;
    let rest = prefix.strip_prefix("%PDF-")?;
    let end = rest
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(rest.len());
    let ver = &rest[..end];
    if ver.is_empty() {
        None
    } else {
        Some(ver.to_string())
    }
}

fn extract_metadata_from_doc(doc: &Document) -> PdfMetadata {
    let info_dict = match doc.trailer.get(b"Info").ok() {
        Some(obj) => match deref(doc, obj) {
            Some(Object::Dictionary(d)) => d,
            _ => return PdfMetadata::default(),
        },
        None => return PdfMetadata::default(),
    };

    PdfMetadata {
        title: get_info_string(doc, info_dict, b"Title"),
        author: get_info_string(doc, info_dict, b"Author"),
        subject: get_info_string(doc, info_dict, b"Subject"),
        keywords: get_info_string(doc, info_dict, b"Keywords"),
        creator: get_info_string(doc, info_dict, b"Creator"),
        producer: get_info_string(doc, info_dict, b"Producer"),
        creation_date: get_info_string(doc, info_dict, b"CreationDate"),
        modification_date: get_info_string(doc, info_dict, b"ModDate"),
    }
}

fn get_info_string(doc: &Document, dict: &Dictionary, key: &[u8]) -> Option<String> {
    let obj = deref(doc, dict.get(key).ok()?)?;
    match obj {
        Object::String(bytes, _) => Some(decode_pdf_string(bytes)),
        Object::Name(bytes) => Some(decode_pdf_string(bytes)),
        _ => None,
    }
}

fn set_or_remove_info_field(dict: &mut Dictionary, key: &[u8], value: Option<&str>) {
    match value {
        Some(s) if !s.is_empty() => dict.set(key, encode_pdf_string(s)),
        _ => {
            dict.remove(key);
        }
    }
}

fn collect_fonts(doc: &Document, page_ids: &[ObjectId]) -> Vec<String> {
    let mut fonts = BTreeSet::new();

    // Scan page resource font dictionaries (including inherited Resources).
    for &page_id in page_ids {
        if let Some(res_obj) = get_inherited_page_attr(doc, page_id, b"Resources") {
            if let Some(Object::Dictionary(res_dict)) = deref(doc, res_obj) {
                if let Ok(font_map_obj) = res_dict.get(b"Font") {
                    if let Some(Object::Dictionary(font_map)) = deref(doc, font_map_obj) {
                        for (_, f_obj) in font_map.iter() {
                            if let Some(name) = extract_font_name(doc, f_obj) {
                                fonts.insert(name);
                            }
                        }
                    }
                }
            }
        }
    }

    // Also scan all indirect Font dictionaries (catches fonts inside Form XObjects).
    for (_, obj) in &doc.objects {
        if let Object::Dictionary(dict) = obj {
            let is_font = dict
                .get(b"Type")
                .ok()
                .and_then(|o| o.as_name().ok())
                .map(|n| n == b"Font")
                .unwrap_or(false);
            if is_font {
                if let Ok(base_font) = dict.get(b"BaseFont") {
                    if let Some(Object::Name(name)) = deref(doc, base_font) {
                        let s = decode_pdf_string(name);
                        if !s.is_empty() {
                            fonts.insert(s);
                        }
                    }
                }
            }
        }
    }

    fonts.into_iter().collect()
}

fn extract_font_name(doc: &Document, obj: &Object) -> Option<String> {
    let dict = deref(doc, obj)?.as_dict().ok()?;
    let base_font = deref(doc, dict.get(b"BaseFont").ok()?)?;
    match base_font {
        Object::Name(bytes) => {
            let name = decode_pdf_string(bytes);
            if name.is_empty() {
                None
            } else {
                Some(name)
            }
        }
        _ => None,
    }
}

fn extract_outlines_from_doc(doc: &Document, page_ids: &[ObjectId]) -> Vec<OutlineNode> {
    let catalog = match doc.catalog() {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };
    let outlines_obj = match catalog.get(b"Outlines").ok() {
        Some(o) => o,
        None => return Vec::new(),
    };
    let outlines_dict = match deref(doc, outlines_obj) {
        Some(Object::Dictionary(d)) => d,
        _ => return Vec::new(),
    };
    let first_id = match outlines_dict
        .get(b"First")
        .ok()
        .and_then(|o| o.as_reference().ok())
    {
        Some(id) => id,
        None => return Vec::new(),
    };

    let page_map: HashMap<ObjectId, usize> = page_ids
        .iter()
        .enumerate()
        .map(|(idx, &id)| (id, idx))
        .collect();
    let named_dests = collect_named_dests(doc, catalog);
    let mut visited = HashSet::new();

    read_outline_siblings(doc, first_id, &page_map, &named_dests, &mut visited)
}

fn read_outline_siblings(
    doc: &Document,
    first_id: ObjectId,
    page_map: &HashMap<ObjectId, usize>,
    named_dests: &HashMap<Vec<u8>, Object>,
    visited: &mut HashSet<ObjectId>,
) -> Vec<OutlineNode> {
    let mut nodes = Vec::new();
    let mut current = Some(first_id);

    while let Some(id) = current {
        if !visited.insert(id) {
            break;
        }
        let dict = match doc.get_dictionary(id) {
            Ok(d) => d,
            Err(_) => break,
        };

        let title = get_info_string(doc, dict, b"Title").unwrap_or_default();
        let (page_index, dest_y) = resolve_outline_destination(doc, dict, page_map, named_dests);
        let flags = dict
            .get(b"F")
            .ok()
            .and_then(|o| deref(doc, o))
            .and_then(obj_to_i64)
            .unwrap_or(0);
        let italic = (flags & 1) != 0;
        let bold = (flags & 2) != 0;

        let children = match dict
            .get(b"First")
            .ok()
            .and_then(|o| o.as_reference().ok())
        {
            Some(child_first) => {
                read_outline_siblings(doc, child_first, page_map, named_dests, visited)
            }
            None => Vec::new(),
        };

        nodes.push(OutlineNode {
            title,
            page_index,
            dest_y,
            bold,
            italic,
            children,
        });

        current = dict.get(b"Next").ok().and_then(|o| o.as_reference().ok());
    }

    nodes
}

fn resolve_outline_destination(
    doc: &Document,
    item_dict: &Dictionary,
    page_map: &HashMap<ObjectId, usize>,
    named_dests: &HashMap<Vec<u8>, Object>,
) -> (usize, Option<f64>) {
    if let Ok(dest) = item_dict.get(b"Dest") {
        if let Some(res) = resolve_dest_obj(doc, dest, page_map, named_dests) {
            return res;
        }
    }

    if let Ok(action_obj) = item_dict.get(b"A") {
        if let Some(Object::Dictionary(action_dict)) = deref(doc, action_obj) {
            let is_goto = action_dict
                .get(b"S")
                .ok()
                .and_then(|o| o.as_name().ok())
                .map(|n| n == b"GoTo")
                .unwrap_or(false);
            if is_goto {
                if let Ok(dest) = action_dict.get(b"D") {
                    if let Some(res) = resolve_dest_obj(doc, dest, page_map, named_dests) {
                        return res;
                    }
                }
            }
        }
    }

    (0, None)
}

fn resolve_dest_obj(
    doc: &Document,
    dest_obj: &Object,
    page_map: &HashMap<ObjectId, usize>,
    named_dests: &HashMap<Vec<u8>, Object>,
) -> Option<(usize, Option<f64>)> {
    let resolved = deref(doc, dest_obj)?;
    match resolved {
        Object::Array(arr) => parse_dest_array(doc, arr, page_map),
        Object::Name(name) => {
            let target = named_dests.get(name)?;
            resolve_dest_obj(doc, target, page_map, named_dests)
        }
        Object::String(bytes, _) => {
            let target = named_dests.get(bytes)?;
            resolve_dest_obj(doc, target, page_map, named_dests)
        }
        Object::Dictionary(dict) => {
            let d = dict.get(b"D").ok()?;
            resolve_dest_obj(doc, d, page_map, named_dests)
        }
        _ => None,
    }
}

fn parse_dest_array(
    doc: &Document,
    arr: &[Object],
    page_map: &HashMap<ObjectId, usize>,
) -> Option<(usize, Option<f64>)> {
    if arr.is_empty() {
        return None;
    }
    let page_index = match &arr[0] {
        Object::Reference(id) => *page_map.get(id)?,
        Object::Integer(n) => (*n).max(0) as usize,
        _ => return None,
    };

    let dest_y = match arr.get(1).and_then(|o| o.as_name().ok()) {
        Some(b"XYZ") => arr
            .get(3)
            .and_then(|o| deref(doc, o))
            .and_then(obj_to_f64),
        Some(b"FitH") | Some(b"FitBH") => arr
            .get(2)
            .and_then(|o| deref(doc, o))
            .and_then(obj_to_f64),
        _ => None,
    };

    Some((page_index, dest_y))
}

fn collect_named_dests(doc: &Document, catalog: &Dictionary) -> HashMap<Vec<u8>, Object> {
    let mut map = HashMap::new();

    // PDF 1.1 /Dests dictionary on Catalog
    if let Ok(dests_obj) = catalog.get(b"Dests") {
        if let Some(Object::Dictionary(dests_dict)) = deref(doc, dests_obj) {
            for (k, v) in dests_dict.iter() {
                map.insert(k.clone(), v.clone());
            }
        }
    }

    // PDF 1.2+ /Names/Dests name tree
    if let Ok(names_obj) = catalog.get(b"Names") {
        if let Some(Object::Dictionary(names_dict)) = deref(doc, names_obj) {
            if let Ok(dests_tree) = names_dict.get(b"Dests") {
                let mut visited = HashSet::new();
                collect_name_tree(doc, dests_tree, &mut map, &mut visited);
            }
        }
    }

    map
}

fn collect_name_tree(
    doc: &Document,
    node_obj: &Object,
    out: &mut HashMap<Vec<u8>, Object>,
    visited: &mut HashSet<ObjectId>,
) {
    if let Object::Reference(id) = node_obj {
        if !visited.insert(*id) {
            return;
        }
    }
    let dict = match deref(doc, node_obj) {
        Some(Object::Dictionary(d)) => d,
        _ => return,
    };

    if let Ok(names_obj) = dict.get(b"Names") {
        if let Some(Object::Array(arr)) = deref(doc, names_obj) {
            let mut i = 0;
            while i + 1 < arr.len() {
                let key = match deref(doc, &arr[i]) {
                    Some(Object::String(b, _)) | Some(Object::Name(b)) => Some(b.clone()),
                    _ => None,
                };
                if let Some(k) = key {
                    out.insert(k, arr[i + 1].clone());
                }
                i += 2;
            }
        }
    }

    if let Ok(kids_obj) = dict.get(b"Kids") {
        if let Some(Object::Array(kids)) = deref(doc, kids_obj) {
            for kid in kids {
                collect_name_tree(doc, kid, out, visited);
            }
        }
    }
}

fn build_outline_level(
    doc: &mut Document,
    parent_id: ObjectId,
    nodes: &[OutlineNode],
    page_ids: &[ObjectId],
) -> (Option<ObjectId>, Option<ObjectId>, usize) {
    if nodes.is_empty() {
        return (None, None, 0);
    }

    let ids: Vec<ObjectId> = (0..nodes.len()).map(|_| doc.new_object_id()).collect();
    let mut total_count = 0usize;

    for (i, node) in nodes.iter().enumerate() {
        let id = ids[i];
        let clamped_idx = node.page_index.min(page_ids.len() - 1);
        let target_page_id = page_ids[clamped_idx];

        let dest = if let Some(y) = node.dest_y {
            Object::Array(vec![
                Object::Reference(target_page_id),
                Object::Name(b"XYZ".to_vec()),
                Object::Null,
                Object::Real(y as f32),
                Object::Null,
            ])
        } else {
            Object::Array(vec![
                Object::Reference(target_page_id),
                Object::Name(b"Fit".to_vec()),
            ])
        };

        let mut flags = 0i64;
        if node.italic {
            flags |= 1;
        }
        if node.bold {
            flags |= 2;
        }

        let (child_first, child_last, child_count) =
            build_outline_level(doc, id, &node.children, page_ids);

        let mut dict = dictionary! {
            "Title" => encode_pdf_string(&node.title),
            "Parent" => Object::Reference(parent_id),
            "Dest" => dest,
        };
        if i > 0 {
            dict.set("Prev", Object::Reference(ids[i - 1]));
        }
        if i + 1 < ids.len() {
            dict.set("Next", Object::Reference(ids[i + 1]));
        }
        if flags != 0 {
            dict.set("F", Object::Integer(flags));
        }
        if let (Some(cf), Some(cl)) = (child_first, child_last) {
            dict.set("First", Object::Reference(cf));
            dict.set("Last", Object::Reference(cl));
            dict.set("Count", Object::Integer(child_count as i64));
        }

        doc.set_object(id, Object::Dictionary(dict));
        total_count += 1 + child_count;
    }

    (ids.first().copied(), ids.last().copied(), total_count)
}

fn remove_outline_subtree(doc: &mut Document, root_id: ObjectId) {
    let mut stack = vec![root_id];
    let mut visited = HashSet::new();
    while let Some(id) = stack.pop() {
        if !visited.insert(id) {
            continue;
        }
        if let Ok(dict) = doc.get_dictionary(id) {
            if let Ok(first) = dict.get(b"First").and_then(|o| o.as_reference()) {
                stack.push(first);
            }
            if let Ok(next) = dict.get(b"Next").and_then(|o| o.as_reference()) {
                stack.push(next);
            }
        }
        doc.objects.remove(&id);
    }
}
