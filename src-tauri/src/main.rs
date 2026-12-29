// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cleaner;
mod menu;

use cleaner::candidates::CandidateStore;
use cleaner::scan_job::ScanManager;

fn main() {
  tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .manage(CandidateStore::default())
    .manage(ScanManager::default())
    .menu(menu::build)
    .on_menu_event(menu::handle_event)
    .invoke_handler(tauri::generate_handler![
      cleaner::get_app_info,
      cleaner::get_drive_info,
      cleaner::get_scan_state,
      cleaner::get_scan_progress,
      cleaner::start_scan,
      cleaner::cancel_scan,
      cleaner::reveal_path,
      cleaner::open_recycle_bin,
      cleaner::export_text_file,
      cleaner::get_excluded_rules,
      cleaner::set_excluded_rules,
      cleaner::clean_rules,
      cleaner::clean_candidates,
      cleaner::clean_rule_tree_candidates,
      cleaner::clean_items,
      cleaner::llm_analyze,
      cleaner::llm_analyze_items,
      cleaner::cancel_llm_analyze,
      cleaner::llm_test,
      cleaner::llm_models,
      cleaner::ai_tree_children,
      cleaner::ai_rule_tree_children,
      cleaner::get_history,
      cleaner::clear_history,
      cleaner::relaunch_as_admin,
      cleaner::check_for_update,
      cleaner::get_update_state,
      cleaner::start_update_download,
      cleaner::install_update
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
