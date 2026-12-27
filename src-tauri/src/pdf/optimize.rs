use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::io::{Cursor, Read, Write};

use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ColorType, DynamicImage, GenericImageView, GrayImage, ImageFormat, RgbImage};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};

use super::{deref, obj_to_i64, save_doc};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressOptions {
    pub quality: String,
    pub remove_unused_objects: bool,
    pub compress_streams: bool,
    pub downsample_dpi: Option<u32>,
    pub jpeg_quality: Option<u8>,
    #[serde(default)]
    pub strip_metadata: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeResult {
    pub original_size: u64,
    pub optimized_size: u64,
    pub savings_percent: f64,
    pub objects_removed: usize,
    pub streams_compressed: usize,
    #[serde(default)]
    pub images_recompressed: usize,
    #[serde(default)]
    pub duplicate_streams_removed: usize,
}

struct QualityPreset {
    target_dpi: u32,
    jpeg_quality: u8,
}

fn resolve_preset(options: &CompressOptions) -> QualityPreset {
    let (default_dpi, default_q) = match options.quality.to_lowercase().as_str() {
        "low" => (72u32, 42u8),
        "high" => (200u32, 82u8),
        "custom" => (150u32, 72u8),
        _ => (120u32, 65u8), // "medium" default
    };
    let target_dpi = options.downsample_dpi.unwrap_or(default_dpi).max(36);
    let jpeg_quality = options.jpeg_quality.unwrap_or(default_q).clamp(10, 95);
    QualityPreset {
        target_dpi,
        jpeg_quality,
    }
}

/// Optimize a PDF by stripping optional metadata, deduplicating identical streams,
/// downsampling/recompressing embedded RGB/grayscale images, Flate2 best-level stream
/// recompression, and pruning unused objects.
pub fn optimize_pdf(
    bytes: &[u8],
    options: &CompressOptions,
) -> Result<(Vec<u8>, OptimizeResult), String> {
    let original_size = bytes.len() as u64;
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("failed to parse PDF: {e}"))?;
    let preset = resolve_preset(options);

    let mut objects_removed = 0usize;
    let mut streams_compressed = 0usize;
    let mut images_recompressed = 0usize;
    let mut duplicate_streams_removed = 0usize;

    // 1. Optional metadata strip
    if options.strip_metadata {
        doc.trailer.remove(b"Info");
        if let Ok(cat_id) = doc.trailer.get(b"Root").and_then(|o| o.as_reference()) {
            if let Ok(cat) = doc.get_dictionary_mut(cat_id) {
                cat.remove(b"Metadata");
            }
        }
    }

    // 2. Deduplicate identical streams (hash + exact equality verification)
    duplicate_streams_removed += deduplicate_streams(&mut doc);
    objects_removed += duplicate_streams_removed;

    // 3. Downsample & recompress embedded RGB/grayscale images via `image` crate
    let max_image_dim = ((preset.target_dpi as f64) * 8.5).round().max(64.0) as u32;
    let stream_ids: Vec<ObjectId> = doc
        .objects
        .iter()
        .filter_map(|(&id, obj)| match obj {
            Object::Stream(_) => Some(id),
            _ => None,
        })
        .collect();

    for id in stream_ids {
        let should_try_image = match doc.objects.get(&id) {
            Some(Object::Stream(s)) => is_image_xobject(&s.dict),
            _ => false,
        };
        if should_try_image {
            if let Some(updated_stream) = try_optimize_image_stream(&doc, id, max_image_dim, preset.jpeg_quality) {
                doc.set_object(id, Object::Stream(updated_stream));
                images_recompressed += 1;
            }
            continue;
        }

        // 4. Flate2 best-level stream recompression for non-image streams
        if options.compress_streams {
            if let Some(updated_stream) = try_flate_recompress(&doc, id) {
                doc.set_object(id, Object::Stream(updated_stream));
                streams_compressed += 1;
            }
        }
    }

    // 5. Prune unused objects
    if options.remove_unused_objects {
        let pruned = doc.prune_objects();
        objects_removed += pruned.len();
    }

    doc.renumber_objects();

    let optimized_bytes = save_doc(&mut doc)?;
    let optimized_size = optimized_bytes.len() as u64;
    let savings_percent = if original_size > 0 {
        let raw = ((original_size as f64 - optimized_size as f64) / original_size as f64) * 100.0;
        (raw * 100.0).round() / 100.0
    } else {
        0.0
    };

    Ok((
        optimized_bytes,
        OptimizeResult {
            original_size,
            optimized_size,
            savings_percent,
            objects_removed,
            streams_compressed,
            images_recompressed,
            duplicate_streams_removed,
        },
    ))
}

