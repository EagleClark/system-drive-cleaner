use crate::cleaner::platform::{
  empty_recycle_bin, is_critical_or_ancestor, is_reparse_point, is_user_admin, recycle_bin_info,
};
use crate::cleaner::rules::{expand_rule_paths, find_rule};
use crate::cleaner::scan::measure_paths;
use crate::cleaner::types::{CleanMethod, CleanResult, CleanedItemResult, CleanupRule};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_FAILURE_MESSAGES: usize = 40;

pub struct FailureSink {
  pub count: u64,
  pub messages: Vec<String>,
}

impl FailureSink {
  fn new() -> Self {
    Self {
      count: 0,
      messages: Vec::new(),
    }
  }

  pub(crate) fn record(&mut self, message: String) {
    self.count = self.count.saturating_add(1);
    if self.messages.len() < MAX_FAILURE_MESSAGES {
      self.messages.push(message);
    }
  }
}

fn display_path(path: &Path) -> String {
  let text = path.to_string_lossy();
  text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

fn clear_readonly(path: &Path) {
  let Ok(metadata) = fs::symlink_metadata(path) else {
    return;
  };

  let mut permissions = metadata.permissions();
  if permissions.readonly() {
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    let _ = fs::set_permissions(path, permissions);
  }
}

fn collect_delete_entries(
  root: &Path,
  include_root: bool,
  failures: &mut FailureSink,
) -> Vec<(PathBuf, bool)> {
  let Ok(root_metadata) = fs::symlink_metadata(root) else {
    return Vec::new();
  };

  if is_reparse_point(root) {
    if include_root {
      return vec![(root.to_path_buf(), root_metadata.is_dir())];
    }
    return Vec::new();
  }

  let mut entries = Vec::new();

  if include_root {
    entries.push((root.to_path_buf(), root_metadata.is_dir()));
  }

  if !root_metadata.is_dir() {
    return entries;
  }

  let mut stack = vec![root.to_path_buf()];

  while let Some(directory) = stack.pop() {
    let read = match fs::read_dir(&directory) {
      Ok(read) => read,
      Err(error) => {
        failures.record(format!(
          "无法读取目录 {}：{error}",
          display_path(&directory)
        ));
        continue;
      }
    };

    for entry in read.flatten() {
      let path = entry.path();

      let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) => {
          failures.record(format!("无法读取 {}：{error}", display_path(&path)));
          continue;
        }
      };

      if is_reparse_point(&path) {
        // 只删除链接本身，绝不跟随到链接目标。
        entries.push((path, metadata.is_dir()));
        continue;
      }

      if metadata.is_dir() {
        entries.push((path.clone(), true));
        stack.push(path);
      } else {
        entries.push((path, false));
      }
    }
  }

  entries
}

/// 永久删除路径（文件或目录），返回实际删除的字节数与文件数。
pub fn delete_tree(root: &Path, include_root: bool, failures: &mut FailureSink) -> (u64, u64) {
  let entries = collect_delete_entries(root, include_root, failures);
  let mut bytes = 0u64;
  let mut files = 0u64;

  for (path, is_dir) in entries.into_iter().rev() {
    let metadata = fs::symlink_metadata(&path).ok();
    clear_readonly(&path);

    if is_dir {
      if fs::remove_dir(&path).is_err() {
        // 某些重解析点会被识别为文件，尝试另一种删除方式。
        if fs::remove_file(&path).is_err() {
          failures.record(format!(
            "无法删除目录 {}（可能被占用）",
            display_path(&path)
          ));
        }
      }
    } else {
      match fs::remove_file(&path) {
        Ok(()) => {
          files = files.saturating_add(1);
          if let Some(metadata) = metadata {
            bytes = bytes.saturating_add(metadata.len());
          }
        }
        Err(_) => {
          if fs::remove_dir(&path).is_ok() {
            continue;
          }
          failures.record(format!(
            "无法删除文件 {}（可能被占用）",
            display_path(&path)
          ));
        }
      }
    }
  }

  (bytes, files)
}

fn direct_children(root: &Path, failures: &mut FailureSink) -> Vec<PathBuf> {
  let Ok(read) = fs::read_dir(root) else {
    failures.record(format!(
      "无法读取目录 {}（可能没有权限）",
      display_path(root)
    ));
    return Vec::new();
  };

  read
    .flatten()
    .map(|entry| entry.path())
    .filter(|path| !is_reparse_point(path))
    .collect()
}

