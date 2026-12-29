pub mod candidates;
pub mod clean;
pub mod exclusions;
pub mod history;
pub mod llm;
pub mod platform;
pub mod rules;
pub mod scan;
pub mod scan_job;
pub mod types;
pub mod updater;

use candidates::CandidateStore;
use scan_job::{ScanManager, ScanMode};
use std::path::Path;
use tauri::{AppHandle, Manager, State};
use types::{
  AiCandidate, AiTreeChildren, AppInfo, CleanResult, DriveInfo, HistoryEntry, LlmAnalyzeResult,
  LlmConfig, ScanStateSnapshot,
};

fn history_mode(result: &CleanResult) -> String {
  let mut modes: Vec<&str> = result.items.iter().map(|item| item.mode.as_str()).collect();
  modes.sort_unstable();
  modes.dedup();

  match modes.as_slice() {
    [] => "none".into(),
    [mode] => (*mode).into(),
    _ => "mixed".into(),
  }
}

fn record_history(source: &str, result: &mut CleanResult) {
  match history::append_entry(source, &history_mode(result), result) {
    Ok(id) => result.history_id = id,
    Err(error) => result
      .messages
      .push(format!("清理已完成，但清理记录保存失败：{error}")),
  }
}

fn merge_clean_results(results: Vec<CleanResult>) -> CleanResult {
  let mut merged = CleanResult {
    bytes: 0,
    file_count: 0,
    failed_count: 0,
    messages: Vec::new(),
    items: Vec::new(),
    history_id: 0,
  };

  for mut result in results {
    merged.bytes = merged.bytes.saturating_add(result.bytes);
    merged.file_count = merged.file_count.saturating_add(result.file_count);
    merged.failed_count = merged.failed_count.saturating_add(result.failed_count);
    merged.messages.append(&mut result.messages);
    merged.items.append(&mut result.items);
  }

  merged
}

fn removed_candidate_ids(result: &CleanResult) -> Vec<String> {
  result
    .items
    .iter()
    .filter(|item| !item.remaining)
    .map(|item| item.id.clone())
    .collect()
}

#[tauri::command]
pub fn get_app_info() -> AppInfo {
  AppInfo {
    name: "C: 删删乐".into(),
    version: env!("CARGO_PKG_VERSION").into(),
    description: "C: PurgePop — Windows C 盘分级清理与 LLM 辅助研判工具".into(),
    repository: "https://github.com/EagleClark/system-drive-cleaner".into(),
    is_admin: platform::is_user_admin(),
    session_id: platform::session_id().into(),
  }
}

#[tauri::command]
pub fn get_drive_info() -> Result<DriveInfo, String> {
  platform::get_drive_info()
}

#[tauri::command]
pub fn get_scan_state(manager: State<'_, ScanManager>) -> ScanStateSnapshot {
  manager.snapshot()
}

#[tauri::command]
pub fn get_scan_progress(manager: State<'_, ScanManager>) -> ScanStateSnapshot {
  manager.snapshot_progress()
}

#[tauri::command]
pub fn start_scan(
  app: AppHandle,
  manager: State<'_, ScanManager>,
  mode: Option<String>,
  large_file_min_bytes: Option<u64>,
) -> Result<ScanStateSnapshot, String> {
  let mode = ScanMode::parse(mode)?;
  let large_file_min_bytes = candidates::normalize_large_file_threshold(large_file_min_bytes)?;
  Ok(manager.start(app, mode, large_file_min_bytes))
}

#[tauri::command]
pub fn cancel_scan(manager: State<'_, ScanManager>) {
  manager.cancel();
}

#[tauri::command]
pub async fn clean_rules(
  manager: State<'_, ScanManager>,
  rule_ids: Vec<String>,
  permanent: bool,
) -> Result<CleanResult, String> {
  let manager = manager.inner().clone();

  tauri::async_runtime::spawn_blocking(move || {
    let mut result = clean::clean_rules(&rule_ids, permanent)?;
    record_history("rules", &mut result);
    manager.apply_rule_clean_result(&result);
    Ok::<CleanResult, String>(result)
  })
  .await
  .map_err(|error| format!("清理任务失败：{error}"))?
}

#[tauri::command]
pub async fn clean_candidates(
  app: AppHandle,
  candidate_ids: Vec<String>,
  permanent: bool,
) -> Result<CleanResult, String> {
  let task_app = app.clone();

  tauri::async_runtime::spawn_blocking(move || {
    let store = task_app.state::<CandidateStore>();
    let manager = task_app.state::<ScanManager>().inner().clone();
    let mut result = candidates::clean_candidates(&store, &candidate_ids, permanent)?;
    record_history("ai", &mut result);
    manager.remove_candidates(&removed_candidate_ids(&result));
    Ok::<CleanResult, String>(result)
  })
  .await
  .map_err(|error| format!("清理任务失败：{error}"))?
}