fn is_image_xobject(dict: &Dictionary) -> bool {
    dict.get(b"Subtype")
        .ok()
        .and_then(|o| o.as_name().ok())
        .map(|n| n == b"Image")
        .unwrap_or(false)
}

fn get_single_filter(dict: &Dictionary) -> Option<Vec<u8>> {
    match dict.get(b"Filter").ok()? {
        Object::Name(n) => Some(n.clone()),
        Object::Array(arr) if arr.len() == 1 => arr[0].as_name().ok().map(|n| n.to_vec()),
        _ => None,
    }
}

fn image_channel_count(doc: &Document, dict: &Dictionary) -> Option<u8> {
    let cs = dict.get(b"ColorSpace").ok()?;
    match deref(doc, cs)? {
        Object::Name(n) if n == b"DeviceRGB" => Some(3),
        Object::Name(n) if n == b"DeviceGray" => Some(1),
        Object::Array(arr) if !arr.is_empty() => match deref(doc, &arr[0])? {
            Object::Name(n) if n == b"DeviceRGB" => Some(3),
            Object::Name(n) if n == b"DeviceGray" => Some(1),
            Object::Name(n) if n == b"ICCBased" && arr.len() >= 2 => {
                if let Some(Object::Stream(icc)) = deref(doc, &arr[1]) {
                    match icc.dict.get(b"N").ok().and_then(obj_to_i64) {
                        Some(3) => Some(3),
                        Some(1) => Some(1),
                        _ => None,
                    }
                } else {
                    None
                }
            }
            _ => None,
        },
        _ => None,
    }
}

