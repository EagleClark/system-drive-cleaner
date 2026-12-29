use crate::cleaner::clean::{clean_rule_tree_path, delete_tree, FailureSink};
use crate::cleaner::platform::{
  env_path, is_critical_or_ancestor, is_reparse_point, is_within, metadata_is_reparse_point,
  modified_millis, normalize_for_compare, normalize_lexical, now_millis, path_is_same_or_ancestor,
};
use crate::cleaner::rules::{all_rules, expand_rule_paths, find_rule};
use crate::cleaner::scan::{measure_paths, measure_paths_with_cancel};
use crate::cleaner::types::{
  AiCandidate, AiTreeChildren, CleanMethod, CleanResult, CleanedItemResult, RiskLevel,
};
use rayon::prelude::*;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

const CACHE_MIN_BYTES: u64 = 24 * 1024 * 1024;
const CACHE_MIN_AGE_DAYS: u64 = 30;
const LARGE_DIR_MIN_BYTES: u64 = 512 * 1024 * 1024;
const LARGE_FILE_MIN_BYTES: u64 = 50 * 1024 * 1024;
pub const DEFAULT_LARGE_FILE_SCAN_BYTES: u64 = 500 * 1024 * 1024;
pub const MIN_LARGE_FILE_SCAN_BYTES: u64 = 50 * 1024 * 1024;
pub const MAX_LARGE_FILE_SCAN_BYTES: u64 = 10240 * 1024 * 1024;
const LARGE_FILE_MIN_AGE_DAYS: u64 = 14;
const CACHE_CANDIDATE_LIMIT: usize = 20;
const LARGE_DIR_CANDIDATE_LIMIT: usize = 20;
const FILE_CANDIDATE_LIMIT: usize = 12;
const TOTAL_CANDIDATE_LIMIT: usize = 52;
const LARGE_FILE_SCAN_LIMIT: usize = 100;
const TREE_CHILD_LIMIT: usize = 200;

/// 校验前端传入的大文件阈值；未提供时使用默认的 500 MB。
pub fn normalize_large_file_threshold(value: Option<u64>) -> Result<u64, String> {
  let bytes = value.unwrap_or(DEFAULT_LARGE_FILE_SCAN_BYTES);
  if !(MIN_LARGE_FILE_SCAN_BYTES..=MAX_LARGE_FILE_SCAN_BYTES).contains(&bytes) {
    return Err("大文件阈值必须在 50 MB 到 10240 MB 之间。".into());
  }
  Ok(bytes)
}

#[derive(Default)]
pub struct CandidateStore(pub Mutex<Vec<AiCandidate>>);

impl CandidateStore {
  pub fn replace(&self, candidates: Vec<AiCandidate>) {
    let mut guard = self
      .0
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    *guard = candidates;
  }

  pub fn find(&self, ids: &[String]) -> Vec<AiCandidate> {
    let guard = self
      .0
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    ids
      .iter()
      .filter_map(|id| guard.iter().find(|candidate| &candidate.id == id).cloned())
      .collect()
  }

  pub fn find_one(&self, id: &str) -> Option<AiCandidate> {
    let guard = self
      .0
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.iter().find(|candidate| candidate.id == id).cloned()
  }

  pub fn upsert(&self, items: Vec<AiCandidate>) {
    let mut guard = self
      .0
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    for item in items {
      if let Some(existing) = guard.iter_mut().find(|entry| entry.id == item.id) {
        *existing = item;
      } else {
        guard.push(item);
      }
    }
  }

  pub fn remove(&self, ids: &[String]) {
    let mut guard = self
      .0
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.retain(|candidate| !ids.contains(&candidate.id));
  }
}

fn stable_id(path: &Path) -> String {
  let normalized = normalize_lexical(path);
  let mut hash = 0xcbf2_9ce4_8422_2325u64;

  for byte in normalized.as_bytes() {
    hash ^= u64::from(*byte);
    hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
  }

  format!("cand-{hash:016x}")
}

fn age_days(modified_at: u64, now: u64) -> u64 {
  now.saturating_sub(modified_at) / 86_400_000
}

fn looks_like_cache_name(name: &str) -> bool {
  let lower = name.to_lowercase();

  lower.contains("cache")
    || lower.contains("temp")
    || lower.contains("log")
    || lower.contains("crash")
    || lower.contains("dump")
    || lower.contains("backup")
    || lower == "old"
    || lower.ends_with("-old")
    || lower.ends_with("_old")
}

fn builtin_cache_roots() -> &'static [String] {
  static ROOTS: OnceLock<Vec<String>> = OnceLock::new();
  ROOTS.get_or_init(|| {
    let mut roots = Vec::new();

    for rule in all_rules() {
      if !rule.cleanable || rule.method == CleanMethod::RecycleBin {
        continue;
      }

      for path in expand_rule_paths(rule) {
        roots.push(normalize_lexical(&path));
      }
    }

    roots
  })
}

fn is_under_any(path: &Path, roots: &[String]) -> bool {
  let normalized = normalize_lexical(path);
  roots
    .iter()
    .any(|root| path_is_same_or_ancestor(root, &normalized))
}

fn skip_cache_traversal(base: &Path, path: &Path) -> bool {
  let relative = match path.strip_prefix(base) {
    Ok(relative) => relative.to_string_lossy().replace('/', "\\").to_lowercase(),
    Err(_) => return true,
  };

  matches!(
    relative.as_str(),
    "programs"
      | "packages"
      | "connecteddevicesplatform"
      | "microsoft\\windows"
      | "microsoft\\edge"
      | "google\\chrome"
      | "mozilla\\firefox"
      | "temp"
      | "d3dscache"
      | "crashdumps"
      | "nvidia"
      | "pnpm"
      | "npm-cache"
      | "pip"
      | "yarn"
      | "code"
      | "drivetidy"
  )
}

struct CandidateCollector {
  candidates: Vec<AiCandidate>,
  seen: HashSet<String>,
  builtin_roots: Vec<String>,
  now: u64,
}

impl CandidateCollector {
  fn new() -> Self {
    Self {
      candidates: Vec::new(),
      seen: HashSet::new(),
      builtin_roots: builtin_cache_roots().to_vec(),
      now: now_millis(),
    }
  }