pub(crate) fn recycle_entry(path: &Path, failures: &mut FailureSink) -> (u64, u64) {
  let measured = measure_paths(path, true);

  match trash::delete(path) {
    Ok(()) => (measured.bytes, measured.file_count),
    Err(error) => {
      failures.record(format!("无法移入回收站 {}：{error}", display_path(path)));
      (0, 0)
    }
  }
}

fn ensure_safe_root(rule: &CleanupRule, root: &Path) -> Result<(), String> {
  if rule.method == CleanMethod::RecycleBin {
    return Ok(());
  }

  if is_reparse_point(root) {
    return Err(format!(
      "{} 是符号链接或目录联接，出于安全考虑已跳过。",
      display_path(root)
    ));
  }

  if is_critical_or_ancestor(root) {
    return Err(format!(
      "{} 是受保护的系统路径，已拒绝清理。",
      display_path(root)
    ));
  }

  Ok(())
}

fn clean_rule_contents_permanent(root: &Path, failures: &mut FailureSink) -> (u64, u64) {
  let mut bytes = 0u64;
  let mut files = 0u64;

  for child in direct_children(root, failures) {
    if is_reparse_point(&child) {
      continue;
    }
    let (child_bytes, child_files) = delete_tree(&child, true, failures);
    bytes = bytes.saturating_add(child_bytes);
    files = files.saturating_add(child_files);
  }

  (bytes, files)
}

fn clean_rule_contents_recycle(root: &Path, failures: &mut FailureSink) -> (u64, u64) {
  let mut bytes = 0u64;
  let mut files = 0u64;

  for child in direct_children(root, failures) {
    let (child_bytes, child_files) = recycle_entry(&child, failures);
    bytes = bytes.saturating_add(child_bytes);
    files = files.saturating_add(child_files);
  }

  (bytes, files)
}

fn clean_rule_targets(root: &Path, permanent: bool, failures: &mut FailureSink) -> (u64, u64) {
  if permanent {
    delete_tree(root, true, failures)
  } else {
    recycle_entry(root, failures)
  }
}

pub fn clean_rule(rule: &CleanupRule, permanent: bool) -> Result<CleanedItemResult, String> {
  if !rule.cleanable || rule.method == CleanMethod::Manual {
    return Err(format!("“{}”只提供建议，不会自动清理。", rule.title));
  }

  if rule.requires_admin && !is_user_admin() {
    return Err(format!(
      "“{}”需要管理员权限，请以管理员身份重新启动。",
      rule.title
    ));
  }

  let paths = expand_rule_paths(rule);
  let paths_empty = paths.is_empty();
  let mut failures = FailureSink::new();
  let mut bytes = 0u64;
  let mut files = 0u64;
  let mut changed = false;

  if rule.method == CleanMethod::RecycleBin {
    let root = Path::new(r"C:\$Recycle.Bin");
    let measured = recycle_bin_info()
      .map(|(bytes, file_count)| (bytes, file_count))
      .unwrap_or_else(|| {
        let measured = measure_paths(root, true);
        (measured.bytes, measured.file_count)
      });
    match empty_recycle_bin() {
      Ok(()) => {
        bytes = measured.0;
        files = measured.1;
        changed = true;
      }
      Err(error) => failures.record(error),
    }
  } else {
    for path in paths {
      if let Err(error) = ensure_safe_root(rule, &path) {
        failures.record(error);
        continue;
      }

      let (path_bytes, path_files) = match rule.method {
        CleanMethod::Contents => {
          changed = true;
          if permanent {
            clean_rule_contents_permanent(&path, &mut failures)
          } else {
            clean_rule_contents_recycle(&path, &mut failures)
          }
        }
        CleanMethod::Targets | CleanMethod::Manual => {
          changed = true;
          clean_rule_targets(&path, permanent, &mut failures)
        }
        CleanMethod::RecycleBin => unreachable!(),
      };

      bytes = bytes.saturating_add(path_bytes);
      files = files.saturating_add(path_files);
    }
  }

  if paths_empty && rule.method != CleanMethod::RecycleBin {
    failures.record(format!("“{}”的清理路径当前不存在。", rule.title));
  } else if !changed && failures.count == 0 {
    failures.record(format!("“{}”没有可清理的内容。", rule.title));
  }

  let mode = if rule.method == CleanMethod::RecycleBin {
    "empty_recycle_bin"
  } else if permanent {
    "permanent"
  } else {
    "recycle"
  };

  Ok(CleanedItemResult {
    id: rule.id.clone(),
    title: rule.title.clone(),
    bytes,
    file_count: files,
    failed_count: failures.count,
    mode: mode.into(),
  })
}

