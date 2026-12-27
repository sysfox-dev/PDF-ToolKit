use lopdf::{dictionary, Document, Object, Stream};
use pdf_toolkit_lib::pdf::inspect::inspect_bytes;
use pdf_toolkit_lib::pdf::optimize::{optimize_pdf, CompressOptions};

fn build_bloated_pdf() -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();

    // Uncompressed repetitive content stream (repeated across 3 pages -> deduplicable + flate compressible)
    let repeated_text = "BT /F1 12 Tf 50 700 Td (Repeated payload line for compression benchmark!) Tj ET\n".repeat(40);
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });

    // Embed an uncompressed 1024x1024 RGB gradient image so downsampling + JPEG recompression yields big savings
    let w = 1024u32;
    let h = 1024u32;
    let mut raw_rgb = Vec::with_capacity((w * h * 3) as usize);
    for y in 0..h {
        for x in 0..w {
            raw_rgb.push(((x * 255) / w) as u8);
            raw_rgb.push(((y * 255) / h) as u8);
            raw_rgb.push((((x + y) * 127) / (w + h)) as u8);
        }
    }
    let img_id = doc.add_object(Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => w as i64,
            "Height" => h as i64,
            "ColorSpace" => "DeviceRGB",
            "BitsPerComponent" => 8,
        },
        raw_rgb,
    ));

    let res_id = doc.add_object(dictionary! {
        "Font" => dictionary! { "F1" => font_id },
        "XObject" => dictionary! { "Im0" => img_id },
    });

    let mut kids = Vec::new();
    for i in 0..3 {
        let content_id = doc.add_object(Stream::new(dictionary! {}, repeated_text.as_bytes().to_vec()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
            "Resources" => res_id,
            "Contents" => content_id,
        });
        kids.push(page_id.into());
        let _ = i;
    }

    // Add 3 unused orphan objects for pruning
    doc.add_object(dictionary! { "Orphan" => Object::string_literal("unused-1") });
    doc.add_object(dictionary! { "Orphan" => Object::string_literal("unused-2") });
    doc.add_object(dictionary! { "Orphan" => Object::string_literal("unused-3") });

    let info_id = doc.add_object(dictionary! {
        "Title" => Object::string_literal("Bloated Doc"),
        "Author" => Object::string_literal("Benchmark"),
    });
    doc.trailer.set("Info", Object::Reference(info_id));

    doc.set_object(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => 3,
        },
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    let mut bytes = Vec::new();
    doc.save_to(&mut bytes).unwrap();
    bytes
}

#[test]
fn optimize_deduplicates_compresses_downsamples_and_prunes() {
    let original = build_bloated_pdf();
    let opts = CompressOptions {
        quality: "low".to_string(),
        remove_unused_objects: true,
        compress_streams: true,
        downsample_dpi: Some(72),
        jpeg_quality: Some(45),
        strip_metadata: true,
    };

    let (optimized, result) = optimize_pdf(&original, &opts).expect("optimize_pdf should succeed");

    assert_eq!(result.original_size, original.len() as u64);
    assert_eq!(result.optimized_size, optimized.len() as u64);
    assert!(
        result.optimized_size < result.original_size / 5,
        "expected >80% reduction on uncompressed image + dup streams: {} -> {}",
        result.original_size,
        result.optimized_size
    );
    assert!(result.savings_percent > 80.0);
    assert!(result.duplicate_streams_removed >= 2);
    assert!(result.streams_compressed >= 1);
    assert_eq!(result.images_recompressed, 1);
    assert!(result.objects_removed >= 5);

    // Output must remain a valid readable PDF with metadata stripped and image downsampled
    let info = inspect_bytes(&optimized).expect("optimized PDF must remain readable");
    assert_eq!(info.page_count, 3);
    assert_eq!(info.title, None);

    let doc = Document::load_mem(&optimized).unwrap();
    let img_stream = doc
        .objects
        .values()
        .find_map(|obj| match obj {
            Object::Stream(s)
                if s.dict.get(b"Subtype").ok().and_then(|o| o.as_name().ok()) == Some(b"Image") =>
            {
                Some(s)
            }
            _ => None,
        })
        .expect("image stream should still exist");
    let w = img_stream.dict.get(b"Width").unwrap().as_i64().unwrap();
    assert!(w <= 612, "expected downsampled width <= 612, got {w}");
    assert_eq!(img_stream.dict.get(b"Filter").unwrap().as_name().unwrap(), b"DCTDecode");
}

#[test]
fn optimize_high_quality_keeps_document_valid_and_preserves_metadata_when_disabled() {
    let original = build_bloated_pdf();
    let opts = CompressOptions {
        quality: "high".to_string(),
        remove_unused_objects: false,
        compress_streams: true,
        downsample_dpi: None,
        jpeg_quality: None,
        strip_metadata: false,
    };

    let (optimized, result) = optimize_pdf(&original, &opts).unwrap();
    assert!(result.optimized_size < result.original_size);
    let info = inspect_bytes(&optimized).unwrap();
    assert_eq!(info.page_count, 3);
    assert_eq!(info.title.as_deref(), Some("Bloated Doc"));
}
