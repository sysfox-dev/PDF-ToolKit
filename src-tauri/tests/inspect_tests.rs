use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, ObjectId, Stream, StringFormat};
use pdf_toolkit_lib::pdf::inspect::{
    inspect_bytes, read_metadata, read_outlines, write_metadata, write_outlines, OutlineNode,
    PdfMetadata,
};

fn build_sample_pdf() -> Vec<u8> {
    let mut doc = Document::with_version("1.7");
    let pages_id = doc.new_object_id();

    let helv_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let times_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Times-Roman",
    });
    let resources_id = doc.add_object(dictionary! {
        "Font" => dictionary! {
            "F1" => helv_id,
            "F2" => times_id,
        },
    });

    let make_page = |doc: &mut Document, text: &str, media_box: [f32; 4], crop_box: Option<[f32; 4]>, rotate: Option<i64>| -> ObjectId {
        let content = Content {
            operations: vec![
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 14.into()]),
                Operation::new("Td", vec![72.into(), 720.into()]),
                Operation::new("Tj", vec![Object::string_literal(text)]),
                Operation::new("ET", vec![]),
            ],
        };
        let content_id = doc.add_object(Stream::new(dictionary! {}, content.encode().unwrap()));
        let mut page_dict = dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![
                media_box[0].into(),
                media_box[1].into(),
                media_box[2].into(),
                media_box[3].into(),
            ],
            "Contents" => content_id,
        };
        if let Some(cb) = crop_box {
            page_dict.set(
                "CropBox",
                vec![cb[0].into(), cb[1].into(), cb[2].into(), cb[3].into()],
            );
        }
        if let Some(rot) = rotate {
            page_dict.set("Rotate", rot);
        }
        doc.add_object(page_dict)
    };

    let p1 = make_page(&mut doc, "Page One", [0.0, 0.0, 612.0, 792.0], None, None);
    let p2 = make_page(
        &mut doc,
        "Page Two",
        [0.0, 0.0, 595.0, 842.0],
        Some([10.0, 20.0, 585.0, 822.0]),
        Some(90),
    );
    let p3 = make_page(&mut doc, "Page Three", [0.0, 0.0, 842.0, 595.0], None, Some(270));

    let pages = dictionary! {
        "Type" => "Pages",
        "Kids" => vec![p1.into(), p2.into(), p3.into()],
        "Count" => 3,
        "Resources" => resources_id, // inherited by all pages
    };
    doc.set_object(pages_id, pages);

    let info_id = doc.add_object(dictionary! {
        "Title" => Object::String(b"Original Title".to_vec(), StringFormat::Literal),
        "Author" => Object::String(b"Alice".to_vec(), StringFormat::Literal),
        "CreationDate" => Object::String(b"D:20260101120000Z".to_vec(), StringFormat::Literal),
    });
    doc.trailer.set("Info", Object::Reference(info_id));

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
fn inspect_extracts_pages_boxes_rotation_fonts_metadata_and_objects() {
    let bytes = build_sample_pdf();
    let info = inspect_bytes(&bytes).expect("inspect_bytes should succeed");

    assert_eq!(info.page_count, 3);
    assert_eq!(info.pdf_version, "1.7");
    assert_eq!(info.file_size_bytes, bytes.len() as u64);
    assert!(!info.encrypted);
    assert!(info.object_count >= 9);

    assert_eq!(info.title.as_deref(), Some("Original Title"));
    assert_eq!(info.author.as_deref(), Some("Alice"));
    assert_eq!(info.creation_date.as_deref(), Some("D:20260101120000Z"));
    assert!(info.subject.is_none());

    assert_eq!(info.fonts, vec!["Helvetica".to_string(), "Times-Roman".to_string()]);

    assert_eq!(info.pages.len(), 3);
    assert_eq!(info.pages[0].media_box, [0.0, 0.0, 612.0, 792.0]);
    assert_eq!(info.pages[0].crop_box, None);
    assert_eq!(info.pages[0].rotation, 0);
    assert!((info.pages[0].width - 612.0).abs() < 0.01);
    assert!((info.pages[0].height - 792.0).abs() < 0.01);

    assert_eq!(info.pages[1].media_box, [0.0, 0.0, 595.0, 842.0]);
    assert_eq!(info.pages[1].crop_box, Some([10.0, 20.0, 585.0, 822.0]));
    assert_eq!(info.pages[1].rotation, 90);

    assert_eq!(info.pages[2].rotation, 270);
    assert!(info.outlines.is_empty());
}

#[test]
fn metadata_round_trip_supports_ascii_unicode_and_clearing_fields() {
    let bytes = build_sample_pdf();

    let updated = PdfMetadata {
        title: Some("PDF 工具箱规范".to_string()),
        author: Some("Bob & Carol".to_string()),
        subject: Some("Integration Test".to_string()),
        keywords: Some("pdf, rust, lopdf".to_string()),
        creator: Some("PDF-Toolkit".to_string()),
        producer: Some("lopdf 0.34".to_string()),
        creation_date: Some("D:20261227100000Z".to_string()),
        modification_date: Some("D:20261227110000Z".to_string()),
    };

    let saved = write_metadata(&bytes, &updated).expect("write_metadata should succeed");
    let read_back = read_metadata(&saved).expect("read_metadata should succeed");
    assert_eq!(read_back, updated);

    // Clear selected fields
    let cleared = PdfMetadata {
        title: Some("Kept".to_string()),
        author: None,
        subject: Some(String::new()),
        keywords: None,
        creator: None,
        producer: None,
        creation_date: None,
        modification_date: None,
    };
    let saved2 = write_metadata(&saved, &cleared).expect("clearing metadata should succeed");
    let read_back2 = read_metadata(&saved2).expect("read_metadata after clear should succeed");
    assert_eq!(read_back2.title.as_deref(), Some("Kept"));
    assert_eq!(read_back2.author, None);
    assert_eq!(read_back2.subject, None);
    assert_eq!(read_back2.keywords, None);
}

