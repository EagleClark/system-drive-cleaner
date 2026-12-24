// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cleaner;
mod menu;

use cleaner::candidates::CandidateStore;

fn main() {
  tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .manage(CandidateStore::default())
    .manage(cleaner::ScanCancel::default())
    .menu(menu::build)
    .on_menu_event(menu::handle_event)
    .invoke_handler(tauri::generate_handler![
      cleaner::get_app_info,
      cleaner::get_drive_info,
      cleaner::begin_scan,
      cleaner::cancel_scan,
      cleaner::scan_cleanup,
      cleaner::scan_ai_candidates,
      cleaner::reveal_path,
      cleaner::clean_rules,
      cleaner::clean_candidates,
      cleaner::llm_analyze,
      cleaner::llm_test,
      cleaner::get_history,
      cleaner::clear_history,
      cleaner::relaunch_as_admin
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