  #[allow(clippy::too_many_arguments)]
  fn push(
    &mut self,
    path: &Path,
    name: String,
    kind: &str,
    source: &str,
    bytes: u64,
    file_count: u64,
    modified_at: u64,
    extension: Option<String>,
  ) {
    self.push_with_risk(
      path,
      name,
      kind,
      source,
      bytes,
      file_count,
      modified_at,
      extension,
      None,
    );
  }

  #[allow(clippy::too_many_arguments)]
  fn push_with_risk(
    &mut self,
    path: &Path,
    name: String,
    kind: &str,
    source: &str,
    bytes: u64,
    file_count: u64,
    modified_at: u64,
    extension: Option<String>,
    risk: Option<RiskLevel>,
  ) {
    let normalized = normalize_lexical(path);
    if !self.seen.insert(normalized) {
      return;
    }

    let display = path
      .to_string_lossy()
      .strip_prefix(r"\\?\")
      .map(str::to_string)
      .unwrap_or_else(|| path.to_string_lossy().to_string());

    self.candidates.push(AiCandidate {
      id: stable_id(path),
      name,
      path: display,
      kind: kind.into(),
      source: source.into(),
      risk,
      size_bytes: bytes,
      file_count,
      modified_at,
      age_days: age_days(modified_at, self.now),
      extension,
    });
  }
}

fn collect_cache_candidates(base: &Path, collector: &mut CandidateCollector, cancel: &AtomicBool) {
  let mut stack: Vec<(PathBuf, usize)> = vec![(base.to_path_buf(), 0)];

  while let Some((directory, depth)) = stack.pop() {
    if cancel.load(Ordering::Relaxed) {
      return;
    }

    if depth >= 4 {
      continue;
    }

    let Ok(entries) = fs::read_dir(&directory) else {
      continue;
    };

    for entry in entries.flatten() {
      if cancel.load(Ordering::Relaxed) {
        return;
      }

      let path = entry.path();
      let Ok(metadata) = entry.metadata() else {
        continue;
      };

      if !metadata.is_dir() || metadata_is_reparse_point(&metadata) {
        continue;
      }

      if is_under_any(&path, &collector.builtin_roots) {
        continue;
      }

      if skip_cache_traversal(base, &path) {
        continue;
      }

      let next_depth = depth + 1;
      let name_lower = path
        .file_name()
        .map(|name| name.to_string_lossy().to_lowercase())
        .unwrap_or_default();

      if looks_like_cache_name(&name_lower) {
        let measured = measure_paths_with_cancel(&path, true, Some(cancel));
        let age = age_days(measured.newest_modified_at, collector.now);

        if measured.bytes >= CACHE_MIN_BYTES && age >= CACHE_MIN_AGE_DAYS {
          let relative = path
            .strip_prefix(base)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', " / ");
          collector.push(
            &path,
            relative,
            "folder",
            "疑似应用缓存/日志",
            measured.bytes,
            measured.file_count,
            measured.newest_modified_at,
            None,
          );
        }

        // 缓存目录本身已经足够作为一个候选项，不再向内递归，避免重复计数。
        continue;
      }

      if next_depth < 4 {
        stack.push((path, next_depth));
      }
    }
  }
}

fn large_file_source(extension: &str) -> Option<&'static str> {
  match extension {
    "exe" | "msi" => Some("安装包"),
    "zip" | "rar" | "7z" | "tar" | "gz" => Some("压缩包"),
    "iso" | "img" | "wim" | "esd" => Some("光盘/系统映像"),
    "vhd" | "vhdx" | "vmdk" => Some("虚拟磁盘"),
    "dmp" => Some("转储文件"),
    "log" => Some("日志文件"),
    "bak" | "old" | "tmp" => Some("备份/临时文件"),
    "cab" => Some("更新/驱动包"),
    _ => None,
  }
}

fn collect_large_file_candidates(
  root: &Path,
  collector: &mut CandidateCollector,
  cancel: &AtomicBool,
  large_file_min_bytes: u64,
) {
  if !root.is_dir() {
    return;
  }

  let mut stack = vec![root.to_path_buf()];

  while let Some(directory) = stack.pop() {
    if cancel.load(Ordering::Relaxed) {
      return;
    }

    let Ok(entries) = fs::read_dir(&directory) else {
      continue;
    };

    for entry in entries.flatten() {
      if cancel.load(Ordering::Relaxed) {
        return;
      }

      let path = entry.path();
      let Ok(metadata) = entry.metadata() else {
        continue;
      };

      if metadata_is_reparse_point(&metadata) {
        continue;
      }

      if metadata.is_dir() {
        stack.push(path);
        continue;
      }

      if !metadata.is_file()
        || metadata.len() < LARGE_FILE_MIN_BYTES
        || metadata.len() >= large_file_min_bytes
      {
        continue;
      }

      let Some(extension) = path
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
      else {
        continue;
      };

      let Some(source) = large_file_source(&extension) else {
        continue;
      };

      let modified = modified_millis(&metadata);
      if age_days(modified, collector.now) < LARGE_FILE_MIN_AGE_DAYS {
        continue;
      }

      let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());

      collector.push(
        &path,
        name,
        "file",
        source,
        metadata.len(),
        1,
        modified,
        Some(extension),
      );
    }
  }
}

fn overlaps_builtin_roots(path: &Path, roots: &[String]) -> bool {
  let normalized = normalize_lexical(path);
  roots.iter().any(|root| {
    path_is_same_or_ancestor(root, &normalized) || path_is_same_or_ancestor(&normalized, root)
  })
}

fn large_file_risk(path: &Path, extension: Option<&str>) -> RiskLevel {
  if matches!(
    extension,
    Some("tmp") | Some("log") | Some("dmp")
  ) {
    return RiskLevel::Safe;
  }

  let lower = path.to_string_lossy().to_lowercase();
  if lower.split(['\\', '/']).any(|segment| {
    matches!(
      segment,
      "temp" | "tmp" | "logs" | "log" | "cache" | "caches" | "crashdumps"
    )
  }) {
    RiskLevel::Safe
  } else {
    RiskLevel::Caution
  }
}

