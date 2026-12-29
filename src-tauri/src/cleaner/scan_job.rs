use crate::cleaner::candidates::{scan_candidates_sync, scan_large_files_sync, CandidateStore};
use crate::cleaner::exclusions;
use crate::cleaner::platform::{is_user_admin, now_millis};
use crate::cleaner::rules::all_rules;
use crate::cleaner::scan::scan_rule;
use crate::cleaner::types::{
  AiCandidate, CleanResult, ScanChecklistItem, ScanReport, ScanStateSnapshot,
};
use rayon::prelude::*;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScanMode {
  Full,
  Rules,
  Candidates,
}

impl ScanMode {
  pub fn parse(value: Option<String>) -> Result<Self, String> {
    match value.as_deref() {
      None | Some("full") => Ok(Self::Full),
      Some("rules") => Ok(Self::Rules),
      Some("candidates") => Ok(Self::Candidates),
      Some(other) => Err(format!("未知的扫描模式：{other}")),
    }
  }

  fn as_str(self) -> &'static str {
    match self {
      Self::Full => "full",
      Self::Rules => "rules",
      Self::Candidates => "candidates",
    }
  }
}

#[derive(Clone)]
pub struct ScanManager {
  state: Arc<Mutex<ScanStateSnapshot>>,
  cancel: Arc<AtomicBool>,
}

impl Default for ScanManager {
  fn default() -> Self {
    Self {
      state: Arc::new(Mutex::new(idle_snapshot())),
      cancel: Arc::new(AtomicBool::new(false)),
    }
  }
}