#[tauri::command]
pub async fn clean_rule_tree_candidates(
  app: AppHandle,
  candidate_ids: Vec<String>,
  permanent: bool,
) -> Result<CleanResult, String> {
  let task_app = app.clone();

  tauri::async_runtime::spawn_blocking(move || {
    let store = task_app.state::<CandidateStore>();
    let manager = task_app.state::<ScanManager>().inner().clone();
    let outcome =
      candidates::clean_rule_tree_candidates_detailed(&store, &candidate_ids, permanent)?;
    let mut result = outcome.result;
    record_history("rules", &mut result);
    manager.apply_rule_clean_result(&outcome.rule_result);
    manager.remove_candidates(&removed_candidate_ids(&result));
    Ok::<CleanResult, String>(result)
  })
  .await
  .map_err(|error| format!("清理任务失败：{error}"))?
}

#[tauri::command]
pub async fn clean_items(
  app: AppHandle,
  manager: State<'_, ScanManager>,
  rule_ids: Vec<String>,
  candidate_ids: Vec<String>,
  permanent: bool,
) -> Result<CleanResult, String> {
  if rule_ids.is_empty() && candidate_ids.is_empty() {
    return Err("请先选择要清理的项目。".into());
  }

  let task_app = app.clone();
  let manager = manager.inner().clone();

  tauri::async_runtime::spawn_blocking(move || {
    let store = task_app.state::<CandidateStore>();
    let mut extra_messages: Vec<String> = Vec::new();
    let mut extra_failed = 0u64;

    let rule_result = if rule_ids.is_empty() {
      None
    } else {
      match clean::clean_rules(&rule_ids, permanent) {
        Ok(result) => Some(result),
        Err(error) => {
          extra_messages.push(format!("清理建议项失败：{error}"));
          extra_failed = extra_failed.saturating_add(1);
          None
        }
      }
    };
    let candidate_result = if candidate_ids.is_empty() {
      None
    } else {
      match candidates::clean_candidates(&store, &candidate_ids, permanent) {
        Ok(result) => Some(result),
        Err(error) => {
          extra_messages.push(format!("清理候选项目失败：{error}"));
          extra_failed = extra_failed.saturating_add(1);
          None
        }
      }
    };

    // 规则项与候选段各自成败互不影响：一段失败时另一段仍会执行并记录。
    let source = match (rule_ids.is_empty(), candidate_ids.is_empty()) {
      (true, true) => "none",
      (false, true) => "rules",
      (true, false) => "ai",
      (false, false) => "mixed",
    };
    let mut results = Vec::new();
    if let Some(result) = &rule_result {
      results.push(result.clone());
    }
    if let Some(result) = &candidate_result {
      results.push(result.clone());
    }
    let mut merged = merge_clean_results(results);
    merged.failed_count = merged.failed_count.saturating_add(extra_failed);
    merged.messages.extend(extra_messages);
    if !merged.items.is_empty() {
      record_history(source, &mut merged);
    }

    if let Some(result) = rule_result {
      manager.apply_rule_clean_result(&result);
    }
    if let Some(result) = &candidate_result {
      manager.remove_candidates(&removed_candidate_ids(result));
    }

    Ok::<CleanResult, String>(merged)
  })
  .await
  .map_err(|error| format!("清理任务失败：{error}"))?
}

#[tauri::command]
pub async fn llm_analyze(
  app: AppHandle,
  config: LlmConfig,
  candidate_ids: Vec<String>,
) -> Result<LlmAnalyzeResult, String> {
  let candidates = {
    let store = app.state::<CandidateStore>();
    candidates::candidate_ids(&store, &candidate_ids)?
  };

  llm::analyze(&config, &candidates).await
}

#[tauri::command]
pub async fn llm_analyze_items(
  config: LlmConfig,
  candidates: Vec<AiCandidate>,
) -> Result<LlmAnalyzeResult, String> {
  llm::analyze(&config, &candidates).await
}

#[tauri::command]
pub fn cancel_llm_analyze() {
  llm::cancel_analysis();
}

#[tauri::command]
pub async fn llm_test(config: LlmConfig) -> Result<String, String> {
  llm::test_connection(&config).await
}

#[tauri::command]
pub async fn llm_models(config: LlmConfig) -> Result<Vec<String>, String> {
  llm::fetch_models(&config).await
}

#[tauri::command]
pub async fn ai_tree_children(app: AppHandle, parent_id: String) -> Result<AiTreeChildren, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let store = app.state::<CandidateStore>();
    candidates::tree_children(&store, &parent_id)
  })
  .await
  .map_err(|error| format!("读取目录树失败：{error}"))?
}

#[tauri::command]
pub async fn ai_rule_tree_children(
  app: AppHandle,
  rule_id: String,
) -> Result<AiTreeChildren, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let store = app.state::<CandidateStore>();
    candidates::rule_tree_children(&store, &rule_id)
  })
  .await
  .map_err(|error| format!("读取规则目录树失败：{error}"))?
}

#[tauri::command]
pub fn get_history() -> Result<Vec<HistoryEntry>, String> {
  history::list_history()
}

#[tauri::command]
pub fn clear_history() -> Result<(), String> {
  history::clear_history()
}

