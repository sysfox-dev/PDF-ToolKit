use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Document, Object, Stream};
use pdf_toolkit_lib::pdf::inspect::inspect_bytes;
use pdf_toolkit_lib::pdf::security::{
    decrypt_pdf, encrypt_pdf, sanitize_pdf, sanitize_pdf_with_options, SanitizeOptions,
    SecurityOptions,
};

fn build_doc_with_metadata_js_and_annots() -> Vec<u8> {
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

    let content = Content {
        operations: vec![
            Operation::new("BT", vec![]),
            Operation::new("Tf", vec!["F1".into(), 12.into()]),
            Operation::new("Td", vec![72.into(), 720.into()]),
            Operation::new("Tj", vec![Object::string_literal("Confidential Secret Text")]),
            Operation::new("ET", vec![]),
        ],
    };
    let content_id = doc.add_object(Stream::new(dictionary! {}, content.encode().unwrap()));

    let annot_id = doc.add_object(dictionary! {
        "Type" => "Annot",
        "Subtype" => "Text",
        "Rect" => vec![100.into(), 100.into(), 120.into(), 120.into()],
        "Contents" => Object::string_literal("Internal review note"),
    });

    let page_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
        "Resources" => res_id,
        "Contents" => content_id,
        "Annots" => vec![annot_id.into()],
        "AA" => dictionary! {
            "O" => dictionary! { "S" => "JavaScript", "JS" => Object::string_literal("app.alert(1);") },
        },
    });

    doc.set_object(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => vec![page_id.into()],
            "Count" => 1,
        },
    );

    let xmp_id = doc.add_object(Stream::new(
        dictionary! {
            "Type" => "Metadata",
            "Subtype" => "XML",
        },
        b"<x:xmpmeta>Author Secret</x:xmpmeta>".to_vec(),
    ));
    let js_tree_id = doc.add_object(dictionary! {
        "Names" => vec![
            Object::string_literal("Init"),
            dictionary! { "S" => "JavaScript", "JS" => Object::string_literal("console.log('hi');") }.into(),
        ],
    });
    let names_id = doc.add_object(dictionary! {
        "JavaScript" => js_tree_id,
    });
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
        "Metadata" => xmp_id,
        "Names" => names_id,
        "OpenAction" => dictionary! { "S" => "JavaScript", "JS" => Object::string_literal("app.alert('open');") },
    });
    doc.trailer.set("Root", catalog_id);

    let info_id = doc.add_object(dictionary! {
        "Title" => Object::string_literal("Top Secret"),
        "Author" => Object::string_literal("Agent X"),
    });
    doc.trailer.set("Info", Object::Reference(info_id));

    let mut out = Vec::new();
    doc.save_to(&mut out).unwrap();
    out
}

#[test]
fn encrypt_and_decrypt_round_trip_with_user_and_owner_passwords() {
    let original = build_doc_with_metadata_js_and_annots();
    let opts = SecurityOptions {
        user_password: Some("user-123".to_string()),
        owner_password: Some("owner-999".to_string()),
        allow_print: true,
        allow_copy: false,
        allow_modify: false,
        allow_annotate: true,
    };

    let encrypted = encrypt_pdf(&original, &opts).expect("encrypt_pdf should succeed");

    // Verify encrypted flag and /Encrypt dictionary fields (V=2, R=3, RC4-128)
    let enc_info = inspect_bytes(&encrypted).expect("inspect should report encrypted status");
    assert!(enc_info.encrypted);
    assert!(!encrypted
        .windows(b"Confidential Secret Text".len())
        .any(|w| w == b"Confidential Secret Text"));

    let enc_doc = Document::load_mem(&encrypted).unwrap();
    let enc_dict = enc_doc.get_encrypted().unwrap();
    assert_eq!(enc_dict.get(b"V").unwrap().as_i64().unwrap(), 2);
    assert_eq!(enc_dict.get(b"R").unwrap().as_i64().unwrap(), 3);
    assert_eq!(enc_dict.get(b"Length").unwrap().as_i64().unwrap(), 128);

    // Check permission flags: print (bit 3) = 1, copy (bit 5) = 0, modify (bit 4) = 0, annotate (bit 6) = 1
    let p = enc_dict.get(b"P").unwrap().as_i64().unwrap() as i32 as u32;
    assert_ne!(p & (1 << 2), 0, "allow_print bit should be set");
    assert_eq!(p & (1 << 3), 0, "allow_modify bit should be clear");
    assert_eq!(p & (1 << 4), 0, "allow_copy bit should be clear");
    assert_ne!(p & (1 << 5), 0, "allow_annotate bit should be set");

    // Wrong password must fail
    assert!(decrypt_pdf(&encrypted, "wrong-password").is_err());

    // Decrypt with user password succeeds and restores plaintext + metadata
    let decrypted_user =
        decrypt_pdf(&encrypted, "user-123").expect("user password should decrypt cleanly");
    let dec_info = inspect_bytes(&decrypted_user).unwrap();
    assert!(!dec_info.encrypted);
    assert_eq!(dec_info.page_count, 1);
    assert_eq!(dec_info.title.as_deref(), Some("Top Secret"));
    let dec_doc = Document::load_mem(&decrypted_user).unwrap();
    let pid = *dec_doc.get_pages().values().next().unwrap();
    let raw_content = dec_doc.get_page_content(pid).unwrap();
    assert!(String::from_utf8_lossy(&raw_content).contains("Confidential Secret Text"));

    // Decrypt with owner password also succeeds
    let decrypted_owner =
        decrypt_pdf(&encrypted, "owner-999").expect("owner password should decrypt cleanly");
    assert!(!inspect_bytes(&decrypted_owner).unwrap().encrypted);
}

#[test]
fn sanitize_strips_info_xmp_actions_javascript_and_optional_annots() {
    let original = build_doc_with_metadata_js_and_annots();

    // Default sanitize preserves annotations while stripping /Info, XMP, actions, JS
    let default_clean = sanitize_pdf(&original).expect("sanitize_pdf should succeed");
    let info = inspect_bytes(&default_clean).unwrap();
    assert_eq!(info.title, None);
    assert_eq!(info.author, None);

    let doc = Document::load_mem(&default_clean).unwrap();
    let cat = doc.catalog().unwrap();
    assert!(!cat.has(b"Metadata"));
    assert!(!cat.has(b"OpenAction"));
    let pid = *doc.get_pages().values().next().unwrap();
    let page_dict = doc.get_dictionary(pid).unwrap();
    assert!(!page_dict.has(b"AA"));
    assert!(page_dict.has(b"Annots"), "default sanitize preserves /Annots");

    // Full sanitize with strip_annotations = true
    let opts = SanitizeOptions {
        strip_info: true,
        strip_xmp: true,
        strip_annotations: true,
        strip_javascript: true,
        strip_actions: true,
    };
    let (full_clean, report) = sanitize_pdf_with_options(&original, &opts).unwrap();
    assert!(report.removed_info);
    assert!(report.removed_xmp_streams >= 1);
    assert!(report.removed_actions >= 1);
    assert!(report.removed_javascript >= 1);
    assert_eq!(report.removed_annotations, 1);

    let doc2 = Document::load_mem(&full_clean).unwrap();
    let pid2 = *doc2.get_pages().values().next().unwrap();
    assert!(!doc2.get_dictionary(pid2).unwrap().has(b"Annots"));
}
