use crate::cleaner::platform::{
  is_reparse_point, metadata_is_reparse_point, modified_millis, recycle_bin_info,
};
use crate::cleaner::rules::expand_rule_paths;
use crate::cleaner::types::{CleanMethod, CleanupItem, CleanupRule};
use rayon::prelude::*;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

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

#[derive(Default)]
struct MeasureCounter {
  bytes: AtomicU64,
  file_count: AtomicU64,
  newest_modified_at: AtomicU64,
}

impl MeasureCounter {
  fn add_file(&self, metadata: &fs::Metadata) {
    self.bytes.fetch_add(metadata.len(), Ordering::Relaxed);
    self.file_count.fetch_add(1, Ordering::Relaxed);
    self
      .newest_modified_at
      .fetch_max(modified_millis(metadata), Ordering::Relaxed);
  }

  fn snapshot(&self) -> Measured {
    Measured {
      bytes: self.bytes.load(Ordering::Relaxed),
      file_count: self.file_count.load(Ordering::Relaxed),
      newest_modified_at: self.newest_modified_at.load(Ordering::Relaxed),
    }
  }
}

fn measure_directory(directory: &Path, cancel: Option<&AtomicBool>, counter: &MeasureCounter) {
  if cancelled(cancel) {
    return;
  }

  let Ok(entries) = fs::read_dir(directory) else {
    return;
  };

  let mut directories = Vec::new();

  for entry in entries.flatten() {
    if cancelled(cancel) {
      return;
    }

    let Ok(metadata) = entry.metadata() else {
      continue;
    };

    if metadata_is_reparse_point(&metadata) {
      continue;
    }

    if metadata.is_dir() {
      directories.push(entry.path());
    } else if metadata.is_file() {
      counter.add_file(&metadata);
    }
  }

  if !cancelled(cancel) {
    directories
      .into_par_iter()
      .for_each(|child| measure_directory(&child, cancel, counter));
  }
}

/// 迭代遍历整个目录树并累计文件大小。不会跟随重解析点（符号链接 / 目录联接），
/// 因此不会把缓存目录之外的用户数据计算进来。提供取消标志时会在遍历中尽快返回。
pub fn measure_paths_with_cancel(
  root: &Path,
  include_file_root: bool,
  cancel: Option<&AtomicBool>,
) -> Measured {
  if cancelled(cancel) {
    return Measured::default();
  }

  let Ok(metadata) = fs::symlink_metadata(root) else {
    return Measured::default();
  };

  if metadata_is_reparse_point(&metadata) {
    return Measured::default();
  };

  if metadata.is_file() {
    if include_file_root {
      let mut measured = Measured::default();
      measured.add_file(&metadata);
      return measured;
    }
    return Measured::default();
  }

  if !metadata.is_dir() {
    return Measured::default();
  }

  let counter = MeasureCounter::default();
  measure_directory(root, cancel, &counter);
  counter.snapshot()
}

fn path_display(path: &Path) -> String {
  let text = path.to_string_lossy();
  text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

pub fn scan_rule(rule: &CleanupRule, cancel: &AtomicBool) -> (CleanupItem, Vec<String>) {
  let mut warnings = Vec::new();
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
    return (item, warnings);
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
  (item, warnings)
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::platform::test_temp_path;
  use crate::cleaner::rules::all_rules;
  use std::path::PathBuf;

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
    let (item, _) = scan_rule(&all_rules()[0], &cancel);
    assert_eq!(item.file_count, 0);
    fs::remove_dir_all(root).unwrap();
  }

  #[cfg(windows)]
  #[test]
  fn measure_does_not_follow_directory_junction() {
    use std::process::Command;

    let target = create_test_tree("junction-target");
    let parent = test_temp_path("junction-parent");
    fs::create_dir_all(&parent).unwrap();
    let link = parent.join("link");
    let output = Command::new("cmd")
      .args(["/C", "mklink", "/J"])
      .arg(&link)
      .arg(&target)
      .output()
      .unwrap();
    assert!(
      output.status.success(),
      "mklink /J failed: {}",
      String::from_utf8_lossy(&output.stderr)
    );

    let measured = measure_paths(&parent, true);
    assert_eq!(measured.file_count, 0);
    assert_eq!(measured.bytes, 0);

    let _ = fs::remove_dir(&link);
    let _ = fs::remove_dir_all(&parent);
    let _ = fs::remove_dir_all(&target);
  }
}
