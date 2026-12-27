use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use pdf_toolkit_lib::pdf::inspect::inspect_bytes;
use pdf_toolkit_lib::pdf::redact::{apply_redactions_with_report, RedactionRegion};
use pdf_toolkit_lib::pdf::watermark::{
    apply_bates, apply_header_footer, apply_watermark, BatesConfig, HeaderFooterConfig,
    WatermarkConfig,
};

fn build_text_pdf() -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let res_id = doc.add_object(dictionary! {
        "Font" => dictionary! { "F1" => font_id },
    });

    let mut kids = Vec::new();
    for page_idx in 0..2 {
        let ops = vec![
            Operation::new("BT", vec![]),
            Operation::new("Tf", vec!["F1".into(), 14.into()]),
            Operation::new("Tm", vec![1.into(), 0.into(), 0.into(), 1.into(), 50.into(), 700.into()]),
            Operation::new(
                "Tj",
                vec![Object::string_literal(format!("SECRET-SSN-P{}-999-88-7777", page_idx + 1))],
            ),
            Operation::new("Tm", vec![1.into(), 0.into(), 0.into(), 1.into(), 50.into(), 400.into()]),
            Operation::new(
                "TJ",
                vec![Object::Array(vec![
                    Object::string_literal("KeepThis"),
                    Object::Integer(-10000), // shifts right significantly
                    Object::string_literal(format!("PurgeThis-P{}", page_idx + 1)),
                ])],
            ),
            Operation::new("Tm", vec![1.into(), 0.into(), 0.into(), 1.into(), 50.into(), 150.into()]),
            Operation::new(
                "Tj",
                vec![Object::string_literal(format!("Public Line Page {}", page_idx + 1))],
            ),
            Operation::new("ET", vec![]),
        ];
        let content = Content { operations: ops }.encode().unwrap();
        let content_id = doc.add_object(Stream::new(dictionary! {}, content));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            "Resources" => res_id,
            "Contents" => content_id,
        });
        kids.push(page_id.into());
    }

    doc.set_object(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => 2,
        },
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    let mut out = Vec::new();
    doc.save_to(&mut out).unwrap();
    out
}

fn decoded_page_content(bytes: &[u8], page_index: usize) -> String {
    let doc = Document::load_mem(bytes).unwrap();
    let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let raw = doc.get_page_content(pages[page_index]).unwrap();
    String::from_utf8_lossy(&raw).into_owned()
}

#[test]
fn watermark_applies_extgstate_alpha_center_and_tile() {
    let pdf = build_text_pdf();

    let centered = apply_watermark(
        &pdf,
        &WatermarkConfig {
            text: "CONFIDENTIAL".to_string(),
            opacity: 0.3,
            font_size: 48.0,
            rotation: 45.0,
            color: "#DC2626".to_string(),
            position: "center".to_string(),
            page_range: None,
            layer: Some("over".to_string()),
        },
    )
    .expect("center watermark should succeed");

    let text = decoded_page_content(&centered, 0);
    assert!(text.contains("CONFIDENTIAL"));
    assert!(text.contains(" gs"));
    assert_eq!(inspect_bytes(&centered).unwrap().page_count, 2);

    let tiled = apply_watermark(
        &pdf,
        &WatermarkConfig {
            text: "DRAFT".to_string(),
            opacity: 0.2,
            font_size: 32.0,
            rotation: -30.0,
            color: "#2563EB".to_string(),
            position: "tile".to_string(),
            page_range: Some("2".to_string()),
            layer: Some("under".to_string()),
        },
    )
    .expect("tiled watermark should succeed");

    let p1 = decoded_page_content(&tiled, 0);
    let p2 = decoded_page_content(&tiled, 1);
    assert!(!p1.contains("DRAFT"), "page 1 excluded by range");
    assert!(p2.matches("DRAFT").count() >= 4, "tiled page 2 should repeat DRAFT");
}