fn validate_selection(rule_ids: &[String]) -> Result<Vec<&'static CleanupRule>, String> {
  if rule_ids.is_empty() {
    return Err("请先选择要清理的项目。".into());
  }

  let mut rules = Vec::with_capacity(rule_ids.len());

  for id in rule_ids {
    let rule = find_rule(id).ok_or_else(|| format!("未知的清理项目：{id}"))?;

    if !rule.cleanable || rule.method == CleanMethod::Manual {
      return Err(format!("“{}”只提供建议，不能直接清理。", rule.title));
    }

    if rule.requires_admin && !is_user_admin() {
      return Err(format!(
        "“{}”需要管理员权限，请以管理员身份重新启动。",
        rule.title
      ));
    }

    rules.push(rule);
  }

  Ok(rules)
}

/// 清理规则对应的项目。所有路径都会在 Rust 侧根据内置规则重新计算，
/// 前端无法指定任意文件路径。
pub fn clean_rules(rule_ids: &[String], permanent: bool) -> Result<CleanResult, String> {
  let rules = validate_selection(rule_ids)?;
  let mut items = Vec::with_capacity(rules.len());
  let mut messages = Vec::new();
  let mut total_bytes = 0u64;
  let mut total_files = 0u64;
  let mut failed_count = 0u64;

  for rule in rules {
    match clean_rule(rule, permanent) {
      Ok(item) => {
        total_bytes = total_bytes.saturating_add(item.bytes);
        total_files = total_files.saturating_add(item.file_count);
        failed_count = failed_count.saturating_add(item.failed_count);
        items.push(item);
      }
      Err(error) => {
        failed_count = failed_count.saturating_add(1);
        messages.push(error);
      }
    }
  }

  Ok(CleanResult {
    bytes: total_bytes,
    file_count: total_files,
    failed_count,
    messages,
    items,
    history_id: 0,
  })
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::platform::test_temp_path;
  use crate::cleaner::types::{CleanMethod, RiskLevel};

  fn rule_for(path: PathBuf, method: CleanMethod) -> CleanupRule {
    CleanupRule {
      id: "test-rule".into(),
      title: "测试规则".into(),
      description: String::new(),
      advice: String::new(),
      risk: RiskLevel::Safe,
      default_selected: true,
      requires_admin: false,
      cleanable: true,
      method,
      paths: vec![path.to_string_lossy().to_string()],
      tags: Vec::new(),
    }
  }

  fn test_root(name: &str) -> PathBuf {
    test_temp_path(&format!("clean-{name}"))
  }

  #[test]
  fn permanent_contents_cleanup_keeps_root() {
    let root = test_root("contents");
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::write(root.join("a.bin"), vec![1u8; 2048]).unwrap();
    fs::write(root.join("nested").join("b.bin"), vec![1u8; 1024]).unwrap();
    let rule = rule_for(root.clone(), CleanMethod::Contents);

    let result = clean_rule(&rule, true).unwrap();

    assert!(root.exists(), "contents 模式必须保留根目录");
    assert_eq!(result.bytes, 3072);
    assert_eq!(result.file_count, 2);
    assert_eq!(result.failed_count, 0);
    fs::remove_dir_all(root).unwrap();
  }

  #[test]
  fn permanent_targets_cleanup_removes_directory() {
    let root = test_root("targets");
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::write(root.join("nested").join("a.bin"), vec![1u8; 512]).unwrap();
    let rule = rule_for(root.clone(), CleanMethod::Targets);

    let result = clean_rule(&rule, true).unwrap();

    assert!(!root.exists());
    assert_eq!(result.bytes, 512);
    assert_eq!(result.file_count, 1);
  }

  #[test]
  fn manual_rule_is_never_cleaned() {
    let rule = CleanupRule {
      id: "manual".into(),
      title: "手工建议".into(),
      description: String::new(),
      advice: String::new(),
      risk: RiskLevel::Risky,
      default_selected: false,
      requires_admin: false,
      cleanable: false,
      method: CleanMethod::Manual,
      paths: Vec::new(),
      tags: Vec::new(),
    };

    assert!(clean_rule(&rule, true).is_err());
  }

  #[test]
  fn critical_path_is_rejected() {
    let rule = rule_for(PathBuf::from(r"C:\Windows"), CleanMethod::Contents);
    assert!(ensure_safe_root(&rule, Path::new(r"C:\Windows")).is_err());
  }
}