impl ScanManager {
  pub fn snapshot(&self) -> ScanStateSnapshot {
    self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner())
      .clone()
  }

  /// 轻量进度快照：不包含完整报告与候选列表，供前端轮询扫描进度使用。
  pub fn snapshot_progress(&self) -> ScanStateSnapshot {
    let mut snapshot = self.snapshot();
    snapshot.report = None;
    snapshot.candidates = None;
    snapshot
  }

  pub fn cancel(&self) {
    self.cancel.store(true, Ordering::SeqCst);
  }

  pub fn start(
    &self,
    app: AppHandle,
    mode: ScanMode,
    large_file_min_bytes: u64,
  ) -> ScanStateSnapshot {
    let mut state = self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());

    if state.status == "running" {
      return state.clone();
    }

    let scan_id = state.scan_id.saturating_add(1);
    let items = initial_items(mode, large_file_min_bytes);
    let total_count = items.len();
    let previous_report = state.report.clone();
    let previous_candidates = state.candidates.clone();
    *state = ScanStateSnapshot {
      scan_id,
      mode: mode.as_str().into(),
      status: "running".into(),
      started_at: now_millis(),
      finished_at: None,
      items,
      completed_count: 0,
      total_count,
      error: None,
      report: previous_report,
      candidates: previous_candidates,
    };
    self.cancel.store(false, Ordering::SeqCst);
    let snapshot = state.clone();
    drop(state);

    let manager = self.clone();
    std::thread::spawn(move || {
      let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        manager.run(scan_id, mode, app, large_file_min_bytes);
      }));

      if result.is_err() {
        manager.fail(scan_id, "扫描任务异常终止。");
      }
    });

    snapshot
  }

  fn run(
    &self,
    scan_id: u64,
    mode: ScanMode,
    app: AppHandle,
    large_file_min_bytes: u64,
  ) {
    let all = all_rules();
    let rules: Vec<&_> = all
      .iter()
      .filter(|rule| !exclusions::is_excluded(&rule.id))
      .collect();
    let include_rules = mode != ScanMode::Candidates;
    let include_large_files = mode != ScanMode::Candidates;
    let include_candidates = mode != ScanMode::Rules;
    let mut tasks = Vec::with_capacity(
      (if include_rules { rules.len() } else { 0 })
        + if include_large_files { 1 } else { 0 }
        + if include_candidates { 1 } else { 0 },
    );

    if include_rules {
      tasks.extend((0..rules.len()).map(JobTask::Rule));
    }
    if include_large_files {
      tasks.push(JobTask::LargeFiles);
    }
    if include_candidates {
      tasks.push(JobTask::Candidates);
    }

    let manager = self.clone();
    let cancel = self.cancel.clone();
    let outcomes: Vec<TaskOutcome> = tasks
      .into_par_iter()
      .map(|task| match task {
        JobTask::Rule(index) => {
          if cancel.load(Ordering::Relaxed) {
            manager.mark_item_status(scan_id, index, "cancelled");
            return TaskOutcome::Rule {
              index,
              item: None,
              warnings: Vec::new(),
            };
          }

          manager.mark_item_status(scan_id, index, "running");
          let started = Instant::now();
          let (item, warnings) = scan_rule(rules[index], &cancel);
          let status = if cancel.load(Ordering::Relaxed) {
            "cancelled"
          } else {
            "done"
          };
          manager.finish_item(
            scan_id,
            index,
            status,
            item.bytes,
            item.file_count,
            started.elapsed().as_millis() as u64,
          );

          TaskOutcome::Rule {
            index,
            item: (status == "done").then_some(item),
            warnings,
          }
        }
        JobTask::Candidates => {
          let item_index =
            (if include_rules { rules.len() } else { 0 })
              + if include_large_files { 1 } else { 0 };

          if cancel.load(Ordering::Relaxed) {
            manager.mark_item_status(scan_id, item_index, "cancelled");
            return TaskOutcome::Candidates {
              candidates: None,
              error: Some("SCAN_CANCELLED".into()),
            };
          }

          manager.mark_item_status(scan_id, item_index, "running");
          let started = Instant::now();
          match scan_candidates_sync(&cancel, large_file_min_bytes) {
            Ok(candidates) => {
              let bytes = candidates.iter().fold(0u64, |total, candidate| {
                total.saturating_add(candidate.size_bytes)
              });
              let files = candidates.iter().fold(0u64, |total, candidate| {
                total.saturating_add(candidate.file_count)
              });
              let status = if cancel.load(Ordering::Relaxed) {
                "cancelled"
              } else {
                "done"
              };
              manager.finish_item(
                scan_id,
                item_index,
                status,
                bytes,
                files,
                started.elapsed().as_millis() as u64,
              );

              TaskOutcome::Candidates {
                candidates: (status == "done").then_some(candidates),
                error: None,
              }
            }
            Err(error) => {
              manager.finish_item(
                scan_id,
                item_index,
                "cancelled",
                0,
                0,
                started.elapsed().as_millis() as u64,
              );
              TaskOutcome::Candidates {
                candidates: None,
                error: Some(error),
              }
            }
          }
        }
        JobTask::LargeFiles => {
          let item_index = if include_rules { rules.len() } else { 0 };

          if cancel.load(Ordering::Relaxed) {
            manager.mark_item_status(scan_id, item_index, "cancelled");
            return TaskOutcome::LargeFiles {
              files: None,
              error: Some("SCAN_CANCELLED".into()),
            };
          }

          manager.mark_item_status(scan_id, item_index, "running");
          let started = Instant::now();
          match scan_large_files_sync(&cancel, large_file_min_bytes) {
            Ok(files) => {
              let bytes = files.iter().fold(0u64, |total, candidate| {
                total.saturating_add(candidate.size_bytes)
              });
              let status = if cancel.load(Ordering::Relaxed) {
                "cancelled"
              } else {
                "done"
              };
              manager.finish_item(
                scan_id,
                item_index,
                status,
                bytes,
                files.len() as u64,
                started.elapsed().as_millis() as u64,
              );

              TaskOutcome::LargeFiles {
                files: (status == "done").then_some(files),
                error: None,
              }
            }
            Err(error) => {
              manager.finish_item(
                scan_id,
                item_index,
                "cancelled",
                0,
                0,
                started.elapsed().as_millis() as u64,
              );
              TaskOutcome::LargeFiles {
                files: None,
                error: Some(error),
              }
            }
          }
        }
      })
      .collect();

    let cancelled = self.cancel.load(Ordering::SeqCst);
    let mut rule_items: Vec<Option<_>> = (0..rules.len()).map(|_| None).collect();
    let mut warnings = Vec::new();
    let mut candidates: Option<Vec<AiCandidate>> = None;
    let mut candidate_error = None;
    let mut large_files: Option<Vec<AiCandidate>> = None;
    let mut large_file_error = None;

    for outcome in outcomes {
      match outcome {
        TaskOutcome::Rule {
          index,
          item,
          warnings: rule_warnings,
        } => {
          if let Some(item) = item {
            rule_items[index] = Some(item);
          }
          warnings.extend(rule_warnings);
        }
        TaskOutcome::Candidates {
          candidates: scanned,
          error,
        } => {
          candidates = scanned;
          if error.is_some() {
            candidate_error = error;
            }
        }
        TaskOutcome::LargeFiles {
          files: scanned,
          error,
        } => {
          large_files = scanned;
          if error.is_some() {
            large_file_error = error;
          }
        }
      }
    }

    let mut state = self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.scan_id != scan_id {
      return;
    }

    state.finished_at = Some(now_millis());

    if cancelled {
      state.status = "cancelled".into();
      state.error = None;
      mark_running_as(&mut state, "cancelled");
      recount(&mut state);
      return;
    }

    if let Some(error) = candidate_error {
      state.status = "failed".into();
      state.error = Some(format!("AI 候选扫描失败：{error}"));
      mark_running_as(&mut state, "cancelled");
      recount(&mut state);
      return;
    }

    if include_candidates && candidates.is_none() {
      state.status = "failed".into();
      state.error = Some("AI 候选扫描没有返回结果。".into());
      mark_running_as(&mut state, "cancelled");
      recount(&mut state);
      return;
    }

    if let Some(error) = large_file_error {
      state.status = "failed".into();
      state.error = Some(format!("大文件扫描失败：{error}"));
      mark_running_as(&mut state, "cancelled");
      recount(&mut state);
      return;
    }

    if include_large_files && large_files.is_none() {
      state.status = "failed".into();
      state.error = Some("大文件扫描没有返回结果。".into());
      mark_running_as(&mut state, "cancelled");
      recount(&mut state);
      return;
    }

    let previous_candidates = state.candidates.clone().unwrap_or_default();
    let previous_large_files = state
      .report
      .as_ref()
      .map(|report| report.large_files.clone())
      .unwrap_or_default();
    let final_large_files = if include_large_files {
      large_files.clone().unwrap_or_default()
    } else {
      previous_large_files
    };
    let final_ai_candidates = if include_candidates {
      candidates.clone().unwrap_or_default()
    } else {
      previous_candidates
        .into_iter()
        .filter(|candidate| candidate.source != "大文件")
        .collect()
    };
    let mut combined_candidates = final_large_files.clone();
    combined_candidates.extend(final_ai_candidates);

    let report = if include_rules {
      let items: Option<Vec<_>> = rule_items.into_iter().collect();
      let Some(items) = items else {
        state.status = "failed".into();
        state.error = Some("清理建议扫描结果不完整。".into());
        mark_running_as(&mut state, "cancelled");
        recount(&mut state);
        return;
      };
      let total_bytes = items
        .iter()
        .fold(0u64, |total, item| total.saturating_add(item.bytes));
      let total_files = items
        .iter()
        .fold(0u64, |total, item| total.saturating_add(item.file_count));
      Some(ScanReport {
        items,
        large_files: final_large_files.clone(),
        total_bytes,
        total_files,
        scanned_at: now_millis(),
        is_admin: is_user_admin(),
        warnings,
      })
    } else {
      None
    };

    app
      .state::<CandidateStore>()
      .replace(combined_candidates.clone());

    if report.is_some() {
      state.report = report;
    }
    state.candidates = Some(combined_candidates);
    state.status = "completed".into();
    state.error = None;
    recount(&mut state);
  }

  fn fail(&self, scan_id: u64, message: &str) {
    let mut state = self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.scan_id != scan_id || state.status != "running" {
      return;
    }

    state.status = "failed".into();
    state.finished_at = Some(now_millis());
    state.error = Some(message.into());
    mark_running_as(&mut state, "cancelled");
    recount(&mut state);
  }

  fn mark_item_status(&self, scan_id: u64, index: usize, status: &str) {
    let mut state = self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.scan_id != scan_id || state.status != "running" {
      return;
    }

    if let Some(item) = state.items.get_mut(index) {
      item.status = status.into();
      recount(&mut state);
    }
  }

  fn finish_item(
    &self,
    scan_id: u64,
    index: usize,
    status: &str,
    bytes: u64,
    file_count: u64,
    duration_ms: u64,
  ) {
    let mut state = self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.scan_id != scan_id || state.status != "running" {
      return;
    }

    if let Some(item) = state.items.get_mut(index) {
      item.status = status.into();
      item.bytes = bytes;
      item.file_count = file_count;
      item.duration_ms = duration_ms;
      recount(&mut state);
    }
  }

  pub fn apply_rule_clean_result(&self, result: &CleanResult) {
    let mut state = self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.status == "running" {
      return;
    }

    let Some(report) = state.report.as_mut() else {
      return;
    };
    let cleaned: HashMap<&str, _> = result
      .items
      .iter()
      .map(|item| (item.id.as_str(), item))
      .collect();

    for item in &mut report.items {
      let Some(handled) = cleaned.get(item.rule_id.as_str()) else {
        continue;
      };
      let bytes = item.bytes.saturating_sub(handled.bytes);
      let file_count = item.file_count.saturating_sub(handled.file_count);
      item.bytes = bytes;
      item.file_count = file_count;
      item.exists = if handled.failed_count > 0 {
        item.exists
      } else {
        bytes > 0
      };
    }

    report.total_bytes = report
      .items
      .iter()
      .fold(0u64, |total, item| total.saturating_add(item.bytes));
    report.total_files = report
      .items
      .iter()
      .fold(0u64, |total, item| total.saturating_add(item.file_count));
  }

  pub fn remove_candidates(&self, ids: &[String]) {
    let mut state = self
      .state
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.status == "running" {
      return;
    }

    if let Some(candidates) = state.candidates.as_mut() {
      candidates.retain(|candidate| !ids.contains(&candidate.id));
    }
    if let Some(report) = state.report.as_mut() {
      report
        .large_files
        .retain(|candidate| !ids.contains(&candidate.id));
    }
  }
}

