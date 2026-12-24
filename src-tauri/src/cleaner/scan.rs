use crate::cleaner::platform::{is_reparse_point, modified_millis, now_millis, recycle_bin_info};
use crate::cleaner::rules::{all_rules, expand_rule_paths};
use crate::cleaner::types::{CleanMethod, CleanupItem, CleanupRule, ScanReport};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Default, Clone, Copy)]
pub struct Measured {
  pub bytes: u64,
  pub file_count: u64,
  pub newest_modified_at: u64,
}

impl Measured {
  fn add_file(&mut self, metadata: &fs::Metadata) {
    self.bytes = self.bytes.saturating_add(metadata.len());
    self.file_count = self.file_count.saturating_add(1);
    self.newest_modified_at = self.newest_modified_at.max(modified_millis(metadata));
  }
}

pub fn measure_paths(root: &Path, include_file_root: bool) -> Measured {
  measure_paths_with_cancel(root, include_file_root, None)
}

fn cancelled(cancel: Option<&AtomicBool>) -> bool {
  cancel
    .map(|flag| flag.load(Ordering::Relaxed))
    .unwrap_or(false)
}

/// 迭代遍历整个目录树并累计文件大小。不会跟随重解析点（符号链接 / 目录联接），
/// 因此不会把缓存目录之外的用户数据计算进来。提供取消标志时会在遍历中尽快返回。
pub fn measure_paths_with_cancel(
  root: &Path,
  include_file_root: bool,
  cancel: Option<&AtomicBool>,
) -> Measured {
  let mut measured = Measured::default();

  if cancelled(cancel) {
    return measured;
  }

  if is_reparse_point(root) {
    return measured;
  }

  let Ok(metadata) = fs::symlink_metadata(root) else {
    return measured;
  };

  if metadata.is_file() {
    if include_file_root {
      measured.add_file(&metadata);
    }
    return measured;
  }

  if !metadata.is_dir() {
    return measured;
  }

  let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];

  while let Some(directory) = stack.pop() {
    if cancelled(cancel) {
      return measured;
    }

    let Ok(entries) = fs::read_dir(&directory) else {
      continue;
    };

    for entry in entries.flatten() {
      if cancelled(cancel) {
        return measured;
      }

      let path = entry.path();

      if is_reparse_point(&path) {
        continue;
      }

      let Ok(child_metadata) = fs::symlink_metadata(&path) else {
        continue;
      };

      if child_metadata.is_dir() {
        stack.push(path);
      } else if child_metadata.is_file() {
        measured.add_file(&child_metadata);
      }
    }
  }

  measured
}

fn path_display(path: &Path) -> String {
  let text = path.to_string_lossy();
  text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

pub fn scan_rule(
  rule: &CleanupRule,
  warnings: &mut Vec<String>,
  cancel: &AtomicBool,
) -> CleanupItem {
  let mut item = CleanupItem {
    rule_id: rule.id.clone(),
    title: rule.title.clone(),
    description: rule.description.clone(),
    advice: rule.advice.clone(),
    risk: rule.risk,
    requires_admin: rule.requires_admin,
    cleanable: rule.cleanable,
    method: rule.method,
    tags: rule.tags.clone(),
    paths: Vec::new(),
    path_count: 0,
    bytes: 0,
    file_count: 0,
    exists: false,
    newest_modified_at: 0,
  };

  if rule.method == CleanMethod::Manual && rule.paths.is_empty() {
    return item;
  }

  for path in expand_rule_paths(rule) {
    if cancel.load(Ordering::Relaxed) {
      break;
    }

    if is_reparse_point(&path) {
      warnings.push(format!(
        "{}：{} 是符号链接或目录联接，已跳过。",
        rule.title,
        path_display(&path)
      ));
      continue;
    }

    let measured = match rule.method {
      CleanMethod::RecycleBin => match recycle_bin_info() {
        Some((bytes, items)) => Measured {
          bytes,
          file_count: items,
          newest_modified_at: 0,
        },
        None => measure_paths_with_cancel(&path, true, Some(cancel)),
      },
      CleanMethod::Contents => {
        if path.is_file() {
          continue;
        }
        measure_paths_with_cancel(&path, false, Some(cancel))
      }
      CleanMethod::Targets | CleanMethod::Manual => {
        measure_paths_with_cancel(&path, true, Some(cancel))
      }
    };

    item.paths.push(path_display(&path));
    item.bytes = item.bytes.saturating_add(measured.bytes);
    item.file_count = item.file_count.saturating_add(measured.file_count);
    item.newest_modified_at = item.newest_modified_at.max(measured.newest_modified_at);
  }

  item.path_count = item.paths.len();
  item.exists = item.path_count > 0;
  item
}

pub fn scan_cleanup_sync<F>(cancel: &AtomicBool, mut on_progress: F) -> Result<ScanReport, String>
where
  F: FnMut(usize, usize, &str),
{
  let rules = all_rules();
  let total = rules.len();
  let mut items = Vec::with_capacity(total);
  let mut warnings = Vec::new();

  for (index, rule) in rules.iter().enumerate() {
    if cancel.load(Ordering::Relaxed) {
      return Err("SCAN_CANCELLED".into());
    }

    on_progress(index, total, "正在扫描清理建议");
    items.push(scan_rule(rule, &mut warnings, cancel));

    if cancel.load(Ordering::Relaxed) {
      return Err("SCAN_CANCELLED".into());
    }
  }

  on_progress(total, total, "扫描完成");

  let total_bytes = items
    .iter()
    .fold(0u64, |total, item| total.saturating_add(item.bytes));
  let total_files = items
    .iter()
    .fold(0u64, |total, item| total.saturating_add(item.file_count));

  Ok(ScanReport {
    items,
    total_bytes,
    total_files,
    scanned_at: now_millis(),
    is_admin: crate::cleaner::platform::is_user_admin(),
    warnings,
  })
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::platform::test_temp_path;

  fn create_test_tree(name: &str) -> PathBuf {
    let root = test_temp_path(&format!("scan-{name}"));
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::write(root.join("one.bin"), vec![0u8; 1024]).unwrap();
    fs::write(root.join("nested").join("two.bin"), vec![0u8; 2048]).unwrap();
    root
  }

  #[test]
  fn measure_paths_counts_files_without_directory_itself() {
    let root = create_test_tree("measure");
    let measured = measure_paths(&root, true);
    assert_eq!(measured.file_count, 2);
    assert_eq!(measured.bytes, 3072);
    assert!(measured.newest_modified_at > 0);
    fs::remove_dir_all(root).unwrap();
  }

  #[test]
  fn measure_file_root_respects_include_flag() {
    let root = create_test_tree("file-root");
    let file = root.join("one.bin");
    let excluded = measure_paths(&file, false);
    let included = measure_paths(&file, true);
    assert_eq!(excluded.file_count, 0);
    assert_eq!(included.file_count, 1);
    assert_eq!(included.bytes, 1024);
    fs::remove_dir_all(root).unwrap();
  }

  #[test]
  fn cancelled_measure_and_scan_stop_immediately() {
    let cancel = AtomicBool::new(true);
    let root = create_test_tree("cancel");
    assert_eq!(
      measure_paths_with_cancel(&root, true, Some(&cancel)).file_count,
      0
    );
    assert_eq!(
      scan_cleanup_sync(&cancel, |_, _, _| {}).unwrap_err(),
      "SCAN_CANCELLED"
    );
    fs::remove_dir_all(root).unwrap();
  }
}