fn try_optimize_image_stream(
    doc: &Document,
    id: ObjectId,
    max_dim: u32,
    jpeg_quality: u8,
) -> Option<Stream> {
    let stream = doc.get_object(id).ok()?.as_stream().ok()?;
    let dict = &stream.dict;

    // Skip image masks and images with explicit decode arrays
    if dict
        .get(b"ImageMask")
        .ok()
        .and_then(|o| o.as_bool().ok())
        .unwrap_or(false)
    {
        return None;
    }

    let has_smask = dict.has(b"SMask") || dict.has(b"Mask");
    let width = dict.get(b"Width").ok().and_then(obj_to_i64)? as u32;
    let height = dict.get(b"Height").ok().and_then(obj_to_i64)? as u32;
    if width == 0 || height == 0 {
        return None;
    }

    let bpc = dict
        .get(b"BitsPerComponent")
        .ok()
        .and_then(obj_to_i64)
        .unwrap_or(8);
    if bpc != 8 {
        return None;
    }

    let channels = image_channel_count(doc, dict)?;
    let filter = get_single_filter(dict);

    let decoded_img: DynamicImage = match filter.as_deref() {
        Some(b"DCTDecode") => {
            image::load_from_memory_with_format(&stream.content, ImageFormat::Jpeg).ok()?
        }
        Some(b"FlateDecode") => {
            if dict.has(b"DecodeParms") {
                return None;
            }
            let raw = zlib_decompress(&stream.content).ok()?;
            raw_to_dynamic_image(&raw, width, height, channels)?
        }
        None => {
            if dict.has(b"Filter") {
                // Multi-filter pipeline (e.g. ASCII85 + Flate) — skip safely
                return None;
            }
            raw_to_dynamic_image(&stream.content, width, height, channels)?
        }
        _ => return None,
    };

    // Preserve dimensions when an SMask/Mask is attached to avoid alpha mismatch
    let (img_w, img_h) = decoded_img.dimensions();
    let resized = if !has_smask && (img_w > max_dim || img_h > max_dim) {
        decoded_img.resize(max_dim, max_dim, FilterType::Lanczos3)
    } else {
        decoded_img
    };

    let (new_w, new_h) = resized.dimensions();
    let mut encoded = Vec::new();
    let color_space_name: &[u8] = if channels == 1 {
        let gray = resized.to_luma8();
        let mut enc = JpegEncoder::new_with_quality(&mut encoded, jpeg_quality);
        enc.encode(&gray, new_w, new_h, ColorType::L8.into()).ok()?;
        b"DeviceGray"
    } else {
        let rgb = resized.to_rgb8();
        let mut enc = JpegEncoder::new_with_quality(&mut encoded, jpeg_quality);
        enc.encode(&rgb, new_w, new_h, ColorType::Rgb8.into()).ok()?;
        b"DeviceRGB"
    };

    // Only accept replacement if strictly smaller (or image was actually downsampled and smaller)
    if encoded.len() >= stream.content.len() {
        return None;
    }

    let mut new_dict = dict.clone();
    new_dict.set("Width", Object::Integer(new_w as i64));
    new_dict.set("Height", Object::Integer(new_h as i64));
    new_dict.set("BitsPerComponent", Object::Integer(8));
    new_dict.set("ColorSpace", Object::Name(color_space_name.to_vec()));
    new_dict.set("Filter", Object::Name(b"DCTDecode".to_vec()));
    new_dict.remove(b"DecodeParms");
    new_dict.set("Length", Object::Integer(encoded.len() as i64));

    Some(Stream::new(new_dict, encoded))
}

fn raw_to_dynamic_image(raw: &[u8], width: u32, height: u32, channels: u8) -> Option<DynamicImage> {
    let expected = (width as usize)
        .checked_mul(height as usize)?
        .checked_mul(channels as usize)?;
    if raw.len() < expected {
        return None;
    }
    let slice = &raw[..expected];
    match channels {
        1 => GrayImage::from_raw(width, height, slice.to_vec()).map(DynamicImage::ImageLuma8),
        3 => RgbImage::from_raw(width, height, slice.to_vec()).map(DynamicImage::ImageRgb8),
        _ => None,
    }
}

fn try_flate_recompress(doc: &Document, id: ObjectId) -> Option<Stream> {
    let stream = doc.get_object(id).ok()?.as_stream().ok()?;
    let dict = &stream.dict;

    // Skip structural / already-optimally-encoded streams
    if let Ok(t) = dict.get(b"Type").and_then(|o| o.as_name()) {
        if matches!(t, b"XRef" | b"ObjStm" | b"Metadata") {
            return None;
        }
    }
    if dict.has(b"DecodeParms") {
        return None;
    }

    let filter = get_single_filter(dict);
    let raw = match filter.as_deref() {
        None => {
            if dict.has(b"Filter") || stream.content.len() < 32 {
                return None;
            }
            stream.content.clone()
        }
        Some(b"FlateDecode") => {
            if stream.content.len() < 32 {
                return None;
            }
            zlib_decompress(&stream.content).ok()?
        }
        _ => return None,
    };

    let compressed = zlib_compress_best(&raw).ok()?;
    if compressed.len() >= stream.content.len() {
        return None;
    }

    let mut new_dict = dict.clone();
    new_dict.set("Filter", Object::Name(b"FlateDecode".to_vec()));
    new_dict.set("Length", Object::Integer(compressed.len() as i64));
    Some(Stream::new(new_dict, compressed))
}