fn collect_large_file_scan(
  root: &Path,
  collector: &mut CandidateCollector,
  cancel: &AtomicBool,
  large_file_min_bytes: u64,
) {
  if !root.is_dir() {
    return;
  }

  let mut stack = vec![root.to_path_buf()];
  while let Some(directory) = stack.pop() {
    if cancel.load(Ordering::Relaxed) {
      return;
    }

    let Ok(entries) = fs::read_dir(&directory) else {
      continue;
    };

    for entry in entries.flatten() {
      if cancel.load(Ordering::Relaxed) {
        return;
      }

      let path = entry.path();
      let Ok(metadata) = entry.metadata() else {
        continue;
      };
      if metadata_is_reparse_point(&metadata) {
        continue;
      }
      if metadata.is_dir() {
        stack.push(path);
        continue;
      }
      if !metadata.is_file() || metadata.len() < large_file_min_bytes {
        continue;
      }
      if is_under_any(&path, &collector.builtin_roots) {
        continue;
      }

      let extension = path
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase());
      let risk = large_file_risk(&path, extension.as_deref());
      let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
      let modified = modified_millis(&metadata);
      collector.push_with_risk(
        &path,
        name,
        "file",
        "大文件",
        metadata.len(),
        1,
        modified,
        extension,
        Some(risk),
      );
    }
  }
}

/// 用户目录中达到阈值（默认 500 MB）的独立文件。已经由内置清理规则覆盖的路径
/// 交给规则项处理，不再重复出现在大文件列表里。
pub fn scan_large_files_sync(
  cancel: &AtomicBool,
  large_file_min_bytes: u64,
) -> Result<Vec<AiCandidate>, String> {
  if cancel.load(Ordering::Relaxed) {
    return Err("SCAN_CANCELLED".into());
  }

  let profile = env_path("USERPROFILE").ok_or_else(|| "无法定位当前用户目录。".to_string())?;
  let mut collector = CandidateCollector::new();
  collect_large_file_scan(&profile, &mut collector, cancel, large_file_min_bytes);
  if cancel.load(Ordering::Relaxed) {
    return Err("SCAN_CANCELLED".into());
  }

  let mut files = collector.candidates;
  files.sort_by_key(|candidate| std::cmp::Reverse(candidate.size_bytes));
  files.truncate(LARGE_FILE_SCAN_LIMIT);
  Ok(files)
}

fn skip_large_directory_name(name: &str) -> bool {
  matches!(
    name.to_lowercase().as_str(),
    "appdata"
      | "desktop"
      | "documents"
      | "downloads"
      | "pictures"
      | "videos"
      | "music"
      | "contacts"
      | "favorites"
      | "links"
      | "saved games"
      | "searches"
      | "onedrive"
      | "3d objects"
      | ".ssh"
      | ".gnupg"
      | ".aws"
      | ".azure"
      | ".kube"
      | "programs"
      | "packages"
  )
}

fn is_hidden_directory(name: &str, metadata: &fs::Metadata) -> bool {
  if name.starts_with('.') {
    return true;
  }

  #[cfg(windows)]
  {
    use std::os::windows::fs::MetadataExt;
    metadata.file_attributes() & 2 != 0
  }

  #[cfg(not(windows))]
  {
    let _ = metadata;
    false
  }
}

/// 用户目录和 AppData 下那些名字不明确、但体积很大的目录。
/// 这些目录不一定能清理，交给 AI 辅助判断，并由用户决定是否勾选。
fn collect_large_directory_candidates(
  base: &Path,
  label: &str,
  only_hidden: bool,
  min_bytes: u64,
  collector: &mut CandidateCollector,
  cancel: &AtomicBool,
) {
  let Ok(read) = fs::read_dir(base) else {
    return;
  };
  let mut children: Vec<(PathBuf, String)> = Vec::new();

  for entry in read.flatten() {
    if cancel.load(Ordering::Relaxed) {
      return;
    }
    let path = entry.path();
    let Ok(metadata) = entry.metadata() else {
      continue;
    };
    if !metadata.is_dir() || metadata_is_reparse_point(&metadata) {
      continue;
    }

    let name = entry.file_name().to_string_lossy().to_string();
    if (only_hidden && !is_hidden_directory(&name, &metadata))
      || skip_large_directory_name(&name)
      || overlaps_builtin_roots(&path, &collector.builtin_roots)
      || ensure_safe_candidate(&path).is_err()
    {
      continue;
    }

    children.push((path, name));
  }

  let measured: Vec<(PathBuf, String, u64, u64, u64)> = children
    .par_iter()
    .filter_map(|(path, name)| {
      if cancel.load(Ordering::Relaxed) {
        return None;
      }
      let measured = measure_paths_with_cancel(path, true, Some(cancel));
      if cancel.load(Ordering::Relaxed) || measured.bytes < min_bytes {
        return None;
      }
      Some((
        path.clone(),
        name.clone(),
        measured.bytes,
        measured.file_count,
        measured.newest_modified_at,
      ))
    })
    .collect();

  for (path, name, bytes, file_count, modified_at) in measured {
    if cancel.load(Ordering::Relaxed) {
      return;
    }
    let display_name = if label.is_empty() {
      name
    } else {
      format!("{label} / {name}")
    };
    collector.push(
      &path,
      display_name,
      "folder",
      "大目录",
      bytes,
      file_count,
      modified_at,
      None,
    );
  }
}

fn finish_candidates(
  cache: Vec<AiCandidate>,
  large_directories: Vec<AiCandidate>,
  files: Vec<AiCandidate>,
) -> Vec<AiCandidate> {
  let mut cache = dedupe_candidates(cache);
  cache.sort_by_key(|candidate| std::cmp::Reverse(candidate.size_bytes));
  cache.truncate(CACHE_CANDIDATE_LIMIT);

  let mut large_directories = dedupe_candidates(large_directories);
  large_directories.sort_by_key(|candidate| std::cmp::Reverse(candidate.size_bytes));
  large_directories.truncate(LARGE_DIR_CANDIDATE_LIMIT);

  let mut files = dedupe_candidates(files);
  files.sort_by_key(|candidate| std::cmp::Reverse(candidate.size_bytes));
  files.truncate(FILE_CANDIDATE_LIMIT);

  let mut combined = cache;
  combined.extend(large_directories);
  combined.extend(files);
  let mut combined = dedupe_candidates(combined);
  combined.sort_by_key(|candidate| std::cmp::Reverse(candidate.size_bytes));
  combined.truncate(TOTAL_CANDIDATE_LIMIT);
  combined
}