#[test]
fn header_footer_and_bates_numbering_substitute_tokens() {
    let pdf = build_text_pdf();

    let with_hf = apply_header_footer(
        &pdf,
        &HeaderFooterConfig {
            header_left: "ACME Corp".to_string(),
            header_center: String::new(),
            header_right: "Date: {date}".to_string(),
            footer_left: String::new(),
            footer_center: "Page {page} of {total}".to_string(),
            footer_right: String::new(),
            font_size: 10.0,
            margin: 24.0,
            color: "#334155".to_string(),
            page_range: None,
            start_number: Some(1),
        },
    )
    .expect("apply_header_footer should succeed");

    let p1 = decoded_page_content(&with_hf, 0);
    let p2 = decoded_page_content(&with_hf, 1);
    assert!(p1.contains("ACME Corp"));
    assert!(p1.contains("Page 1 of 2"));
    assert!(p2.contains("Page 2 of 2"));
    assert!(!p1.contains("{date}"));

    let with_bates = apply_bates(
        &pdf,
        &BatesConfig {
            prefix: "CASE-".to_string(),
            suffix: "-A".to_string(),
            start_number: 42,
            digits: 6,
            position: "bottom-right".to_string(),
            font_size: 10.0,
            color: "#000000".to_string(),
            margin: 24.0,
            page_range: None,
        },
    )
    .expect("apply_bates should succeed");

    assert!(decoded_page_content(&with_bates, 0).contains("CASE-000042-A"));
    assert!(decoded_page_content(&with_bates, 1).contains("CASE-000043-A"));
}

#[test]
fn permanent_redaction_strips_text_operators_and_raw_bytes_while_keeping_unredacted_text() {
    let pdf = build_text_pdf();

    // Page height = 800, width = 600.
    // Top-left normalized coords:
    // "SECRET-SSN-999-88-7777" is at y_pdf = 700 => y_top = (800 - 700)/800 = 0.125
    // "PurgeThis" is at y_pdf = 400 => y_top = 0.50, shifted right past x ~ 220pt (norm ~0.37)
    let regions = vec![
        RedactionRegion {
            page_index: 0,
            x: 0.05,
            y: 0.09,
            width: 0.55,
            height: 0.06,
            fill_color: Some("#000000".to_string()),
            overlay_text: Some("REDACTED".to_string()),
        },
        RedactionRegion {
            page_index: 0,
            x: 0.35,
            y: 0.46,
            width: 0.45,
            height: 0.07,
            fill_color: Some("#000000".to_string()),
            overlay_text: None,
        },
    ];

    let (redacted, report) =
        apply_redactions_with_report(&pdf, &regions).expect("apply_redactions should succeed");

    assert_eq!(report.regions_applied, 2);
    assert!(report.text_ops_removed >= 2);

    // Verify purged text does NOT appear anywhere in decoded content OR raw PDF file bytes!
    let p1 = decoded_page_content(&redacted, 0);
    assert!(!p1.contains("SECRET-SSN-P1-999-88-7777"));
    assert!(!p1.contains("PurgeThis-P1"));
    assert!(
        !redacted
            .windows(b"SECRET-SSN-P1-999-88-7777".len())
            .any(|w| w == b"SECRET-SSN-P1-999-88-7777"),
        "raw PDF bytes must not retain redacted page-1 SSN"
    );
    assert!(
        !redacted
            .windows(b"PurgeThis-P1".len())
            .any(|w| w == b"PurgeThis-P1"),
        "raw PDF bytes must not retain redacted TJ chunk on page 1"
    );

    // Unredacted text on the same page (including unredacted TJ chunk) must remain intact
    assert!(p1.contains("KeepThis"));
    assert!(p1.contains("Public Line Page 1"));
    assert!(p1.contains("REDACTED"));

    // Page 2 must remain untouched
    let p2 = decoded_page_content(&redacted, 1);
    assert!(p2.contains("SECRET-SSN-P2-999-88-7777"));
}

fn build_cropped_pdf(crop_box: [f32; 4]) -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let res_id = doc.add_object(dictionary! {
        "Font" => dictionary! { "F1" => font_id },
    });
    let ops = vec![
        Operation::new("BT", vec![]),
        Operation::new("Tf", vec!["F1".into(), 12.into()]),
        Operation::new("Tm", vec![1.into(), 0.into(), 0.into(), 1.into(), 120.into(), 650.into()]),
        Operation::new("Tj", vec![Object::string_literal("CROP-SECRET-LINE")]),
        Operation::new("ET", vec![]),
    ];
    let content = Content { operations: ops }.encode().unwrap();
    let content_id = doc.add_object(Stream::new(dictionary! {}, content));
    let page_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
        "CropBox" => crop_box.iter().map(|&v| Object::Real(v)).collect::<Vec<_>>(),
        "Resources" => res_id,
        "Contents" => content_id,
    });
    doc.set_object(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => vec![page_id.into()],
            "Count" => 1,
        },
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    let mut out = Vec::new();
    doc.save_to(&mut out).unwrap();
    out
}

