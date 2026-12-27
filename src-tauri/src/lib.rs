pub mod commands;
pub mod http;
pub mod pdf;
pub mod updater;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    updater::cleanup_old_exe();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::inspect_pdf,
            commands::read_metadata,
            commands::write_metadata,
            commands::read_outlines,
            commands::write_outlines,
            commands::merge_pdfs,
            commands::split_pdf,
            commands::split_pdf_by_mode,
            commands::reorder_pages,
            commands::rotate_pages,
            commands::delete_pages,
            commands::duplicate_pages,
            commands::extract_pages,
            commands::insert_blank_page,
            commands::insert_from_pdf,
            commands::crop_pages,
            commands::optimize_pdf,
            commands::encrypt_pdf,
            commands::decrypt_pdf,
            commands::sanitize_pdf,
            commands::sanitize_pdf_with_options,
            commands::apply_watermark,
            commands::apply_header_footer,
            commands::apply_bates,
            commands::apply_redactions,
            commands::apply_redactions_with_report,
            commands::images_to_pdf,
            commands::images_to_pdf_with_options,
            commands::extract_text,
            commands::extract_markdown,
            commands::extract_pages_structured,
            commands::diff_pdfs,
            commands::detect_word_converters,
            commands::word_file_to_pdf,
            commands::word_bytes_to_pdf,
            commands::detect_office_converters,
            commands::office_file_to_pdf,
            commands::office_bytes_to_pdf,
            commands::stitch_images_vertical,
            commands::save_files_to_dir,
            commands::interleave_pdfs,
            commands::get_update_settings,
            commands::save_update_settings,
            commands::check_app_update,
            commands::download_app_update,
            commands::install_app_update_and_restart,
            commands::open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PDF-Toolkit desktop application");
}