#[test]
fn outlines_round_trip_recursive_tree_and_clear() {
    let bytes = build_sample_pdf();

    let tree = vec![
        OutlineNode {
            title: "Chapter 1: 概述".to_string(),
            page_index: 0,
            dest_y: Some(720.0),
            bold: true,
            italic: false,
            children: vec![
                OutlineNode {
                    title: "Section 1.1".to_string(),
                    page_index: 1,
                    dest_y: Some(400.0),
                    bold: false,
                    italic: true,
                    children: vec![],
                },
                OutlineNode {
                    title: "Section 1.2".to_string(),
                    page_index: 1,
                    dest_y: None,
                    bold: false,
                    italic: false,
                    children: vec![],
                },
            ],
        },
        OutlineNode {
            title: "Appendix".to_string(),
            page_index: 2,
            dest_y: Some(500.0),
            bold: false,
            italic: false,
            children: vec![],
        },
    ];

    let saved = write_outlines(&bytes, &tree).expect("write_outlines should succeed");
    let read_back = read_outlines(&saved).expect("read_outlines should succeed");
    assert_eq!(read_back, tree);

    // inspect_bytes should also include the outlines
    let inspected = inspect_bytes(&saved).expect("inspect_bytes with outlines should succeed");
    assert_eq!(inspected.outlines, tree);

    // Empty slice removes /Outlines cleanly
    let cleared = write_outlines(&saved, &[]).expect("clearing outlines should succeed");
    assert!(read_outlines(&cleared).unwrap().is_empty());
}

#[test]
fn outlines_resolve_goto_actions_and_named_dests() {
    let bytes = build_sample_pdf();
    let mut doc = Document::load_mem(&bytes).unwrap();
    let page_ids: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let catalog_id = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();

    // Add a /Names/Dests entry pointing to page 3
    let dest_arr = Object::Array(vec![
        Object::Reference(page_ids[2]),
        Object::Name(b"XYZ".to_vec()),
        Object::Null,
        Object::Real(300.0),
        Object::Null,
    ]);
    let dests_tree_id = doc.add_object(dictionary! {
        "Names" => Object::Array(vec![
            Object::String(b"target-p3".to_vec(), StringFormat::Literal),
            dest_arr,
        ]),
    });
    let names_id = doc.add_object(dictionary! {
        "Dests" => dests_tree_id,
    });

    let outlines_id = doc.new_object_id();
    let item1_id = doc.new_object_id();
    let item2_id = doc.new_object_id();

    // Item 1 uses /A GoTo action targeting page 2
    doc.set_object(
        item1_id,
        dictionary! {
            "Title" => Object::String(b"Via GoTo".to_vec(), StringFormat::Literal),
            "Parent" => outlines_id,
            "Next" => item2_id,
            "A" => dictionary! {
                "S" => "GoTo",
                "D" => Object::Array(vec![
                    Object::Reference(page_ids[1]),
                    Object::Name(b"XYZ".to_vec()),
                    Object::Null,
                    Object::Real(650.0),
                    Object::Null,
                ]),
            },
        },
    );
    // Item 2 uses named destination pointing to page 3
    doc.set_object(
        item2_id,
        dictionary! {
            "Title" => Object::String(b"Via Named Dest".to_vec(), StringFormat::Literal),
            "Parent" => outlines_id,
            "Prev" => item1_id,
            "Dest" => Object::String(b"target-p3".to_vec(), StringFormat::Literal),
        },
    );
    doc.set_object(
        outlines_id,
        dictionary! {
            "Type" => "Outlines",
            "First" => item1_id,
            "Last" => item2_id,
            "Count" => 2,
        },
    );

    let cat = doc.get_dictionary_mut(catalog_id).unwrap();
    cat.set("Names", names_id);
    cat.set("Outlines", outlines_id);

    let mut out = Vec::new();
    doc.save_to(&mut out).unwrap();

    let outlines = read_outlines(&out).expect("read_outlines should resolve GoTo and named dests");
    assert_eq!(outlines.len(), 2);
    assert_eq!(outlines[0].title, "Via GoTo");
    assert_eq!(outlines[0].page_index, 1);
    assert_eq!(outlines[0].dest_y, Some(650.0));
    assert_eq!(outlines[1].title, "Via Named Dest");
    assert_eq!(outlines[1].page_index, 2);
    assert_eq!(outlines[1].dest_y, Some(300.0));
}

#[test]
fn inspect_rejects_invalid_bytes() {
    assert!(inspect_bytes(b"not a pdf").is_err());
}
