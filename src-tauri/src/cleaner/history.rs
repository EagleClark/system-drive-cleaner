use crate::cleaner::platform::{env_path, now_millis};
use crate::cleaner::types::{CleanResult, HistoryEntry};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

static HISTORY_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn lock() -> &'static Mutex<()> {
  HISTORY_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn data_dir() -> Result<PathBuf, String> {
  if let Some(custom) = std::env::var_os("DRIVETIDY_DATA_DIR") {
    if !custom.is_empty() {
      return Ok(PathBuf::from(custom));
    }
  }

  env_path("LOCALAPPDATA")
    .map(|path| path.join("DriveTidy"))
    .ok_or_else(|| "无法定位本地应用数据目录。".to_string())
}

pub fn history_file() -> Result<PathBuf, String> {
  Ok(data_dir()?.join("history.json"))
}

pub fn load_from_file(path: &Path) -> Vec<HistoryEntry> {
  let Ok(contents) = fs::read_to_string(path) else {
    return Vec::new();
  };

  let mut entries: Vec<HistoryEntry> = serde_json::from_str(&contents).unwrap_or_default();
  entries.sort_by(|left, right| right.timestamp.cmp(&left.timestamp));
  entries.truncate(100);
  entries
}

pub fn save_to_file(path: &Path, entries: &[HistoryEntry]) -> Result<(), String> {
  if let Some(parent) = path.parent() {
    fs::create_dir_all(parent).map_err(|error| format!("无法创建数据目录：{error}"))?;
  }

  let contents = serde_json::to_string_pretty(entries)
    .map_err(|error| format!("无法序列化清理记录：{error}"))?;
  let temporary = path.with_extension(format!(
    "json.tmp.{}.{}",
    std::process::id(),
    now_millis()
  ));

  fs::write(&temporary, contents).map_err(|error| format!("无法写入清理记录：{error}"))?;

  if fs::rename(&temporary, path).is_err() {
    let _ = fs::remove_file(&temporary);
    return Err("无法保存清理记录。".into());
  }

  Ok(())
}

pub fn append_entry(
  source: &str,
  mode: &str,
  result: &CleanResult,
) -> Result<u64, String> {
  let path = history_file()?;
  let timestamp = now_millis();
  let entry = HistoryEntry {
    id: timestamp,
    timestamp,
    source: source.into(),
    mode: mode.into(),
    bytes: result.bytes,
    item_count: result.items.len(),
    failed_count: result.failed_count,
    titles: result
      .items
      .iter()
      .map(|item| item.title.clone())
      .collect(),
  };

  let _guard = lock().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  let mut entries = load_from_file(&path);
  entries.insert(0, entry);
  entries.truncate(100);
  save_to_file(&path, &entries)?;

  Ok(timestamp)
}

pub fn list_history() -> Result<Vec<HistoryEntry>, String> {
  let path = history_file()?;
  let _guard = lock().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  Ok(load_from_file(&path))
}

pub fn clear_history() -> Result<(), String> {
  let path = history_file()?;
  let _guard = lock().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  save_to_file(&path, &[])
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::platform::test_temp_path;

  fn temp_history() -> PathBuf {
    test_temp_path("history").with_extension("json")
  }

  #[test]
  fn history_roundtrip_and_limit() {
    let path = temp_history();

    for index in 0..105u64 {
      let mut entries = load_from_file(&path);
      entries.insert(
        0,
        HistoryEntry {
          id: index,
          timestamp: index,
          source: "rules".into(),
          mode: "permanent".into(),
          bytes: index,
          item_count: 1,
          failed_count: 0,
          titles: vec![format!("项目 {index}")],
        },
      );
      entries.truncate(100);
      save_to_file(&path, &entries).unwrap();
    }

    let loaded = load_from_file(&path);
    assert_eq!(loaded.len(), 100);
    assert_eq!(loaded[0].timestamp, 104);
    fs::remove_file(path).unwrap();
  }

  #[test]
  fn corrupt_history_is_treated_as_empty() {
    let path = temp_history();
    fs::write(&path, "not json").unwrap();
    assert!(load_from_file(&path).is_empty());
    fs::remove_file(path).unwrap();
  }
}
