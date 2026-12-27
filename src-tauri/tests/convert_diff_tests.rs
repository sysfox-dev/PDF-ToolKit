use std::io::Cursor;

use image::{ImageFormat, RgbImage, RgbaImage};
use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, Stream};
use pdf_toolkit_lib::pdf::convert::{
    extract_markdown, extract_text, images_to_pdf, images_to_pdf_with_options, ImagesToPdfOptions,
};
use pdf_toolkit_lib::pdf::diff::diff_pdfs;
use pdf_toolkit_lib::pdf::inspect::inspect_bytes;

fn encode_rgb_image(w: u32, h: u32, format: ImageFormat) -> Vec<u8> {
    let img = RgbImage::from_fn(w, h, |x, y| {
        image::Rgb([((x * 3) % 255) as u8, ((y * 5) % 255) as u8, 180])
    });
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, format).unwrap();
    buf.into_inner()
}

fn encode_rgba_png(w: u32, h: u32) -> Vec<u8> {
    let img = RgbaImage::from_fn(w, h, |x, y| {
        let a = if (x + y) % 2 == 0 { 255 } else { 128 };
        image::Rgba([20, 120, 220, a])
    });
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png).unwrap();
    buf.into_inner()
}

fn build_structured_pdf(pages_content: &[Vec<(f32, f32, &str)>]) -> Vec<u8> {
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
    for page_lines in pages_content {
        let mut ops = vec![Operation::new("BT", vec![])];
        for &(y, size, text) in page_lines {
            ops.push(Operation::new("Tf", vec!["F1".into(), size.into()]));
            ops.push(Operation::new("Tm", vec![1.into(), 0.into(), 0.into(), 1.into(), 60.into(), y.into()]));
            ops.push(Operation::new("Tj", vec![Object::string_literal(text)]));
        }
        ops.push(Operation::new("ET", vec![]));
        let content_id = doc.add_object(Stream::new(dictionary! {}, Content { operations: ops }.encode().unwrap()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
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
            "Count" => pages_content.len() as i64,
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

#[test]
fn images_to_pdf_handles_png_jpeg_webp_and_page_size_options() {
    let png = encode_rgba_png(80, 60);
    let jpg = encode_rgb_image(120, 80, ImageFormat::Jpeg);
    let webp = encode_rgb_image(100, 140, ImageFormat::WebP);

    let fit_pdf = images_to_pdf(&[png.clone(), jpg.clone(), webp.clone()])
        .expect("images_to_pdf should convert PNG, JPEG, and WebP");
    let fit_info = inspect_bytes(&fit_pdf).unwrap();
    assert_eq!(fit_info.page_count, 3);
    assert!((fit_info.pages[0].width - 80.0).abs() < 0.1);
    assert!((fit_info.pages[1].width - 120.0).abs() < 0.1);
    assert!((fit_info.pages[2].height - 140.0).abs() < 0.1);

    let a4_pdf = images_to_pdf_with_options(
        &[jpg, webp],
        &ImagesToPdfOptions {
            page_size: "a4".to_string(),
            margin: 36.0,
            orientation: "auto".to_string(),
            jpeg_quality: None,
        },
    )
    .expect("A4 auto-orientation should succeed");
    let a4_info = inspect_bytes(&a4_pdf).unwrap();
    assert_eq!(a4_info.page_count, 2);
    // First image is 120x80 (landscape) -> landscape A4 (841.89 x 595.28)
    assert!(a4_info.pages[0].width > a4_info.pages[0].height);
    // Second image is 100x140 (portrait) -> portrait A4 (595.28 x 841.89)
    assert!(a4_info.pages[1].height > a4_info.pages[1].width);

    let letter_pdf = images_to_pdf_with_options(
        &[png],
        &ImagesToPdfOptions {
            page_size: "letter".to_string(),
            margin: 24.0,
            orientation: "portrait".to_string(),
            jpeg_quality: None,
        },
    )
    .unwrap();
    let linfo = inspect_bytes(&letter_pdf).unwrap();
    assert!((linfo.pages[0].width - 612.0).abs() < 0.1);
    assert!((linfo.pages[0].height - 792.0).abs() < 0.1);
}

#[test]
fn extract_text_and_markdown_preserve_headings_and_order() {
    let pdf = build_structured_pdf(&[
        vec![
            (720.0, 24.0, "Annual Report"),
            (680.0, 16.0, "Executive Summary"),
            (650.0, 11.0, "Revenue grew by 25 percent."),
            (630.0, 11.0, "* Strong enterprise adoption"),
        ],
        vec![(700.0, 11.0, "Second page body line.")],
    ]);

    let text = extract_text(&pdf, None).unwrap();
    assert!(text.contains("--- Page 1 ---"));
    assert!(text.contains("Annual Report"));
    assert!(text.contains("Revenue grew by 25 percent."));
    assert!(text.contains("--- Page 2 ---"));
    assert!(text.contains("Second page body line."));

    let only_p2 = extract_text(&pdf, Some(&[1])).unwrap();
    assert!(!only_p2.contains("Annual Report"));
    assert!(only_p2.contains("Second page body line."));

    let md = extract_markdown(&pdf, None).unwrap();
    assert!(md.contains("# Annual Report"), "got md:\n{md}");
    assert!(md.contains("### Executive Summary"), "got md:\n{md}");
    assert!(md.contains("- Strong enterprise adoption"), "got md:\n{md}");
}

#[test]
fn diff_pdfs_computes_page_statuses_lines_and_word_diffs() {
    let left = build_structured_pdf(&[
        vec![(700.0, 12.0, "Same header line"), (680.0, 12.0, "Total due: $100")],
        vec![(700.0, 12.0, "Unchanged page two")],
    ]);
    let right = build_structured_pdf(&[
        vec![(700.0, 12.0, "Same header line"), (680.0, 12.0, "Total due: $250")],
        vec![(700.0, 12.0, "Unchanged page two")],
        vec![(700.0, 12.0, "Brand new appendix page")],
    ]);

    let diff = diff_pdfs(&left, &right).expect("diff_pdfs should succeed");
    assert_eq!(diff.left_page_count, 2);
    assert_eq!(diff.right_page_count, 3);
    assert_eq!(diff.changed_pages, 2);

    assert_eq!(diff.pages[0].status, "modified");
    assert_eq!(diff.pages[0].removed_lines, vec!["Total due: $100"]);
    assert_eq!(diff.pages[0].added_lines, vec!["Total due: $250"]);
    assert!(!diff.pages[0].word_diffs.is_empty());
    let wd = &diff.pages[0].word_diffs[0];
    assert!(wd.iter().any(|t| t.tag == "removed" && t.text == "$100"));
    assert!(wd.iter().any(|t| t.tag == "added" && t.text == "$250"));

    assert_eq!(diff.pages[1].status, "identical");
    assert_eq!(diff.pages[2].status, "added");
    assert_eq!(diff.pages[2].added_lines, vec!["Brand new appendix page"]);
}