enum JobTask {
  Rule(usize),
  LargeFiles,
  Candidates,
}

enum TaskOutcome {
  Rule {
    index: usize,
    item: Option<crate::cleaner::types::CleanupItem>,
    warnings: Vec<String>,
  },
  Candidates {
    candidates: Option<Vec<AiCandidate>>,
    error: Option<String>,
  },
  LargeFiles {
    files: Option<Vec<AiCandidate>>,
    error: Option<String>,
  },
}

fn idle_snapshot() -> ScanStateSnapshot {
  ScanStateSnapshot {
    scan_id: 0,
    mode: "full".into(),
    status: "idle".into(),
    started_at: 0,
    finished_at: None,
    items: Vec::new(),
    completed_count: 0,
    total_count: 0,
    error: None,
    report: None,
    candidates: None,
  }
}

fn initial_items(mode: ScanMode, large_file_min_bytes: u64) -> Vec<ScanChecklistItem> {
  let mut items = Vec::new();

  if mode != ScanMode::Candidates {
    items.extend(
      all_rules()
        .iter()
        .filter(|rule| !exclusions::is_excluded(&rule.id))
        .map(|rule| ScanChecklistItem {
          key: rule.id.clone(),
          title: rule.title.clone(),
          group: "rules".into(),
          risk: Some(rule.risk),
          status: "pending".into(),
          bytes: 0,
          file_count: 0,
          duration_ms: 0,
        }),
    );
  }

  if mode != ScanMode::Candidates {
    items.push(ScanChecklistItem {
      key: "large-files".into(),
      title: format!(
        "扫描大文件（≥ {} MB）",
        large_file_min_bytes / (1024 * 1024)
      ),
      group: "large-files".into(),
      risk: None,
      status: "pending".into(),
      bytes: 0,
      file_count: 0,
      duration_ms: 0,
    });
  }

  if mode != ScanMode::Rules {
    items.push(ScanChecklistItem {
      key: "ai-candidates".into(),
      title: "查找 AI 候选项目".into(),
      group: "candidates".into(),
      risk: None,
      status: "pending".into(),
      bytes: 0,
      file_count: 0,
      duration_ms: 0,
    });
  }

  items
}