fn zlib_decompress(data: &[u8]) -> Result<Vec<u8>, std::io::Error> {
    let mut decoder = ZlibDecoder::new(Cursor::new(data));
    let mut out = Vec::new();
    decoder.read_to_end(&mut out)?;
    Ok(out)
}

fn zlib_compress_best(data: &[u8]) -> Result<Vec<u8>, std::io::Error> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(data)?;
    encoder.finish()
}

fn deduplicate_streams(doc: &mut Document) -> usize {
    let mut buckets: HashMap<(u64, usize), Vec<ObjectId>> = HashMap::new();
    let mut replacements: HashMap<ObjectId, ObjectId> = HashMap::new();

    // Sort object IDs for deterministic canonical selection
    let mut stream_ids: Vec<ObjectId> = doc
        .objects
        .iter()
        .filter_map(|(&id, obj)| match obj {
            Object::Stream(s) => {
                let skip = s
                    .dict
                    .get(b"Type")
                    .ok()
                    .and_then(|o| o.as_name().ok())
                    .map(|n| matches!(n, b"XRef" | b"ObjStm"))
                    .unwrap_or(false);
                if skip {
                    None
                } else {
                    Some(id)
                }
            }
            _ => None,
        })
        .collect();
    stream_ids.sort();

    for id in stream_ids {
        let Some(Object::Stream(stream)) = doc.objects.get(&id) else {
            continue;
        };
        let key = stream_hash_key(stream);
        let bucket = buckets.entry(key).or_default();

        let mut matched: Option<ObjectId> = None;
        for &existing_id in bucket.iter() {
            if let Some(Object::Stream(existing)) = doc.objects.get(&existing_id) {
                if streams_equal(existing, stream) {
                    matched = Some(existing_id);
                    break;
                }
            }
        }

        if let Some(canonical_id) = matched {
            replacements.insert(id, canonical_id);
        } else {
            bucket.push(id);
        }
    }

    if replacements.is_empty() {
        return 0;
    }

    // Rewrite every indirect reference in all objects and the trailer
    let removed_ids: HashSet<ObjectId> = replacements.keys().copied().collect();
    for obj in doc.objects.values_mut() {
        rewrite_refs(obj, &replacements);
    }
    for (_, val) in doc.trailer.iter_mut() {
        rewrite_refs(val, &replacements);
    }
    for id in &removed_ids {
        doc.objects.remove(id);
    }

    removed_ids.len()
}

fn stream_hash_key(stream: &Stream) -> (u64, usize) {
    let mut hasher = DefaultHasher::new();
    let mut dict_keys: Vec<&Vec<u8>> = stream.dict.iter().map(|(k, _)| k).collect();
    dict_keys.sort();
    for k in dict_keys {
        k.hash(&mut hasher);
        if let Ok(v) = stream.dict.get(k) {
            format!("{v:?}").hash(&mut hasher);
        }
    }
    stream.content.hash(&mut hasher);
    (hasher.finish(), stream.content.len())
}

fn streams_equal(a: &Stream, b: &Stream) -> bool {
    if a.content != b.content || a.dict.len() != b.dict.len() {
        return false;
    }
    for (k, va) in a.dict.iter() {
        match b.dict.get(k) {
            Ok(vb) => {
                if format!("{va:?}") != format!("{vb:?}") {
                    return false;
                }
            }
            Err(_) => return false,
        }
    }
    true
}

fn rewrite_refs(obj: &mut Object, map: &HashMap<ObjectId, ObjectId>) {
    match obj {
        Object::Reference(id) => {
            if let Some(&target) = map.get(id) {
                *id = target;
            }
        }
        Object::Array(arr) => {
            for item in arr {
                rewrite_refs(item, map);
            }
        }
        Object::Dictionary(dict) => {
            for (_, val) in dict.iter_mut() {
                rewrite_refs(val, map);
            }
        }
        Object::Stream(stream) => {
            for (_, val) in stream.dict.iter_mut() {
                rewrite_refs(val, map);
            }
        }
        _ => {}
    }
}
