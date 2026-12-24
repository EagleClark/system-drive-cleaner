pub mod candidates;
pub mod clean;
pub mod history;
pub mod llm;
pub mod platform;
pub mod rules;
pub mod scan;
pub mod types;

use candidates::CandidateStore;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use types::{
  AiCandidate, AiVerdict, AppInfo, CleanResult, DriveInfo, HistoryEntry, LlmConfig, ScanProgress,
  ScanReport,
};

#[derive(Clone, Default)]
pub struct ScanCancel(Arc<AtomicBool>);

impl ScanCancel {
  pub fn reset(&self) {
    self.0.store(false, Ordering::SeqCst);
  }

  pub fn cancel(&self) {
    self.0.store(true, Ordering::SeqCst);
  }

  pub fn flag(&self) -> Arc<AtomicBool> {
    self.0.clone()
  }
}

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

#[tauri::command]
pub fn get_app_info() -> AppInfo {
  AppInfo {
    name: "DriveTidy".into(),
    version: env!("CARGO_PKG_VERSION").into(),
    description: "Windows C 盘分级清理与 LLM 辅助研判工具".into(),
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
pub fn begin_scan(cancel: State<'_, ScanCancel>) {
  cancel.reset();
}

#[tauri::command]
pub fn cancel_scan(cancel: State<'_, ScanCancel>) {
  cancel.cancel();
}

#[tauri::command]
pub async fn scan_cleanup(app: AppHandle) -> Result<ScanReport, String> {
  let cancel = app.state::<ScanCancel>().flag();

  tauri::async_runtime::spawn_blocking(move || {
    scan::scan_cleanup_sync(&cancel, |current, total, label| {
      let _ = app.emit(
        "scan-progress",
        ScanProgress {
          phase: "rules".into(),
          current,
          total,
          label: label.into(),
        },
      );
    })
  })
  .await
  .map_err(|error| format!("扫描任务失败：{error}"))?
}

#[tauri::command]
pub async fn scan_ai_candidates(app: AppHandle) -> Result<Vec<AiCandidate>, String> {
  let cancel = app.state::<ScanCancel>().flag();
  let progress_app = app.clone();
  let candidates = tauri::async_runtime::spawn_blocking(move || {
    let _ = progress_app.emit(
      "scan-progress",
      ScanProgress {
        phase: "candidates".into(),
        current: 0,
        total: 1,
        label: "正在查找 AI 候选项目".into(),
      },
    );

    let candidates = candidates::scan_candidates_sync(&cancel)?;

    let _ = progress_app.emit(
      "scan-progress",
      ScanProgress {
        phase: "candidates".into(),
        current: 1,
        total: 1,
        label: "AI 候选扫描完成".into(),
      },
    );

    Ok::<Vec<AiCandidate>, String>(candidates)
  })
  .await
  .map_err(|error| format!("候选项目扫描失败：{error}"))??;

  app.state::<CandidateStore>().replace(candidates.clone());

  Ok(candidates)
}

#[tauri::command]
pub async fn clean_rules(rule_ids: Vec<String>, permanent: bool) -> Result<CleanResult, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let mut result = clean::clean_rules(&rule_ids, permanent)?;
    record_history("rules", &mut result);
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
    let mut result = candidates::clean_candidates(&store, &candidate_ids, permanent)?;
    record_history("ai", &mut result);
    Ok::<CleanResult, String>(result)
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
pub async fn llm_test(config: LlmConfig) -> Result<String, String> {
  llm::test_connection(&config).await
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
}