fn recount(state: &mut ScanStateSnapshot) {
  state.total_count = state.items.len();
  state.completed_count = state
    .items
    .iter()
    .filter(|item| item.status == "done")
    .count();
}

fn mark_running_as(state: &mut ScanStateSnapshot, status: &str) {
  for item in &mut state.items {
    if item.status == "running" {
      item.status = status.into();
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::candidates::DEFAULT_LARGE_FILE_SCAN_BYTES;
  use crate::cleaner::types::{CleanMethod, CleanedItemResult, CleanupItem, RiskLevel, ScanReport};

  #[test]
  fn mode_from_command_is_restricted() {
    assert_eq!(ScanMode::parse(None).unwrap(), ScanMode::Full);
    assert_eq!(
      ScanMode::parse(Some("rules".into())).unwrap(),
      ScanMode::Rules
    );
    assert_eq!(
      ScanMode::parse(Some("candidates".into())).unwrap(),
      ScanMode::Candidates
    );
    assert!(ScanMode::parse(Some("anything".into())).is_err());
  }

  #[test]
  fn initial_checklist_contains_rules_and_ai_phase() {
    let items = initial_items(ScanMode::Full, DEFAULT_LARGE_FILE_SCAN_BYTES);
    assert!(items.len() > 1);
    assert_eq!(items.last().unwrap().key, "ai-candidates");
    assert!(items.iter().any(|item| item.key == "large-files"));
    assert!(items
      .iter()
      .any(|item| item.title.contains("500 MB")));
    assert_eq!(
      initial_items(ScanMode::Candidates, DEFAULT_LARGE_FILE_SCAN_BYTES).len(),
      1
    );
    let rules_only = initial_items(ScanMode::Rules, DEFAULT_LARGE_FILE_SCAN_BYTES);
    let active_rules = all_rules()
      .iter()
      .filter(|rule| !exclusions::is_excluded(&rule.id))
      .count();
    assert_eq!(rules_only.len(), active_rules + 1);
    assert!(rules_only.iter().any(|item| item.key == "large-files"));
    assert!(rules_only.iter().all(|item| item.key != "ai-candidates"));
  }

  #[test]
  fn idle_manager_has_empty_snapshot() {
    let manager = ScanManager::default();
    let snapshot = manager.snapshot();
    assert_eq!(snapshot.status, "idle");
    assert_eq!(snapshot.scan_id, 0);
    assert_eq!(snapshot.total_count, 0);
  }

  #[test]
  fn cleaning_results_update_cached_scan_state() {
    let manager = ScanManager::default();
    {
      let mut state = manager
        .state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
      state.scan_id = 1;
      state.status = "completed".into();
      state.report = Some(ScanReport {
        items: vec![CleanupItem {
          rule_id: "test-rule".into(),
          title: "测试规则".into(),
          description: String::new(),
          advice: String::new(),
          risk: RiskLevel::Safe,
          requires_admin: false,
          cleanable: true,
          method: CleanMethod::Targets,
          tags: Vec::new(),
          paths: vec![r"C:\Temp\test".into()],
          path_count: 1,
          bytes: 100,
          file_count: 3,
          exists: true,
          newest_modified_at: 0,
        }],
        large_files: Vec::new(),
        total_bytes: 100,
        total_files: 3,
        scanned_at: 1,
        is_admin: false,
        warnings: Vec::new(),
      });
      state.candidates = Some(vec![AiCandidate {
        id: "cand-test".into(),
        name: "Cache".into(),
        path: r"C:\Users\Example\AppData\Local\Cache".into(),
        kind: "folder".into(),
        source: "测试".into(),
        risk: None,
        size_bytes: 100,
        file_count: 3,
        modified_at: 0,
        age_days: 30,
        extension: None,
      }]);
    }

    manager.apply_rule_clean_result(&CleanResult {
      bytes: 40,
      file_count: 1,
      failed_count: 0,
      messages: Vec::new(),
      items: vec![CleanedItemResult {
        id: "test-rule".into(),
        title: "测试规则".into(),
        bytes: 40,
        file_count: 1,
        failed_count: 0,
        mode: "permanent".into(),
        remaining: false,
      }],
      history_id: 0,
    });
    manager.remove_candidates(&["cand-test".into()]);

    let snapshot = manager.snapshot();
    let report = snapshot.report.unwrap();
    assert_eq!(report.items[0].bytes, 60);
    assert_eq!(report.items[0].file_count, 2);
    assert_eq!(report.total_bytes, 60);
    assert_eq!(report.total_files, 2);
    assert!(snapshot.candidates.unwrap().is_empty());
  }
}
