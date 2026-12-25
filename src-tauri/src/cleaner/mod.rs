pub mod candidates;
pub mod clean;
pub mod history;
pub mod llm;
pub mod platform;
pub mod rules;
pub mod scan;
pub mod scan_job;
pub mod types;

use candidates::CandidateStore;
use scan_job::{ScanManager, ScanMode};
use std::path::Path;
use tauri::{AppHandle, Manager, State};
use types::{
  AiCandidate, AiTreeChildren, AiVerdict, AppInfo, CleanResult, DriveInfo, HistoryEntry, LlmConfig,
  ScanStateSnapshot,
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
pub fn start_scan(
  app: AppHandle,
  manager: State<'_, ScanManager>,
  mode: Option<String>,
) -> Result<ScanStateSnapshot, String> {
  let mode = ScanMode::parse(mode)?;
  Ok(manager.start(app, mode))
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
    manager.remove_candidates(&candidate_ids);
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
    manager.remove_candidates(&candidate_ids);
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
    let rule_result = if rule_ids.is_empty() {
      None
    } else {
      Some(clean::clean_rules(&rule_ids, permanent)?)
    };
    let candidate_result = if candidate_ids.is_empty() {
      None
    } else {
      Some(candidates::clean_candidates(
        &store,
        &candidate_ids,
        permanent,
      )?)
    };

    let source = match (rule_result.is_some(), candidate_result.is_some()) {
      (true, true) => "mixed",
      (true, false) => "rules",
      (false, true) => "ai",
      (false, false) => "none",
    };
    let mut results = Vec::new();
    if let Some(result) = &rule_result {
      results.push(result.clone());
    }
    if let Some(result) = &candidate_result {
      results.push(result.clone());
    }
    let mut merged = merge_clean_results(results);
    record_history(source, &mut merged);

    if let Some(result) = rule_result {
      manager.apply_rule_clean_result(&result);
    }
    if !candidate_ids.is_empty() {
      manager.remove_candidates(&candidate_ids);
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
) -> Result<Vec<AiVerdict>, String> {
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
) -> Result<Vec<AiVerdict>, String> {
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
pub fn reveal_path(path: String) -> Result<(), String> {
  platform::reveal_in_explorer(Path::new(&path))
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
