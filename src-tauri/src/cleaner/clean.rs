use crate::cleaner::platform::{
  empty_recycle_bin, env_path, is_critical_or_ancestor, is_reparse_point, is_user_admin, is_within,
  metadata_is_reparse_point, normalize_for_compare, now_millis, recycle_bin_info,
};
use crate::cleaner::exclusions;
use crate::cleaner::rules::{expand_rule_paths, find_rule};
use crate::cleaner::scan::measure_paths;
use crate::cleaner::types::{CleanMethod, CleanResult, CleanedItemResult, CleanupRule};
use rayon::prelude::*;
#[cfg(windows)]
use std::ffi::c_void;
use std::fs;
#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
#[cfg(windows)]
use windows_sys::Win32::Security::{
  GetFileSecurityW, SetFileSecurityW, DACL_SECURITY_INFORMATION, GROUP_SECURITY_INFORMATION,
  OWNER_SECURITY_INFORMATION,
};

const MAX_FAILURE_MESSAGES: usize = 40;
const ROOT_RECYCLE_MIN_CHILDREN: usize = 64;

pub struct FailureSink {
  pub count: u64,
  pub messages: Vec<String>,
}

impl FailureSink {
  pub(crate) fn new() -> Self {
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

  pub(crate) fn merge(&mut self, other: FailureSink) {
    self.count = self.count.saturating_add(other.count);
    self.messages.extend(other.messages);
    self.messages.truncate(MAX_FAILURE_MESSAGES);
  }
}

fn display_path(path: &Path) -> String {
  let text = path.to_string_lossy();
  text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

fn clear_readonly(entry: &DeleteEntry, failures: &mut FailureSink) {
  if !entry.readonly {
    return;
  }

  let Ok(metadata) = fs::symlink_metadata(&entry.path) else {
    return;
  };

  let mut permissions = metadata.permissions();
  if permissions.readonly() {
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    if let Err(error) = fs::set_permissions(&entry.path, permissions) {
      failures.record(format!(
        "无法取消只读属性 {}：{error}",
        display_path(&entry.path)
      ));
    }
  }
}

struct DeleteEntry {
  path: PathBuf,
  is_dir: bool,
  bytes: u64,
  readonly: bool,
  depth: usize,
}

fn collect_delete_entries(
  root: &Path,
  include_root: bool,
  failures: &mut FailureSink,
) -> Vec<DeleteEntry> {
  let Ok(root_metadata) = fs::symlink_metadata(root) else {
    return Vec::new();
  };

  if metadata_is_reparse_point(&root_metadata) {
    if include_root {
      return vec![DeleteEntry {
        path: root.to_path_buf(),
        is_dir: root_metadata.is_dir(),
        bytes: if root_metadata.is_file() {
          root_metadata.len()
        } else {
          0
        },
        readonly: root_metadata.permissions().readonly(),
        depth: 0,
      }];
    }
    return Vec::new();
  }

  let mut entries = Vec::new();

  if include_root {
    entries.push(DeleteEntry {
      path: root.to_path_buf(),
      is_dir: root_metadata.is_dir(),
      bytes: if root_metadata.is_file() {
        root_metadata.len()
      } else {
        0
      },
      readonly: root_metadata.permissions().readonly(),
      depth: 0,
    });
  }

  if !root_metadata.is_dir() {
    return entries;
  }

  let mut stack = vec![(root.to_path_buf(), 0usize)];

  while let Some((directory, depth)) = stack.pop() {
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

      let metadata = match entry.metadata() {
        Ok(metadata) => metadata,
        Err(error) => {
          failures.record(format!("无法读取 {}：{error}", display_path(&path)));
          continue;
        }
      };
      let is_dir = metadata.is_dir();
      let entry = DeleteEntry {
        path: path.clone(),
        is_dir,
        bytes: if is_dir { 0 } else { metadata.len() },
        readonly: metadata.permissions().readonly(),
        depth: depth + 1,
      };

      if metadata_is_reparse_point(&metadata) {
        // 只删除链接本身，绝不跟随到链接目标。
        entries.push(entry);
        continue;
      }

      if is_dir {
        entries.push(entry);
        stack.push((path, depth + 1));
      } else {
        entries.push(entry);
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
  let (file_entries, mut directory_entries): (Vec<&DeleteEntry>, Vec<&DeleteEntry>) =
    entries.iter().partition(|entry| !entry.is_dir);

  let file_outcomes: Vec<(u64, u64, FailureSink)> = file_entries
    .par_iter()
    .map(|entry| {
      let mut local_failures = FailureSink::new();
      let mut file_count = 0u64;
      let mut file_bytes = 0u64;
      clear_readonly(entry, &mut local_failures);

      match fs::remove_file(&entry.path) {
        Ok(()) => {
          file_count = 1;
          file_bytes = entry.bytes;
        }
        Err(_) => {
          if fs::remove_dir(&entry.path).is_err() {
            local_failures.record(format!(
              "无法删除文件 {}（可能被占用）",
              display_path(&entry.path)
            ));
          }
        }
      }

      (file_bytes, file_count, local_failures)
    })
    .collect();

  for (file_bytes, file_count, local_failures) in file_outcomes {
    bytes = bytes.saturating_add(file_bytes);
    files = files.saturating_add(file_count);
    failures.merge(local_failures);
  }

  directory_entries.sort_by_key(|entry| std::cmp::Reverse(entry.depth));
  let mut index = 0;

  while index < directory_entries.len() {
    let depth = directory_entries[index].depth;
    let mut end = index + 1;
    while end < directory_entries.len() && directory_entries[end].depth == depth {
      end += 1;
    }

    let outcomes: Vec<FailureSink> = directory_entries[index..end]
      .par_iter()
      .map(|entry| {
        let mut local_failures = FailureSink::new();
        clear_readonly(entry, &mut local_failures);

        if fs::remove_dir(&entry.path).is_err() && fs::remove_file(&entry.path).is_err() {
          local_failures.record(format!(
            "无法删除目录 {}（可能被占用）",
            display_path(&entry.path)
          ));
        }

        local_failures
      })
      .collect();

    for local_failures in outcomes {
      failures.merge(local_failures);
    }

    index = end;
  }

  (bytes, files)
}

struct DirectChildren {
  paths: Vec<PathBuf>,
  has_reparse: bool,
}

fn list_direct_children(root: &Path, failures: &mut FailureSink) -> DirectChildren {
  let Ok(read) = fs::read_dir(root) else {
    failures.record(format!(
      "无法读取目录 {}（可能没有权限）",
      display_path(root)
    ));
    return DirectChildren {
      paths: Vec::new(),
      has_reparse: false,
    };
  };

  let mut paths = Vec::new();
  let mut has_reparse = false;

  for entry in read.flatten() {
    let Ok(metadata) = entry.metadata() else {
      continue;
    };
    if metadata_is_reparse_point(&metadata) {
      has_reparse = true;
      continue;
    }
    paths.push(entry.path());
  }

  DirectChildren { paths, has_reparse }
}

fn direct_children(root: &Path, failures: &mut FailureSink) -> Vec<PathBuf> {
  list_direct_children(root, failures).paths
}

pub(crate) fn recycle_entry(path: &Path, failures: &mut FailureSink) -> (u64, u64) {
  recycle_entry_with_metrics(path, None, failures)
}

pub(crate) fn recycle_entry_with_metrics(
  path: &Path,
  known_metrics: Option<(u64, u64)>,
  failures: &mut FailureSink,
) -> (u64, u64) {
  let metrics = known_metrics.unwrap_or_else(|| {
    let measured = measure_paths(path, true);
    (measured.bytes, measured.file_count)
  });

  match trash::delete(path) {
    Ok(()) => metrics,
    Err(error) => {
      failures.record(format!("无法移入回收站 {}：{error}", display_path(path)));
      (0, 0)
    }
  }
}

fn recycle_measured_children(
  entries: Vec<(PathBuf, u64, u64)>,
  failures: &mut FailureSink,
) -> (u64, u64) {
  if entries.is_empty() {
    return (0, 0);
  }

  let paths: Vec<&Path> = entries.iter().map(|(path, _, _)| path.as_path()).collect();
  let mut bytes = 0u64;
  let mut files = 0u64;

  if trash::delete_all(paths).is_ok() {
    for (_, item_bytes, item_files) in entries {
      bytes = bytes.saturating_add(item_bytes);
      files = files.saturating_add(item_files);
    }
    return (bytes, files);
  }

  for (path, item_bytes, item_files) in entries {
    if !path.exists() {
      bytes = bytes.saturating_add(item_bytes);
      files = files.saturating_add(item_files);
      continue;
    }

    match trash::delete(&path) {
      Ok(()) => {
        bytes = bytes.saturating_add(item_bytes);
        files = files.saturating_add(item_files);
      }
      Err(error) => {
        failures.record(format!("无法移入回收站 {}：{error}", display_path(&path)));
      }
    }
  }

  (bytes, files)
}

#[cfg(windows)]
struct RootSecurity {
  info: u32,
  descriptor: Vec<u8>,
}

#[cfg(windows)]
fn wide_path(path: &Path) -> Vec<u16> {
  path
    .as_os_str()
    .encode_wide()
    .chain(std::iter::once(0))
    .collect()
}

#[cfg(windows)]
fn capture_root_security(root: &Path) -> Option<RootSecurity> {
  let info = DACL_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION | OWNER_SECURITY_INFORMATION;
  let wide = wide_path(root);
  let mut needed = 0u32;
  unsafe {
    GetFileSecurityW(wide.as_ptr(), info, std::ptr::null_mut(), 0, &mut needed);
  }
  if needed == 0 {
    return None;
  }

  let mut descriptor = vec![0u8; needed as usize];
  let ok = unsafe {
    GetFileSecurityW(
      wide.as_ptr(),
      info,
      descriptor.as_mut_ptr().cast(),
      needed,
      &mut needed,
    )
  };
  if ok == 0 {
    return None;
  }

  Some(RootSecurity { info, descriptor })
}

#[cfg(windows)]
fn restore_root_security(root: &Path, security: &RootSecurity) -> bool {
  let wide = wide_path(root);
  unsafe {
    SetFileSecurityW(
      wide.as_ptr(),
      security.info,
      security.descriptor.as_ptr() as *mut c_void,
    ) != 0
  }
}

#[cfg(windows)]
fn can_create_directory_in(parent: &Path) -> bool {
  let probe = parent.join(format!(
    ".drivetidy-probe-{}-{}",
    std::process::id(),
    now_millis()
  ));

  match fs::create_dir(&probe) {
    Ok(()) => {
      let _ = fs::remove_dir(&probe);
      true
    }
    Err(_) => false,
  }
}

#[cfg(windows)]
fn try_recycle_contents_root(
  root: &Path,
  children: &DirectChildren,
  failures: &mut FailureSink,
) -> Option<(u64, u64)> {
  if children.has_reparse || children.paths.len() < ROOT_RECYCLE_MIN_CHILDREN {
    return None;
  }

  let profile = env_path("USERPROFILE")?;
  if !is_within(root, &profile) {
    return None;
  }

  if !fs::symlink_metadata(root)
    .map(|meta| meta.is_dir())
    .unwrap_or(false)
  {
    return None;
  }

  let parent = root.parent()?;
  let security = capture_root_security(root)?;
  if !can_create_directory_in(parent) {
    return None;
  }

  let measured = measure_paths(root, false);
  if trash::delete(root).is_err() {
    return None;
  }

  if fs::create_dir_all(root).is_err() {
    failures.record(format!(
      "内容已移入回收站，但无法重新创建目录 {}，请手动创建。",
      display_path(root)
    ));
    return Some((measured.bytes, measured.file_count));
  }

  if !restore_root_security(root, &security) {
    failures.record(format!(
      "目录 {} 已重新创建，但恢复原权限失败，请检查目录权限。",
      display_path(root)
    ));
  }

  Some((measured.bytes, measured.file_count))
}

#[cfg(not(windows))]
fn try_recycle_contents_root(
  _root: &Path,
  _children: &DirectChildren,
  _failures: &mut FailureSink,
) -> Option<(u64, u64)> {
  None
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

  let children = direct_children(root, failures);
  let outcomes: Vec<(u64, u64, FailureSink)> = children
    .par_iter()
    .map(|child| {
      let mut local_failures = FailureSink::new();
      let (child_bytes, child_files) = delete_tree(child, true, &mut local_failures);
      (child_bytes, child_files, local_failures)
    })
    .collect();

  for (child_bytes, child_files, local_failures) in outcomes {
    bytes = bytes.saturating_add(child_bytes);
    files = files.saturating_add(child_files);
    failures.merge(local_failures);
  }

  (bytes, files)
}

fn clean_rule_contents_recycle(root: &Path, failures: &mut FailureSink) -> (u64, u64) {
  let children = list_direct_children(root, failures);
  if let Some(result) = try_recycle_contents_root(root, &children, failures) {
    return result;
  }

  let measured: Vec<(PathBuf, u64, u64)> = children
    .paths
    .par_iter()
    .map(|child| {
      let measured = measure_paths(child, true);
      (child.clone(), measured.bytes, measured.file_count)
    })
    .collect();

  recycle_measured_children(measured, failures)
}

fn clean_rule_targets(root: &Path, permanent: bool, failures: &mut FailureSink) -> (u64, u64) {
  if permanent {
    delete_tree(root, true, failures)
  } else {
    recycle_entry(root, failures)
  }
}

/// 清理规则类别树中的一个节点。节点必须在规则的清理路径内，
/// 树里选中的节点会直接清理该节点，而不是清空它的内容。
pub fn clean_rule_tree_path(
  rule: &CleanupRule,
  path: &Path,
  permanent: bool,
) -> Result<(u64, u64, Vec<String>, u64), String> {
  if exclusions::is_excluded(&rule.id) {
    return Err(format!("“{}”已在设置中排除，不会清理。", rule.title));
  }

  if !rule.cleanable || matches!(rule.method, CleanMethod::Manual | CleanMethod::RecycleBin) {
    return Err(format!("“{}”只能通过规则项清理。", rule.title));
  }

  if rule.requires_admin && !is_user_admin() {
    return Err(format!(
      "“{}”需要管理员权限，请以管理员身份重新启动。",
      rule.title
    ));
  }

  let normalized = normalize_for_compare(path);
  let root = expand_rule_paths(rule)
    .into_iter()
    .find(|root| {
      let root_normalized = normalize_for_compare(root);
      normalized == root_normalized || is_within(path, root)
    })
    .ok_or_else(|| format!("{} 不在可清理规则路径内。", display_path(path)))?;
  let is_rule_root = normalized == normalize_for_compare(&root);

  ensure_safe_root(rule, &root)?;
  if is_reparse_point(path) {
    return Err(format!("{} 是符号链接或目录联接，已跳过。", display_path(path)));
  }
  if is_critical_or_ancestor(path) {
    return Err(format!("{} 是受保护的系统路径，已拒绝清理。", display_path(path)));
  }

  let mut failures = FailureSink::new();
  let (bytes, files) = if rule.method == CleanMethod::Contents && is_rule_root {
    // Contents 规则的根目录本身必须保留（部分程序依赖目录存在，且需要保留原 ACL），
    // 在规则树里选中根节点时与主列表行为保持一致：清空内容而不是删除根。
    if permanent {
      clean_rule_contents_permanent(path, &mut failures)
    } else {
      clean_rule_contents_recycle(path, &mut failures)
    }
  } else if permanent {
    delete_tree(path, true, &mut failures)
  } else {
    recycle_entry(path, &mut failures)
  };

  Ok((bytes, files, failures.messages, failures.count))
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
    remaining: failures.count > 0,
  })
}

fn validate_selection(rule_ids: &[String]) -> Result<Vec<&'static CleanupRule>, String> {
  if rule_ids.is_empty() {
    return Err("请先选择要清理的项目。".into());
  }

  let mut rules = Vec::with_capacity(rule_ids.len());

  for id in rule_ids {
    let rule = find_rule(id).ok_or_else(|| format!("未知的清理项目：{id}"))?;
    if exclusions::is_excluded(&rule.id) {
      return Err(format!("“{}”已在设置中排除，不会清理。", rule.title));
    }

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
  fn rule_tree_cleaning_at_root_keeps_root_for_contents_rule() {
    let root = test_root("tree-contents");
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::write(root.join("a.bin"), b"abc").unwrap();
    let rule = rule_for(root.clone(), CleanMethod::Contents);

    let (bytes, files, messages, failures) =
      clean_rule_tree_path(&rule, &root, true).unwrap();

    assert!(root.exists(), "Contents 规则的根目录应保留，只清空内容");
    assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    assert_eq!(bytes, 3);
    assert_eq!(files, 1);
    assert_eq!(failures, 0);
    assert!(messages.is_empty());
    fs::remove_dir_all(root).unwrap();
  }

  #[test]
  fn rule_tree_cleaning_nested_file_removes_only_that_node() {
    let root = test_root("tree-nested");
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::write(root.join("nested").join("a.bin"), b"abcd").unwrap();
    let rule = rule_for(root.clone(), CleanMethod::Contents);
    let child = root.join("nested");

    let (bytes, files, messages, failures) =
      clean_rule_tree_path(&rule, &child, true).unwrap();

    assert!(!child.exists());
    assert!(root.exists());
    assert_eq!(bytes, 4);
    assert_eq!(files, 1);
    assert_eq!(failures, 0);
    assert!(messages.is_empty());
    fs::remove_dir_all(root).unwrap();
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

  #[cfg(windows)]
  #[test]
  fn deleting_tree_removes_junction_without_touching_target() {
    use std::process::Command;

    let target = test_root("junction-target");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("keep.txt"), b"keep").unwrap();

    let parent = test_root("junction-parent");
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

    let mut failures = FailureSink::new();
    delete_tree(&parent, false, &mut failures);

    assert!(!link.exists());
    assert!(target.join("keep.txt").exists());
    assert_eq!(failures.count, 0);

    let _ = fs::remove_dir_all(&parent);
    let _ = fs::remove_dir_all(&target);
  }

  #[cfg(windows)]
  #[test]
  fn directory_security_descriptor_survives_recreation() {
    use std::process::Command;

    let root = test_root("security");
    fs::create_dir_all(&root).unwrap();
    let output = Command::new("icacls")
      .arg(&root)
      .args(["/grant", "*S-1-1-0:(OI)(CI)RX"])
      .output()
      .unwrap();
    assert!(
      output.status.success(),
      "icacls failed: {}",
      String::from_utf8_lossy(&output.stderr)
    );

    let before = capture_root_security(&root).unwrap();
    fs::remove_dir(&root).unwrap();
    fs::create_dir(&root).unwrap();
    assert!(restore_root_security(&root, &before));
    let after = capture_root_security(&root).unwrap();
    // Windows 会把 SE_DACL_AUTO_INHERITED 等控制位规范化；比较权限主体即可。
    let mut expected = before.descriptor;
    let mut actual = after.descriptor;
    expected[2..4].fill(0);
    actual[2..4].fill(0);
    assert_eq!(expected, actual);

    let _ = fs::remove_dir_all(&root);
  }

  #[cfg(windows)]
  #[test]
  #[ignore = "touches the real Windows Recycle Bin"]
  fn recycling_many_children_keeps_root_and_purges_test_item() {
    let root = test_root("recycle-root");
    fs::create_dir_all(&root).unwrap();
    for index in 0..ROOT_RECYCLE_MIN_CHILDREN + 6 {
      fs::write(root.join(format!("file-{index}.bin")), b"x").unwrap();
    }

    let started = std::time::Instant::now();
    let rule = rule_for(root.clone(), CleanMethod::Contents);
    let result = clean_rule(&rule, false).unwrap();
    println!("recycle root elapsed: {:?}", started.elapsed());

    assert!(root.exists(), "根目录应被重新创建");
    assert_eq!(result.bytes, (ROOT_RECYCLE_MIN_CHILDREN + 6) as u64);
    assert_eq!(result.file_count, (ROOT_RECYCLE_MIN_CHILDREN + 6) as u64);
    assert_eq!(result.failed_count, 0);
    assert_eq!(fs::read_dir(&root).unwrap().count(), 0);

    let name = root.file_name().unwrap().to_os_string();
    let items: Vec<_> = trash::os_limited::list()
      .unwrap()
      .into_iter()
      .filter(|item| item.name == name)
      .collect();
    assert_eq!(items.len(), 1, "应将根目录作为一个回收站项目");
    trash::os_limited::purge_all(&items).unwrap();

    let leftovers: Vec<_> = trash::os_limited::list()
      .unwrap()
      .into_iter()
      .filter(|item| {
        item
          .name
          .to_string_lossy()
          .starts_with("drivetidy-test-clean-recycle-root-")
      })
      .collect();
    if !leftovers.is_empty() {
      trash::os_limited::purge_all(&leftovers).unwrap();
    }

    let _ = fs::remove_dir_all(&root);
  }
}