fn page_operations(bytes: &[u8], page_index: usize) -> Vec<lopdf::content::Operation> {
    let doc = Document::load_mem(bytes).unwrap();
    let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
    let raw = doc.get_page_content(pages[page_index]).unwrap();
    Content::decode(&raw).unwrap().operations
}

fn op_num(op: &lopdf::content::Operation, idx: usize) -> f64 {
    match &op.operands[idx] {
        Object::Real(v) => *v as f64,
        Object::Integer(v) => *v as f64,
        other => panic!("expected numeric operand, got {other:?}"),
    }
}

fn find_tj_tm_for(ops: &[lopdf::content::Operation], needle: &str) -> (f64, f64) {
    let mut last_tm = None;
    for op in ops {
        match op.operator.as_str() {
            "Tm" if op.operands.len() == 6 => {
                last_tm = Some((op_num(op, 4), op_num(op, 5)));
            }
            "Tj" => {
                if let Some(Object::String(b, _)) = op.operands.first() {
                    if String::from_utf8_lossy(b).contains(needle) {
                        return last_tm.expect("Tj should be preceded by Tm");
                    }
                }
            }
            _ => {}
        }
    }
    panic!("text '{needle}' not found in page operations");
}

#[test]
fn cropped_page_positions_watermark_header_footer_bates_and_redaction_inside_crop_box() {
    // MediaBox = [0, 0, 600, 800], CropBox = [80, 100, 520, 700] (440x600 visible area)
    let crop = [80.0f32, 100.0, 520.0, 700.0];
    let pdf = build_cropped_pdf(crop);
    let [llx, lly, urx, ury] = [80.0, 100.0, 520.0, 700.0];

    // Watermark at top-left/bottom-right/center should center inside CropBox
    let wm = apply_watermark(
        &pdf,
        &WatermarkConfig {
            text: "WM".to_string(),
            opacity: 0.4,
            font_size: 20.0,
            rotation: 0.0,
            color: "#000000".to_string(),
            position: "center".to_string(),
            page_range: None,
            layer: Some("over".to_string()),
        },
    )
    .unwrap();
    let (wx, wy) = find_tj_tm_for(&page_operations(&wm, 0), "WM");
    assert!(wx > llx && wx < urx && wy > lly && wy < ury, "watermark ({wx}, {wy}) outside cropbox");
    // Crop center is (300, 400); uncropped center would be (300, 400), so check asymmetric crop below too.

    // Header / Footer inside asymmetric CropBox [100, 140, 560, 680]
    let asym = build_cropped_pdf([100.0, 140.0, 560.0, 680.0]);
    let [ax0, ay0, ax1, ay1] = [100.0, 140.0, 560.0, 680.0];

    let wm_asym = apply_watermark(
        &asym,
        &WatermarkConfig {
            text: "MARK".to_string(),
            opacity: 0.3,
            font_size: 24.0,
            rotation: 0.0,
            color: "#111111".to_string(),
            position: "center".to_string(),
            page_range: None,
            layer: None,
        },
    )
    .unwrap();
    let (wax, way) = find_tj_tm_for(&page_operations(&wm_asym, 0), "MARK");
    // Expected center around (330, 410), not (300, 400)
    assert!(wax > ax0 && wax < ax1 && way > ay0 && way < ay1);
    assert!((wax - 330.0).abs() < 40.0 && (way - 410.0).abs() < 20.0, "unexpected center ({wax}, {way})");

    let hf = apply_header_footer(
        &asym,
        &HeaderFooterConfig {
            header_left: "HDR".to_string(),
            header_center: String::new(),
            header_right: "HR".to_string(),
            footer_left: "FTR".to_string(),
            footer_center: String::new(),
            footer_right: "FR".to_string(),
            font_size: 10.0,
            margin: 20.0,
            color: "#000000".to_string(),
            page_range: None,
            start_number: Some(1),
        },
    )
    .unwrap();
    let hf_ops = page_operations(&hf, 0);
    let (hlx, hly) = find_tj_tm_for(&hf_ops, "HDR");
    let (hrx, hry) = find_tj_tm_for(&hf_ops, "HR");
    let (flx, fly) = find_tj_tm_for(&hf_ops, "FTR");
    let (frx, fry) = find_tj_tm_for(&hf_ops, "FR");
    assert!((hlx - (ax0 + 20.0)).abs() < 0.5 && (hly - (ay1 - 20.0 - 8.0)).abs() < 0.5);
    assert!(hrx > ax0 && hrx < ax1 - 20.0 && (hry - hly).abs() < 0.5);
    assert!((flx - (ax0 + 20.0)).abs() < 0.5 && (fly - (ay0 + 20.0)).abs() < 0.5);
    assert!(frx > ax0 && frx < ax1 - 20.0 && (fry - fly).abs() < 0.5);

    let bates = apply_bates(
        &asym,
        &BatesConfig {
            prefix: "B-".to_string(),
            suffix: String::new(),
            start_number: 1,
            digits: 4,
            position: "bottom-right".to_string(),
            font_size: 10.0,
            color: "#000000".to_string(),
            margin: 18.0,
            page_range: None,
        },
    )
    .unwrap();
    let (bx, by) = find_tj_tm_for(&page_operations(&bates, 0), "B-0001");
    assert!(bx > ax0 && bx < ax1 - 18.0 && (by - (ay0 + 18.0)).abs() < 0.5);

    // Bottom redaction box on cropped page (normalized y=0.85..0.95) must land inside CropBox [ay0, ay1]
    let (redacted, report) = apply_redactions_with_report(
        &asym,
        &[RedactionRegion {
            page_index: 0,
            x: 0.1,
            y: 0.85,
            width: 0.8,
            height: 0.1,
            fill_color: Some("#000000".to_string()),
            overlay_text: Some("REDACTED".to_string()),
        }],
    )
    .unwrap();
    assert_eq!(report.regions_applied, 1);
    let r_ops = page_operations(&redacted, 0);
    let rect_op = r_ops.iter().find(|op| op.operator == "re").expect("redaction rect op");
    let (rx, ry, rw, rh) = (op_num(rect_op, 0), op_num(rect_op, 1), op_num(rect_op, 2), op_num(rect_op, 3));
    let pw = ax1 - ax0;
    let ph = ay1 - ay0;
    assert!((rx - (ax0 + 0.1 * pw)).abs() < 0.5);
    assert!((rw - 0.8 * pw).abs() < 0.5);
    assert!((ry - (ay1 - 0.95 * ph)).abs() < 0.5);
    assert!((rh - 0.1 * ph).abs() < 0.5);
    assert!(ry >= ay0 && ry + rh <= ay1, "redaction rect outside cropbox");

    let (tx, ty) = find_tj_tm_for(&r_ops, "REDACTED");
    assert!(tx >= rx && tx <= rx + rw && ty >= ry && ty <= ry + rh, "REDACTED label ({tx}, {ty}) outside rect");
}

