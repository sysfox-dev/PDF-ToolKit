use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use pdf_toolkit_lib::pdf::inspect::inspect_bytes;
use pdf_toolkit_lib::pdf::pages::{
    crop_pages, delete_pages, duplicate_pages, extract_pages, insert_blank_page, insert_from_pdf,
    interleave_pdfs, merge_pdfs, reorder_pages, rotate_pages, set_page_boxes, split_pdf,
    split_pdf_by_mode, PageRange, SplitMode,
};

fn build_pdf_with_pages(labels: &[&str], media_box: [f32; 4]) -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let resources_id = doc.add_object(dictionary! {
        "Font" => dictionary! { "F1" => font_id },
    });

    let mut kids = Vec::new();
    for label in labels {
        let content = Content {
            operations: vec![
                Operation::new("BT", vec![]),
                Operation::new("Tf", vec!["F1".into(), 12.into()]),
                Operation::new("Td", vec![50.into(), 700.into()]),
                Operation::new("Tj", vec![Object::string_literal(*label)]),
                Operation::new("ET", vec![]),
            ],
        };
        let content_id = doc.add_object(Stream::new(dictionary! {}, content.encode().unwrap()));
        let page_id: ObjectId = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![
                media_box[0].into(),
                media_box[1].into(),
                media_box[2].into(),
                media_box[3].into(),
            ],
            "Contents" => content_id,
        });
        kids.push(page_id.into());
    }

    doc.set_object(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => labels.len() as i64,
            "Resources" => resources_id, // inherited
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

fn page_text(bytes: &[u8], page_index: usize) -> String {
    let doc = Document::load_mem(bytes).unwrap();
    let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let pid = pages[page_index];
    let content_bytes = doc.get_page_content(pid).unwrap();
    let content = Content::decode(&content_bytes).unwrap();
    content
        .operations
        .iter()
        .filter(|op| op.operator == "Tj")
        .filter_map(|op| op.operands.first())
        .filter_map(|o| o.as_str().ok())
        .map(|b| String::from_utf8_lossy(b).into_owned())
        .collect::<Vec<_>>()
        .join(" ")
}

#[test]
fn merge_pdfs_remaps_objects_and_preserves_page_order_and_sizes() {
    let a = build_pdf_with_pages(&["A1", "A2"], [0.0, 0.0, 612.0, 792.0]);
    let b = build_pdf_with_pages(&["B1", "B2", "B3"], [0.0, 0.0, 595.0, 842.0]);
    let merged = merge_pdfs(&[a, b]).expect("merge_pdfs should succeed");

    let info = inspect_bytes(&merged).unwrap();
    assert_eq!(info.page_count, 5);
    assert_eq!(page_text(&merged, 0), "A1");
    assert_eq!(page_text(&merged, 1), "A2");
    assert_eq!(page_text(&merged, 2), "B1");
    assert_eq!(page_text(&merged, 4), "B3");
    assert!((info.pages[0].width - 612.0).abs() < 0.01);
    assert!((info.pages[2].width - 595.0).abs() < 0.01);
}

#[test]
fn split_pdf_ranges_and_modes_work_in_parallel() {
    let pdf = build_pdf_with_pages(&["P1", "P2", "P3", "P4", "P5"], [0.0, 0.0, 612.0, 792.0]);

    let parts = split_pdf(
        &pdf,
        &[PageRange { start: 0, end: 1 }, PageRange { start: 3, end: 4 }],
    )
    .unwrap();
    assert_eq!(parts.len(), 2);
    assert_eq!(inspect_bytes(&parts[0]).unwrap().page_count, 2);
    assert_eq!(page_text(&parts[0], 1), "P2");
    assert_eq!(page_text(&parts[1], 0), "P4");

    let every2 = split_pdf_by_mode(&pdf, &SplitMode::EveryN { n: 2 }).unwrap();
    assert_eq!(every2.len(), 3);
    assert_eq!(inspect_bytes(&every2[2]).unwrap().page_count, 1);
    assert_eq!(page_text(&every2[2], 0), "P5");

    let odd_even = split_pdf_by_mode(&pdf, &SplitMode::OddEven).unwrap();
    assert_eq!(odd_even.len(), 2);
    assert_eq!(inspect_bytes(&odd_even[0]).unwrap().page_count, 3); // P1, P3, P5
    assert_eq!(page_text(&odd_even[0], 1), "P3");
    assert_eq!(inspect_bytes(&odd_even[1]).unwrap().page_count, 2); // P2, P4
    assert_eq!(page_text(&odd_even[1], 1), "P4");

    let singles = split_pdf_by_mode(&pdf, &SplitMode::SinglePages).unwrap();
    assert_eq!(singles.len(), 5);
    assert_eq!(page_text(&singles[2], 0), "P3");
}

#[test]
fn reorder_delete_duplicate_and_extract_pages() {
    let pdf = build_pdf_with_pages(&["P1", "P2", "P3", "P4"], [0.0, 0.0, 612.0, 792.0]);

    let reordered = reorder_pages(&pdf, &[3, 1, 0, 2]).unwrap();
    assert_eq!(page_text(&reordered, 0), "P4");
    assert_eq!(page_text(&reordered, 1), "P2");
    assert_eq!(page_text(&reordered, 2), "P1");
    assert_eq!(page_text(&reordered, 3), "P3");

    let deleted = delete_pages(&pdf, &[1, 3]).unwrap();
    assert_eq!(inspect_bytes(&deleted).unwrap().page_count, 2);
    assert_eq!(page_text(&deleted, 0), "P1");
    assert_eq!(page_text(&deleted, 1), "P3");

    assert!(delete_pages(&pdf, &[0, 1, 2, 3]).is_err());

    let duped = duplicate_pages(&pdf, &[1]).unwrap();
    assert_eq!(inspect_bytes(&duped).unwrap().page_count, 5);
    assert_eq!(page_text(&duped, 1), "P2");
    assert_eq!(page_text(&duped, 2), "P2");

    // Rotating the duplicated page should NOT rotate its original twin
    let rot_dup = rotate_pages(&duped, &[2], 90).unwrap();
    let info = inspect_bytes(&rot_dup).unwrap();
    assert_eq!(info.pages[1].rotation, 0);
    assert_eq!(info.pages[2].rotation, 90);

    let extracted = extract_pages(&pdf, &[2, 0]).unwrap();
    assert_eq!(inspect_bytes(&extracted).unwrap().page_count, 2);
    assert_eq!(page_text(&extracted, 0), "P3");
    assert_eq!(page_text(&extracted, 1), "P1");
}

#[test]
fn insert_blank_page_and_insert_from_external_pdf() {
    let base = build_pdf_with_pages(&["B1", "B2"], [0.0, 0.0, 612.0, 792.0]);
    let with_blank = insert_blank_page(&base, 1, 595.0, 842.0).unwrap();
    let info = inspect_bytes(&with_blank).unwrap();
    assert_eq!(info.page_count, 3);
    assert!((info.pages[1].width - 595.0).abs() < 0.01);
    assert!((info.pages[1].height - 842.0).abs() < 0.01);
    assert_eq!(page_text(&with_blank, 0), "B1");
    assert_eq!(page_text(&with_blank, 2), "B2");

    let ext = build_pdf_with_pages(&["E1", "E2"], [0.0, 0.0, 400.0, 600.0]);
    let inserted = insert_from_pdf(&base, &ext, Some(&[1]), 1).unwrap();
    let info2 = inspect_bytes(&inserted).unwrap();
    assert_eq!(info2.page_count, 3);
    assert_eq!(page_text(&inserted, 0), "B1");
    assert_eq!(page_text(&inserted, 1), "E2");
    assert_eq!(page_text(&inserted, 2), "B2");
}

#[test]
fn rotate_crop_and_set_page_boxes() {
    let pdf = build_pdf_with_pages(&["P1", "P2"], [0.0, 0.0, 600.0, 800.0]);

    let rot = rotate_pages(&pdf, &[0, 1], 90).unwrap();
    let rot2 = rotate_pages(&rot, &[1], 180).unwrap();
    let info = inspect_bytes(&rot2).unwrap();
    assert_eq!(info.pages[0].rotation, 90);
    assert_eq!(info.pages[1].rotation, 270);

    let cropped = crop_pages(&pdf, &[0], [20.0, 30.0, 40.0, 50.0]).unwrap();
    let cinfo = inspect_bytes(&cropped).unwrap();
    assert_eq!(cinfo.pages[0].crop_box, Some([20.0, 30.0, 560.0, 750.0]));
    assert_eq!(cinfo.pages[1].crop_box, None);

    let boxed = set_page_boxes(
        &pdf,
        &[1],
        Some([0.0, 0.0, 500.0, 700.0]),
        Some([10.0, 10.0, 490.0, 690.0]),
    )
    .unwrap();
    let binfo = inspect_bytes(&boxed).unwrap();
    assert_eq!(binfo.pages[1].media_box, [0.0, 0.0, 500.0, 700.0]);
    assert_eq!(binfo.pages[1].crop_box, Some([10.0, 10.0, 490.0, 690.0]));
}

#[test]
fn interleave_pdfs_supports_unequal_counts_and_duplex_reverse() {
    let a = build_pdf_with_pages(&["A1", "A2", "A3"], [0.0, 0.0, 612.0, 792.0]);
    let b = build_pdf_with_pages(&["B1", "B2"], [0.0, 0.0, 612.0, 792.0]);

    let normal = interleave_pdfs(&[a.clone(), b.clone()], false).expect("interleave should succeed");
    assert_eq!(inspect_bytes(&normal).unwrap().page_count, 5);
    assert_eq!(page_text(&normal, 0), "A1");
    assert_eq!(page_text(&normal, 1), "B1");
    assert_eq!(page_text(&normal, 2), "A2");
    assert_eq!(page_text(&normal, 3), "B2");
    assert_eq!(page_text(&normal, 4), "A3");

    let b3 = build_pdf_with_pages(&["B1", "B2", "B3"], [0.0, 0.0, 612.0, 792.0]);
    let duplex = interleave_pdfs(&[a, b3], true).expect("duplex interleave should succeed");
    assert_eq!(inspect_bytes(&duplex).unwrap().page_count, 6);
    assert_eq!(page_text(&duplex, 0), "A1");
    assert_eq!(page_text(&duplex, 1), "B3");
    assert_eq!(page_text(&duplex, 2), "A2");
    assert_eq!(page_text(&duplex, 3), "B2");
    assert_eq!(page_text(&duplex, 4), "A3");
    assert_eq!(page_text(&duplex, 5), "B1");
}