fn dedupe_candidates(candidates: Vec<AiCandidate>) -> Vec<AiCandidate> {
  let mut seen = HashSet::new();
  candidates
    .into_iter()
    .filter(|candidate| seen.insert(candidate.id.clone()))
    .collect()
}

/// 从 AppData 中寻找长期未变化的大缓存/日志、用户目录和 AppData 下的
/// 未分类大目录，以及 Downloads/Desktop 中较大的旧安装包、压缩包和镜像。
/// 只读取元数据，不读取文件内容。
pub fn scan_candidates_sync(
  cancel: &AtomicBool,
  large_file_min_bytes: u64,
) -> Result<Vec<AiCandidate>, String> {
  if cancel.load(Ordering::Relaxed) {
    return Err("SCAN_CANCELLED".into());
  }

  let cache_bases: Vec<PathBuf> = ["LOCALAPPDATA", "APPDATA"]
    .iter()
    .filter_map(|variable| env_path(variable))
    .collect();
  let cache_candidates: Vec<AiCandidate> = cache_bases
    .par_iter()
    .flat_map_iter(|base| {
      let mut collector = CandidateCollector::new();
      collect_cache_candidates(base, &mut collector, cancel);
      collector.candidates
    })
    .collect();

  if cancel.load(Ordering::Relaxed) {
    return Err("SCAN_CANCELLED".into());
  }

  let mut large_dir_bases: Vec<(PathBuf, &str, bool)> = Vec::new();
  if let Some(base) = env_path("LOCALAPPDATA") {
    large_dir_bases.push((base, "Local", false));
  }
  if let Some(base) = env_path("APPDATA") {
    large_dir_bases.push((base, "Roaming", false));
  }
  if let Some(base) = env_path("USERPROFILE") {
    large_dir_bases.push((base, "用户目录", true));
  }
  let large_dir_candidates: Vec<AiCandidate> = large_dir_bases
    .par_iter()
    .flat_map_iter(|(base, label, only_hidden)| {
      let mut collector = CandidateCollector::new();
      collect_large_directory_candidates(
        base,
        label,
        *only_hidden,
        LARGE_DIR_MIN_BYTES,
        &mut collector,
        cancel,
      );
      collector.candidates
    })
    .collect();

  if cancel.load(Ordering::Relaxed) {
    return Err("SCAN_CANCELLED".into());
  }

  let file_roots: Vec<PathBuf> = env_path("USERPROFILE")
    .map(|profile| {
      ["Downloads", "Desktop"]
        .iter()
        .map(|child| profile.join(child))
        .collect()
    })
    .unwrap_or_default();
  let file_candidates: Vec<AiCandidate> = file_roots
    .par_iter()
    .flat_map_iter(|root| {
      let mut collector = CandidateCollector::new();
      collect_large_file_candidates(root, &mut collector, cancel, large_file_min_bytes);
      collector.candidates
    })
    .collect();

  if cancel.load(Ordering::Relaxed) {
    return Err("SCAN_CANCELLED".into());
  }

  Ok(finish_candidates(
    cache_candidates,
    large_dir_candidates,
    file_candidates,
  ))
}

pub fn candidate_ids(store: &CandidateStore, ids: &[String]) -> Result<Vec<AiCandidate>, String> {
  if ids.is_empty() {
    return Err("请先选择至少一个候选项。".into());
  }

  let mut seen = HashSet::new();
  let mut result = Vec::new();

  for id in ids {
    if !seen.insert(id.clone()) {
      continue;
    }

    let mut matches = store.find(std::slice::from_ref(id));
    let Some(candidate) = matches.pop() else {
      return Err("候选项已过期，请重新扫描后再试。".into());
    };
    result.push(candidate);
  }

  Ok(result)
}

pub fn rule_tree_children(
  store: &CandidateStore,
  rule_id: &str,
) -> Result<AiTreeChildren, String> {
  let rule = find_rule(rule_id).ok_or_else(|| "清理规则不存在。".to_string())?;
  let now = now_millis();
  let mut items = Vec::new();

  for path in expand_rule_paths(rule) {
    if is_reparse_point(&path) {
      continue;
    }

    let Ok(metadata) = fs::symlink_metadata(&path) else {
      continue;
    };
    if metadata_is_reparse_point(&metadata) {
      continue;
    }

    let (kind, bytes, file_count, modified_at, extension) = if metadata.is_dir() {
      let measured = measure_paths(&path, true);
      let modified_at = if measured.newest_modified_at > 0 {
        measured.newest_modified_at
      } else {
        modified_millis(&metadata)
      };
      (
        "folder",
        measured.bytes,
        measured.file_count,
        modified_at,
        None,
      )
    } else if metadata.is_file() {
      (
        "file",
        metadata.len(),
        1,
        modified_millis(&metadata),
        path
          .extension()
          .map(|value| value.to_string_lossy().to_lowercase()),
      )
    } else {
      continue;
    };

    let name = path
      .file_name()
      .map(|value| value.to_string_lossy().to_string())
      .unwrap_or_else(|| path.to_string_lossy().to_string());
    items.push(AiCandidate {
      id: stable_id(&path),
      name,
      path: display_candidate_path(&path),
      kind: kind.into(),
      source: "清理规则".into(),
      risk: None,
      size_bytes: bytes,
      file_count,
      modified_at,
      age_days: age_days(modified_at, now),
      extension,
    });
  }

  if items.is_empty() {
    return Err("该规则当前没有匹配的实际路径。".into());
  }

  items.sort_by(|left, right| {
    right
      .size_bytes
      .cmp(&left.size_bytes)
      .then_with(|| left.name.cmp(&right.name))
  });
  let truncated = items.len() > TREE_CHILD_LIMIT;
  items.truncate(TREE_CHILD_LIMIT);
  store.upsert(items.clone());
  Ok(AiTreeChildren { items, truncated })
}

