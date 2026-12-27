use crate::cleaner::history;
use crate::cleaner::rules::find_rule;
use std::fs;
use std::path::{Path, PathBuf};

/// 用户在设置里排除的清理规则 id，保存在本机数据目录。
/// 被排除的规则既不会出现在扫描结果里，也不能被清理。
pub fn exclusions_file() -> Result<PathBuf, String> {
  Ok(history::data_dir()?.join("exclusions.json"))
}

fn normalize(ids: Vec<String>) -> Vec<String> {
  let mut normalized: Vec<String> = ids
    .into_iter()
    .filter(|id| find_rule(id).is_some())
    .collect();
  normalized.sort();
  normalized.dedup();
  normalized
}

pub fn load_from_file(path: &Path) -> Vec<String> {
  let Ok(contents) = fs::read_to_string(path) else {
    return Vec::new();
  };
  let Ok(ids) = serde_json::from_str::<Vec<String>>(&contents) else {
    return Vec::new();
  };
  normalize(ids)
}

pub fn get() -> Vec<String> {
  exclusions_file()
    .map(|path| load_from_file(&path))
    .unwrap_or_default()
}

pub fn set(ids: &[String]) -> Result<Vec<String>, String> {
  let normalized = normalize(ids.to_vec());
  let path = exclusions_file()?;
  if let Some(parent) = path.parent() {
    fs::create_dir_all(parent).map_err(|error| format!("无法创建数据目录：{error}"))?;
  }
  let contents = serde_json::to_string_pretty(&normalized)
    .map_err(|error| format!("无法序列化排除清单：{error}"))?;
  let temporary = path.with_extension(format!("json.tmp.{}", std::process::id()));
  fs::write(&temporary, contents).map_err(|error| format!("无法写入排除清单：{error}"))?;
  if fs::rename(&temporary, &path).is_err() {
    let _ = fs::remove_file(&temporary);
    return Err("无法保存排除清单。".into());
  }
  Ok(normalized)
}

pub fn is_excluded(id: &str) -> bool {
  let Ok(path) = exclusions_file() else {
    return false;
  };
  if !path.exists() {
    return false;
  }
  load_from_file(&path).iter().any(|excluded| excluded == id)
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::platform::test_temp_path;

  #[test]
  fn exclusions_roundtrip_and_filter_unknown_ids() {
    let path = test_temp_path("exclusions").with_extension("json");
    fs::write(&path, r#"["user-temp","not-a-rule","user-temp"]"#).unwrap();

    let loaded = load_from_file(&path);
    assert_eq!(loaded, vec!["user-temp".to_string()]);
    fs::remove_file(path).unwrap();
  }

  #[test]
  fn missing_or_corrupt_file_means_no_exclusions() {
    let path = test_temp_path("exclusions-missing").with_extension("json");
    assert!(load_from_file(&path).is_empty());
    fs::write(&path, "not json").unwrap();
    assert!(load_from_file(&path).is_empty());
    fs::remove_file(path).unwrap();
  }
}