#[test]
fn crop_box_intersected_with_media_box_and_degenerate_fallback() {
    // CropBox extends past MediaBox -> clamped to MediaBox [0, 0, 600, 800]
    let oversized = build_cropped_pdf([-50.0, -50.0, 700.0, 900.0]);
    let hf_over = apply_header_footer(
        &oversized,
        &HeaderFooterConfig {
            header_left: "TOP".to_string(),
            header_center: String::new(),
            header_right: String::new(),
            footer_left: "BOT".to_string(),
            footer_center: String::new(),
            footer_right: String::new(),
            font_size: 10.0,
            margin: 20.0,
            color: "#000000".to_string(),
            page_range: None,
            start_number: Some(1),
        },
    )
    .unwrap();
    let ops_over = page_operations(&hf_over, 0);
    let (tx, ty) = find_tj_tm_for(&ops_over, "TOP");
    let (bx, by) = find_tj_tm_for(&ops_over, "BOT");
    assert!((tx - 20.0).abs() < 0.5 && (ty - (800.0 - 20.0 - 8.0)).abs() < 0.5);
    assert!((bx - 20.0).abs() < 0.5 && (by - 20.0).abs() < 0.5);

    // Disjoint CropBox -> falls back to MediaBox [0, 0, 600, 800]
    let disjoint = build_cropped_pdf([700.0, 900.0, 800.0, 1000.0]);
    let hf_dis = apply_header_footer(
        &disjoint,
        &HeaderFooterConfig {
            header_left: "FALL".to_string(),
            header_center: String::new(),
            header_right: String::new(),
            footer_left: String::new(),
            footer_center: String::new(),
            footer_right: String::new(),
            font_size: 10.0,
            margin: 20.0,
            color: "#000000".to_string(),
            page_range: None,
            start_number: Some(1),
        },
    )
    .unwrap();
    let (fx, fy) = find_tj_tm_for(&page_operations(&hf_dis, 0), "FALL");
    assert!((fx - 20.0).abs() < 0.5 && (fy - (800.0 - 20.0 - 8.0)).abs() < 0.5);
}