fn ensure_safe_candidate(path: &Path) -> Result<(), String> {
  let profile = env_path("USERPROFILE").ok_or_else(|| "无法定位当前用户目录。".to_string())?;

  if !is_within(path, &profile) {
    return Err(format!(
      "{} 不在当前用户目录内，已拒绝清理。",
      path.display()
    ));
  }

  if is_critical_or_ancestor(path) {
    return Err(format!(
      "{} 是受保护的系统或用户路径，已拒绝清理。",
      path.display()
    ));
  }

  if let Some(local) = env_path("LOCALAPPDATA") {
    let normalized = normalize_for_compare(path);
    for name in ["DriveTidy", "PurgePop", "com.eagleclark.drivetidy"] {
      let app_data = normalize_for_compare(&local.join(name));
      if path_is_same_or_ancestor(&app_data, &normalized) {
        return Err("不能清理 C: 删删乐 自己的数据目录。".into());
      }
    }
  }

  if is_reparse_point(path) {
    return Err(format!("{} 是符号链接或目录联接，已跳过。", path.display()));
  }

  Ok(())
}

fn display_candidate_path(path: &Path) -> String {
  path
    .to_string_lossy()
    .strip_prefix(r"\\?\")
    .map(str::to_string)
    .unwrap_or_else(|| path.to_string_lossy().to_string())
}

pub fn tree_children(store: &CandidateStore, parent_id: &str) -> Result<AiTreeChildren, String> {
  let parent = store
    .find_one(parent_id)
    .ok_or_else(|| "目录树节点已过期，请重新查找候选。".to_string())?;

  if parent.kind != "folder" {
    return Err("只有文件夹节点可以展开目录树。".into());
  }

  let parent_path = Path::new(&parent.path);
  let rule_tree = parent.source == "清理规则" || parent.source == "规则树";
  if !rule_tree {
    ensure_safe_candidate(parent_path)?;
  }
  let read =
    fs::read_dir(parent_path).map_err(|error| format!("无法读取目录 {}：{error}", parent.path))?;
  let now = now_millis();
  let own_data: Vec<String> = env_path("LOCALAPPDATA")
    .map(|local| {
      ["DriveTidy", "PurgePop", "com.eagleclark.drivetidy"]
        .iter()
        .map(|name| normalize_lexical(&local.join(name)))
        .collect()
    })
    .unwrap_or_default();
  let mut jobs: Vec<(PathBuf, String, fs::Metadata)> = Vec::new();

  for entry in read.flatten() {
    let Ok(metadata) = entry.metadata() else {
      continue;
    };
    if metadata_is_reparse_point(&metadata) {
      continue;
    }

    let path = entry.path();
    if own_data
      .iter()
      .any(|own| path_is_same_or_ancestor(own, &normalize_lexical(&path)))
    {
      continue;
    }

    jobs.push((
      path,
      entry.file_name().to_string_lossy().to_string(),
      metadata,
    ));
  }

  let items: Vec<AiCandidate> = jobs
    .par_iter()
    .filter_map(|(path, name, metadata)| {
      let (kind, bytes, file_count, modified_at, extension) = if metadata.is_dir() {
        let measured = measure_paths(path, true);
        let modified_at = if measured.newest_modified_at > 0 {
          measured.newest_modified_at
        } else {
          modified_millis(metadata)
        };
        (
          "folder",
          measured.bytes,
          measured.file_count,
          modified_at,
          None,
        )
      } else if metadata.is_file() {
        (
          "file",
          metadata.len(),
          1,
          modified_millis(metadata),
          path
            .extension()
            .map(|value| value.to_string_lossy().to_lowercase()),
        )
      } else {
        return None;
      };

      Some(AiCandidate {
        id: stable_id(path),
        name: name.clone(),
        path: display_candidate_path(path),
        kind: kind.into(),
        source: if rule_tree { "规则树" } else { "目录树" }.into(),
        risk: None,
        size_bytes: bytes,
        file_count,
        modified_at,
        age_days: age_days(modified_at, now),
        extension,
      })
    })
    .collect();

  let mut items = items;
  items.sort_by(|left, right| {
    right
      .size_bytes
      .cmp(&left.size_bytes)
      .then_with(|| left.name.cmp(&right.name))
  });
  let truncated = items.len() > TREE_CHILD_LIMIT;
  items.truncate(TREE_CHILD_LIMIT);
  store.upsert(items.clone());

  Ok(AiTreeChildren { items, truncated })
}

pub fn clean_candidates(
  store: &CandidateStore,
  ids: &[String],
  permanent: bool,
) -> Result<CleanResult, String> {
  let candidates = candidate_ids(store, ids)?;
  let mut items = Vec::with_capacity(candidates.len());
  let mut messages = Vec::new();
  let mut total_bytes = 0u64;
  let mut total_files = 0u64;
  let mut total_failures = 0u64;

  if permanent {
    for candidate in &candidates {
      let path = Path::new(&candidate.path);
      let mut failures = FailureSink::new();
      let mut item_bytes = 0u64;
      let mut item_files = 0u64;

      if let Err(error) = ensure_safe_candidate(path) {
        failures.record(error);
      } else if !path.exists() {
        failures.record(format!("{} 已不存在，跳过。", candidate.path));
      } else {
        let (bytes, files) = delete_tree(path, true, &mut failures);
        item_bytes = bytes;
        item_files = files;
      }

      total_bytes = total_bytes.saturating_add(item_bytes);
      total_files = total_files.saturating_add(item_files);
      total_failures = total_failures.saturating_add(failures.count);
      messages.extend(failures.messages);
      items.push(CleanedItemResult {
        id: candidate.id.clone(),
        title: candidate.name.clone(),
        bytes: item_bytes,
        file_count: item_files,
        failed_count: failures.count,
        mode: "permanent".into(),
        remaining: path.exists(),
      });
    }
  } else {
    let mut failures: Vec<FailureSink> =
      (0..candidates.len()).map(|_| FailureSink::new()).collect();
    let mut results: Vec<Option<CleanedItemResult>> = (0..candidates.len()).map(|_| None).collect();
    let mut pending = Vec::new();

    for (index, candidate) in candidates.iter().enumerate() {
      let path = Path::new(&candidate.path);
      if let Err(error) = ensure_safe_candidate(path) {
        failures[index].record(error);
      } else if !path.exists() {
        failures[index].record(format!("{} 已不存在，跳过。", candidate.path));
      } else {
        pending.push(index);
        continue;
      }

      results[index] = Some(CleanedItemResult {
        id: candidate.id.clone(),
        title: candidate.name.clone(),
        bytes: 0,
        file_count: 0,
        failed_count: failures[index].count,
        mode: "recycle".into(),
        remaining: path.exists(),
      });
    }

    let batch_ok = pending.is_empty() || {
      let paths: Vec<&Path> = pending
        .iter()
        .map(|index| Path::new(&candidates[*index].path))
        .collect();
      trash::delete_all(paths).is_ok()
    };

    for index in pending {
      let candidate = &candidates[index];
      let path = Path::new(&candidate.path);
      let mut success = batch_ok || !path.exists();

      if !success {
        match trash::delete(path) {
          Ok(()) => success = true,
          Err(error) => {
            failures[index].record(format!("无法移入回收站 {}：{error}", candidate.path))
          }
        }
      }

      let (item_bytes, item_files) = if success {
        (candidate.size_bytes, candidate.file_count)
      } else {
        (0, 0)
      };
      results[index] = Some(CleanedItemResult {
        id: candidate.id.clone(),
        title: candidate.name.clone(),
        bytes: item_bytes,
        file_count: item_files,
        failed_count: failures[index].count,
        mode: "recycle".into(),
        remaining: !success,
      });
      total_bytes = total_bytes.saturating_add(item_bytes);
      total_files = total_files.saturating_add(item_files);
    }

    for (index, result) in results.into_iter().enumerate() {
      let result = result.expect("candidate result must be initialized");
      let failure_sink = std::mem::replace(&mut failures[index], FailureSink::new());
      total_failures = total_failures.saturating_add(failure_sink.count);
      messages.extend(failure_sink.messages);
      items.push(result);
    }
  }

  let removed: Vec<String> = items
    .iter()
    .filter(|item| !item.remaining)
    .map(|item| item.id.clone())
    .collect();
  store.remove(&removed);

  Ok(CleanResult {
    bytes: total_bytes,
    file_count: total_files,
    failed_count: total_failures,
    messages: messages.into_iter().take(40).collect(),
    items,
    history_id: 0,
  })
}

pub struct RuleTreeCleanOutcome {
  pub result: CleanResult,
  pub rule_result: CleanResult,
}

pub fn clean_rule_tree_candidates_detailed(
  store: &CandidateStore,
  ids: &[String],
  permanent: bool,
) -> Result<RuleTreeCleanOutcome, String> {
  let candidates = candidate_ids(store, ids)?;
  let mut items = Vec::with_capacity(candidates.len());
  let mut rule_items: Vec<CleanedItemResult> = Vec::new();
  let mut messages = Vec::new();
  let mut total_bytes = 0u64;
  let mut total_files = 0u64;
  let mut total_failures = 0u64;

  for candidate in &candidates {
    let path = Path::new(&candidate.path);
    let mut failures = FailureSink::new();
    let mut item_bytes = 0u64;
    let mut item_files = 0u64;

    if !matches!(candidate.source.as_str(), "清理规则" | "规则树") {
      failures.record("该节点不是规则类别树节点，已拒绝清理。".into());
    } else {
      let rule = all_rules().iter().find(|rule| {
        rule.cleanable
          && !matches!(rule.method, CleanMethod::Manual | CleanMethod::RecycleBin)
          && expand_rule_paths(rule).iter().any(|root| {
            let path_normalized = normalize_for_compare(path);
            let root_normalized = normalize_for_compare(root);
            path_normalized == root_normalized || is_within(path, root)
          })
      });

      match rule {
        Some(rule) => {
          let outcome = clean_rule_tree_path(rule, path, permanent);
          match outcome {
            Ok((bytes, files, path_messages, failed_count)) => {
              item_bytes = bytes;
              item_files = files;
              failures.count = failed_count;
              failures.messages.extend(path_messages);
            }
            Err(error) => failures.record(error),
          }

          if let Some(existing) = rule_items.iter_mut().find(|item| item.id == rule.id) {
            existing.bytes = existing.bytes.saturating_add(item_bytes);
            existing.file_count = existing.file_count.saturating_add(item_files);
            existing.failed_count = existing.failed_count.saturating_add(failures.count);
          } else {
            rule_items.push(CleanedItemResult {
              id: rule.id.clone(),
              title: rule.title.clone(),
              bytes: item_bytes,
              file_count: item_files,
              failed_count: failures.count,
              mode: if permanent { "permanent" } else { "recycle" }.into(),
              remaining: failures.count > 0,
            });
          }
        }
        None => failures.record(format!(
          "{} 不在可清理的规则路径内。",
          candidate.path
        )),
      }
    }

    total_bytes = total_bytes.saturating_add(item_bytes);
    total_files = total_files.saturating_add(item_files);
    total_failures = total_failures.saturating_add(failures.count);
    messages.extend(failures.messages);
    items.push(CleanedItemResult {
      id: candidate.id.clone(),
      title: candidate.name.clone(),
      bytes: item_bytes,
      file_count: item_files,
      failed_count: failures.count,
      mode: if permanent { "permanent" } else { "recycle" }.into(),
      remaining: path.exists(),
    });
  }

  let removed: Vec<String> = items
    .iter()
    .filter(|item| !item.remaining)
    .map(|item| item.id.clone())
    .collect();
  store.remove(&removed);

  let result = CleanResult {
    bytes: total_bytes,
    file_count: total_files,
    failed_count: total_failures,
    messages: messages.into_iter().take(40).collect(),
    items,
    history_id: 0,
  };
  let rule_result = CleanResult {
    bytes: rule_items.iter().fold(0u64, |total, item| total.saturating_add(item.bytes)),
    file_count: rule_items
      .iter()
      .fold(0u64, |total, item| total.saturating_add(item.file_count)),
    failed_count: rule_items
      .iter()
      .fold(0u64, |total, item| total.saturating_add(item.failed_count)),
    messages: Vec::new(),
    items: rule_items,
    history_id: 0,
  };
  Ok(RuleTreeCleanOutcome {
    result,
    rule_result,
  })
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::platform::test_temp_path;

  #[test]
  fn cache_name_detection_is_conservative_but_helpful() {
    assert!(looks_like_cache_name("Cache"));
    assert!(looks_like_cache_name("Code Cache"));
    assert!(looks_like_cache_name("crashpad"));
    assert!(looks_like_cache_name("logs"));
    assert!(!looks_like_cache_name("Chrome"));
    assert!(!looks_like_cache_name("settings"));
  }

  #[test]
  fn large_file_threshold_defaults_and_bounds() {
    assert_eq!(
      normalize_large_file_threshold(None).unwrap(),
      DEFAULT_LARGE_FILE_SCAN_BYTES
    );
    assert_eq!(
      normalize_large_file_threshold(Some(MIN_LARGE_FILE_SCAN_BYTES)).unwrap(),
      MIN_LARGE_FILE_SCAN_BYTES
    );
    assert_eq!(
      normalize_large_file_threshold(Some(MAX_LARGE_FILE_SCAN_BYTES)).unwrap(),
      MAX_LARGE_FILE_SCAN_BYTES
    );
    assert!(normalize_large_file_threshold(Some(MIN_LARGE_FILE_SCAN_BYTES - 1)).is_err());
    assert!(normalize_large_file_threshold(Some(MAX_LARGE_FILE_SCAN_BYTES + 1)).is_err());
  }

  #[test]
  fn cancelled_candidate_scan_returns_error() {
    let cancel = AtomicBool::new(true);
    assert_eq!(
      scan_candidates_sync(&cancel, DEFAULT_LARGE_FILE_SCAN_BYTES).unwrap_err(),
      "SCAN_CANCELLED"
    );
  }

  #[test]
  fn stable_id_is_deterministic() {
    let path = Path::new(r"C:\Users\Example\AppData\Local\SomeApp\Cache");
    assert_eq!(stable_id(path), stable_id(path));
    assert!(stable_id(path).starts_with("cand-"));
  }

  #[test]
  fn large_file_risk_uses_directory_and_extension() {
    assert_eq!(
      large_file_risk(
        Path::new(r"C:\Users\Example\Documents\logs\build.pdf"),
        Some("pdf")
      ),
      RiskLevel::Safe
    );
    assert_eq!(
      large_file_risk(
        Path::new(r"C:\Users\Example\Downloads\installer.bin"),
        Some("bin")
      ),
      RiskLevel::Caution
    );
    assert_eq!(
      large_file_risk(
        Path::new(r"C:\Users\Example\Videos\holiday.mp4"),
        Some("mp4")
      ),
      RiskLevel::Caution
    );
    assert_eq!(
      large_file_risk(
        Path::new(r"C:\Users\Example\Downloads\crash.dmp"),
        Some("dmp")
      ),
      RiskLevel::Safe
    );
  }

  #[test]
  fn candidate_inside_user_profile_is_allowed() {
    if env_path("USERPROFILE").is_none() {
      return;
    }

    let file = test_temp_path("candidate").with_extension("tmp");
    fs::write(&file, b"test").unwrap();
    assert!(ensure_safe_candidate(&file).is_ok());
    fs::remove_file(file).unwrap();
  }

  #[test]
  fn system_paths_are_rejected_for_candidates() {
    assert!(ensure_safe_candidate(Path::new(r"C:\Windows\System32")).is_err());
    assert!(ensure_safe_candidate(Path::new(r"C:\Program Files")).is_err());
  }

  #[test]
  fn permanent_candidate_cleanup_removes_file_and_reports_bytes() {
    if env_path("USERPROFILE").is_none() {
      return;
    }

    let file = test_temp_path("candidate-clean").with_extension("tmp");
    fs::write(&file, vec![7u8; 1234]).unwrap();
    let store = CandidateStore::default();
    store.replace(vec![AiCandidate {
      id: "cand-test".into(),
      name: "test.tmp".into(),
      path: file.to_string_lossy().to_string(),
      kind: "file".into(),
      source: "测试".into(),
      risk: None,
      size_bytes: 1234,
      file_count: 1,
      modified_at: now_millis(),
      age_days: 0,
      extension: Some("tmp".into()),
    }]);

    let result = clean_candidates(&store, &["cand-test".to_string()], true).unwrap();

    assert!(!file.exists());
    assert_eq!(result.bytes, 1234);
    assert_eq!(result.file_count, 1);
    assert_eq!(result.failed_count, 0);
    assert!(store.find(&["cand-test".to_string()]).is_empty());
  }

  #[test]
  fn rule_tree_cleanup_removes_a_node_inside_a_rule_path() {
    let root = test_temp_path("rule-tree-clean");
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::write(root.join("nested").join("data.bin"), vec![9u8; 256]).unwrap();

    let store = CandidateStore::default();
    store.replace(vec![AiCandidate {
      id: "rule-tree-node".into(),
      name: root
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default(),
      path: root.to_string_lossy().to_string(),
      kind: "folder".into(),
      source: "规则树".into(),
      risk: None,
      size_bytes: 256,
      file_count: 1,
      modified_at: now_millis(),
      age_days: 0,
      extension: None,
    }]);

    let outcome =
      clean_rule_tree_candidates_detailed(&store, &["rule-tree-node".into()], true).unwrap();
    let result = outcome.result;

    assert!(!root.exists());
    assert_eq!(result.bytes, 256);
    assert_eq!(result.file_count, 1);
    assert_eq!(result.failed_count, 0);
    assert_eq!(outcome.rule_result.items.len(), 1);
    assert_eq!(outcome.rule_result.items[0].id, "user-temp");
    assert_eq!(outcome.rule_result.bytes, 256);
    assert!(store.find(&["rule-tree-node".into()]).is_empty());
    let _ = fs::remove_dir_all(root);
  }

  #[test]
  fn large_directory_scan_adds_unclassified_large_folders() {
    let base = test_temp_path("large-directory-base");
    let folder = base.join("mystery-folder");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("data.bin"), b"x").unwrap();
    fs::create_dir_all(base.join("Programs")).unwrap();
    fs::write(base.join("Programs").join("app.exe"), b"x").unwrap();
    fs::create_dir_all(base.join("AppData")).unwrap();
    fs::write(base.join("AppData").join("data.bin"), b"x").unwrap();
    fs::write(base.join("not-a-directory.bin"), b"x").unwrap();

    let mut collector = CandidateCollector::new();
    collector.builtin_roots.clear();
    collect_large_directory_candidates(
      &base,
      "Local",
      false,
      1,
      &mut collector,
      &AtomicBool::new(false),
    );

    assert_eq!(collector.candidates.len(), 1);
    let candidate = &collector.candidates[0];
    assert_eq!(candidate.name, "Local / mystery-folder");
    assert_eq!(candidate.source, "大目录");
    assert_eq!(candidate.kind, "folder");
    assert_eq!(candidate.size_bytes, 1);
    assert_eq!(candidate.file_count, 1);

    let _ = fs::remove_dir_all(base);
  }

  #[test]
  fn large_directory_scan_can_limit_user_profile_to_hidden_folders() {
    let base = test_temp_path("large-directory-hidden");
    fs::create_dir_all(base.join(".cache")).unwrap();
    fs::write(base.join(".cache").join("data.bin"), b"x").unwrap();
    fs::create_dir_all(base.join("custom-workspace")).unwrap();
    fs::write(base.join("custom-workspace").join("data.bin"), b"x").unwrap();

    let mut collector = CandidateCollector::new();
    collector.builtin_roots.clear();
    collect_large_directory_candidates(
      &base,
      "用户目录",
      true,
      1,
      &mut collector,
      &AtomicBool::new(false),
    );

    assert_eq!(collector.candidates.len(), 1);
    assert_eq!(collector.candidates[0].name, "用户目录 / .cache");
    let _ = fs::remove_dir_all(base);
  }

  #[test]
  fn tree_children_lists_sorted_children_and_registers_them() {
    let root = test_temp_path("tree-root");
    let large = root.join("large-folder");
    let small = root.join("small.bin");
    fs::create_dir_all(&large).unwrap();
    fs::write(large.join("data.bin"), vec![1u8; 1024]).unwrap();
    fs::write(&small, vec![2u8; 10]).unwrap();

    let store = CandidateStore::default();
    store.replace(vec![AiCandidate {
      id: "tree-root".into(),
      name: "tree-root".into(),
      path: root.to_string_lossy().to_string(),
      kind: "folder".into(),
      source: "大目录".into(),
      risk: None,
      size_bytes: 1034,
      file_count: 2,
      modified_at: now_millis(),
      age_days: 0,
      extension: None,
    }]);

    let result = tree_children(&store, "tree-root").unwrap();

    assert!(!result.truncated);
    assert_eq!(result.items.len(), 2);
    assert_eq!(result.items[0].name, "large-folder");
    assert_eq!(result.items[0].kind, "folder");
    assert_eq!(result.items[0].source, "目录树");
    assert_eq!(result.items[0].size_bytes, 1024);
    assert_eq!(result.items[0].file_count, 1);
    assert_eq!(result.items[1].name, "small.bin");
    assert_eq!(result.items[1].kind, "file");
    assert_eq!(result.items[1].size_bytes, 10);
    assert_eq!(result.items[1].extension.as_deref(), Some("bin"));
    assert!(store.find_one(&result.items[0].id).is_some());

    let _ = fs::remove_dir_all(root);
  }

  #[cfg(windows)]
  #[test]
  #[ignore = "touches the real Windows Recycle Bin"]
  fn recycle_candidate_cleanup_batches_two_directories() {
    if env_path("USERPROFILE").is_none() {
      return;
    }

    let base = test_temp_path("candidate-recycle");
    let first = base.join("first");
    let second = base.join("second");
    fs::create_dir_all(&first).unwrap();
    fs::create_dir_all(&second).unwrap();
    fs::write(first.join("a.bin"), vec![1u8; 512]).unwrap();
    fs::write(first.join("b.bin"), vec![1u8; 256]).unwrap();
    fs::write(second.join("c.bin"), vec![2u8; 1024]).unwrap();

    let store = CandidateStore::default();
    store.replace(vec![
      AiCandidate {
        id: "cand-first".into(),
        name: "first".into(),
        path: first.to_string_lossy().to_string(),
        kind: "directory".into(),
        source: "测试".into(),
        risk: None,
        size_bytes: 768,
        file_count: 2,
        modified_at: now_millis(),
        age_days: 0,
        extension: None,
      },
      AiCandidate {
        id: "cand-second".into(),
        name: "second".into(),
        path: second.to_string_lossy().to_string(),
        kind: "directory".into(),
        source: "测试".into(),
        risk: None,
        size_bytes: 1024,
        file_count: 1,
        modified_at: now_millis(),
        age_days: 0,
        extension: None,
      },
    ]);

    let result = clean_candidates(
      &store,
      &["cand-first".to_string(), "cand-second".to_string()],
      false,
    )
    .unwrap();

    assert!(!first.exists());
    assert!(!second.exists());
    assert_eq!(result.bytes, 1792);
    assert_eq!(result.file_count, 3);
    assert_eq!(result.failed_count, 0);
    assert!(store.find(&["cand-first".to_string()]).is_empty());

    let names = [
      first.file_name().unwrap().to_os_string(),
      second.file_name().unwrap().to_os_string(),
    ];
    let items: Vec<_> = trash::os_limited::list()
      .unwrap()
      .into_iter()
      .filter(|item| names.contains(&item.name))
      .collect();
    assert_eq!(items.len(), 2);
    trash::os_limited::purge_all(&items).unwrap();
    let _ = fs::remove_dir_all(&base);
  }
}
