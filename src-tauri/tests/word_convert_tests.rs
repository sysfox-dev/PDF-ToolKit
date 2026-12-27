use std::fs;

use pdf_toolkit_lib::pdf::word::{convert_word_path_to_pdf, detect_word_converters};
use uuid::Uuid;

#[test]
fn detect_word_converters_reports_all_three_engines() {
    let info = detect_word_converters();
    assert_eq!(info.details.len(), 3);
    let ids: Vec<&str> = info.details.iter().map(|d| d.id.as_str()).collect();
    assert!(ids.contains(&"word"));
    assert!(ids.contains(&"wps"));
    assert!(ids.contains(&"libreoffice"));
    if let Some(default) = &info.default_engine {
        assert!(info.available_engines.contains(default));
    }
}

#[test]
fn convert_word_path_rejects_unsupported_extension() {
    let dir = std::env::temp_dir().join(format!("pdftk-word-bad-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let txt_path = dir.join("note.txt");
    fs::write(&txt_path, b"hello").unwrap();

    let err = convert_word_path_to_pdf(&txt_path, None).unwrap_err();
    assert!(err.contains("不支持") || err.contains("txt"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn convert_rtf_to_pdf_end_to_end_when_local_engine_available() {
    let info = detect_word_converters();
    if info.available_engines.is_empty() {
        eprintln!("skipping real Word-to-PDF test: no local engine installed");
        return;
    }

    let dir = std::env::temp_dir().join(format!("pdftk-word-e2e-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let rtf_path = dir.join("sample.rtf");
    fs::write(
        &rtf_path,
        br"{\rtf1\ansi\deff0 {\fonttbl {\f0 Arial;}} \f0\fs24 Hello PDF-Toolkit Word to PDF test!}",
    )
    .unwrap();

    let result = convert_word_path_to_pdf(&rtf_path, Some("auto"))
        .expect("end-to-end Word/WPS/LibreOffice RTF->PDF conversion should succeed");
    assert!(result.pdf_bytes.starts_with(b"%PDF"));
    assert!(result.page_count >= 1);
    assert!(info.available_engines.contains(&result.engine_used));

    let _ = fs::remove_dir_all(&dir);
}