#[tauri::command]
pub fn relaunch_as_admin(app: AppHandle) -> Result<(), String> {
  platform::relaunch_as_admin()?;
  app.exit(0);
  Ok(())
}

#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<updater::UpdateInfo, String> {
  updater::check_update(&app).await
}

#[tauri::command]
pub fn get_update_state() -> updater::UpdateSnapshot {
  updater::snapshot()
}

#[tauri::command]
pub fn start_update_download() -> Result<updater::UpdateSnapshot, String> {
  updater::start_download()
}

#[tauri::command]
pub fn install_update() -> Result<(), String> {
  updater::install()
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
  platform::reveal_in_explorer(Path::new(&path))
}

#[tauri::command]
pub fn open_recycle_bin() -> Result<(), String> {
  platform::open_recycle_bin()
}

#[tauri::command]
pub fn get_excluded_rules() -> Vec<String> {
  exclusions::get()
}

#[tauri::command]
pub fn set_excluded_rules(rule_ids: Vec<String>) -> Result<Vec<String>, String> {
  exclusions::set(&rule_ids)
}

#[tauri::command]
pub fn export_text_file(file_name: String, content: String) -> Result<String, String> {
  if content.len() > 8 * 1024 * 1024 {
    return Err("导出内容超过 8 MB，已取消导出。".into());
  }

  let safe_name = sanitize_export_name(&file_name);
  let profile = platform::env_path("USERPROFILE").ok_or_else(|| "无法定位当前用户目录。".to_string())?;
  let mut directory = profile.join("Desktop");
  if !directory.is_dir() {
    directory = profile.join("Documents");
  }
  if !directory.is_dir() {
    directory = profile;
  }
  std::fs::create_dir_all(&directory).map_err(|error| format!("无法创建导出目录：{error}"))?;

  let mut target = directory.join(&safe_name);
  if target.exists() {
    let stem = std::path::Path::new(&safe_name)
      .file_stem()
      .map(|value| value.to_string_lossy().to_string())
      .unwrap_or_else(|| "export".into());
    let extension = std::path::Path::new(&safe_name)
      .extension()
      .map(|value| value.to_string_lossy().to_string());
    for index in 1..1000 {
      let candidate_name = match &extension {
        Some(ext) => format!("{stem} ({index}).{ext}"),
        None => format!("{stem} ({index})"),
      };
      let candidate = directory.join(candidate_name);
      if !candidate.exists() {
        target = candidate;
        break;
      }
    }
  }

  std::fs::write(&target, content.as_bytes()).map_err(|error| format!("无法写入导出文件：{error}"))?;
  let _ = platform::reveal_in_explorer(&target);
  Ok(target.to_string_lossy().to_string())
}

fn sanitize_export_name(input: &str) -> String {
  let trimmed = input.trim().trim_matches('.');
  let mut cleaned: String = trimmed
    .chars()
    .filter(|character| {
      character.is_alphanumeric()
        || matches!(character, '.' | '_' | '-' | ' ' | '(' | ')')
    })
    .take(80)
    .collect();
  if cleaned.is_empty() {
    cleaned = "purgepop-export".into();
  }
  if !cleaned.contains('.') {
    cleaned.push_str(".txt");
  }
  cleaned
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn history_mode_recognizes_single_and_mixed_modes() {
    let mut result = CleanResult {
      bytes: 0,
      file_count: 0,
      failed_count: 0,
      messages: Vec::new(),
      items: vec![types::CleanedItemResult {
        id: "a".into(),
        title: "A".into(),
        bytes: 0,
        file_count: 0,
        failed_count: 0,
        mode: "permanent".into(),
        remaining: false,
      }],
      history_id: 0,
    };
    assert_eq!(history_mode(&result), "permanent");

    result.items.push(types::CleanedItemResult {
      id: "b".into(),
      title: "B".into(),
      bytes: 0,
      file_count: 0,
        failed_count: 0,
        mode: "recycle".into(),
        remaining: false,
    });
    assert_eq!(history_mode(&result), "mixed");
  }

  #[test]
  fn merge_clean_results_keeps_items_totals_and_messages() {
    let result = |id: &str, bytes: u64, mode: &str| CleanResult {
      bytes,
      file_count: bytes / 2,
      failed_count: 1,
      messages: vec![format!("{id}-message")],
      items: vec![types::CleanedItemResult {
        id: id.into(),
        title: id.into(),
        bytes,
        file_count: bytes / 2,
        failed_count: 1,
        mode: mode.into(),
        remaining: true,
      }],
      history_id: 0,
    };

    let merged = merge_clean_results(vec![
      result("rule", 100, "permanent"),
      result("candidate", 50, "recycle"),
    ]);

    assert_eq!(merged.bytes, 150);
    assert_eq!(merged.file_count, 75);
    assert_eq!(merged.failed_count, 2);
    assert_eq!(merged.messages, vec!["rule-message", "candidate-message"]);
    assert_eq!(merged.items.len(), 2);
    assert_eq!(merged.history_id, 0);
  }
}
