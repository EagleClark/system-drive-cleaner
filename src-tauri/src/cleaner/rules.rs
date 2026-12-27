use crate::cleaner::types::{CleanMethod, CleanupRule, RuleSet};
use glob::{glob_with, MatchOptions};
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

static RULE_SET: OnceLock<RuleSet> = OnceLock::new();

const RULES_JSON: &str = include_str!("../../../shared/cleanup-rules.json");

pub fn rule_set() -> &'static RuleSet {
  RULE_SET.get_or_init(|| serde_json::from_str(RULES_JSON).expect("内置清理规则 JSON 无法解析"))
}

pub fn all_rules() -> &'static [CleanupRule] {
  &rule_set().rules
}

pub fn find_rule(id: &str) -> Option<&'static CleanupRule> {
  all_rules().iter().find(|rule| rule.id == id)
}

fn expand_env(input: &str) -> String {
  let mut output = String::new();
  let mut rest = input;

  loop {
    let Some(start) = rest.find('%') else {
      output.push_str(rest);
      break;
    };

    output.push_str(&rest[..start]);
    let after = &rest[start + 1..];

    let Some(end) = after.find('%') else {
      output.push_str(&rest[start..]);
      break;
    };

    let name = &after[..end];

    match std::env::var(name) {
      Ok(value) => output.push_str(&value),
      Err(_) => {
        output.push('%');
        output.push_str(name);
        output.push('%');
      }
    }

    rest = &after[end + 1..];
  }

  output
}

fn glob_options() -> MatchOptions {
  MatchOptions {
    case_sensitive: false,
    require_literal_separator: true,
    require_literal_leading_dot: false,
  }
}

/// 路径从盘符到末级是否经过任何重解析点（符号链接 / 目录联接）。
/// glob 展开出的中间级如果被替换成 junction，终止清理会把链接目标当成真实目录，
/// 因此在规则路径展开阶段逐级检查并跳过这类命中。
pub fn has_reparse_component(path: &Path) -> bool {
  let mut current = PathBuf::new();
  for component in path.components() {
    current.push(component.as_os_str());
    if matches!(component, Component::Prefix(_) | Component::RootDir) {
      continue;
    }
    if crate::cleaner::platform::is_reparse_point(&current) {
      return true;
    }
  }
  false
}

/// 展开一条规则中的全部路径模式（环境变量 + 通配符），只返回实际存在的路径。
pub fn expand_patterns(patterns: &[String]) -> Vec<PathBuf> {
  let mut seen = HashSet::new();
  let mut result = Vec::new();

  for pattern in patterns {
    let expanded = expand_env(pattern);
    let Ok(paths) = glob_with(&expanded, glob_options()) else {
      continue;
    };

    for entry in paths.flatten() {
      if !entry.exists() || has_reparse_component(&entry) {
        continue;
      }

      let key = entry.to_string_lossy().to_lowercase();
      if seen.insert(key) {
        result.push(entry);
      }
    }
  }

  result
}

pub fn expand_rule_paths(rule: &CleanupRule) -> Vec<PathBuf> {
  if rule.method == CleanMethod::Manual && rule.paths.is_empty() {
    return Vec::new();
  }

  expand_patterns(&rule.paths)
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::cleaner::platform::is_critical_or_ancestor;
  use crate::cleaner::types::RiskLevel;
  use std::collections::HashSet;

  #[test]
  fn embedded_rules_are_valid_and_unique() {
    let set = rule_set();
    assert_eq!(set.version, 1);
    assert!(set.rules.len() >= 20);

    let mut ids = HashSet::new();
    for rule in &set.rules {
      assert!(ids.insert(rule.id.clone()), "重复的规则 id: {}", rule.id);
      assert!(!rule.title.is_empty());
      assert!(!rule.description.is_empty());
      assert!(!rule.advice.is_empty());
    }
  }

  #[test]
  fn only_cleanable_rules_can_be_cleaned() {
    for rule in all_rules() {
      if rule.method == CleanMethod::Manual {
        assert!(!rule.cleanable, "手工建议不应标记为可清理: {}", rule.id);
        assert!(!rule.default_selected);
      }
      if rule.risk != RiskLevel::Safe {
        assert!(
          !rule.default_selected,
          "非安全级规则默认不应选中: {}",
          rule.id
        );
      }
      if rule.method == CleanMethod::RecycleBin {
        assert_eq!(rule.id, "recycle-bin");
      }
    }
  }

  #[test]
  fn cleanable_roots_never_target_critical_paths() {
    for rule in all_rules().iter().filter(|rule| rule.cleanable) {
      if rule.method == CleanMethod::RecycleBin {
        continue;
      }

      for path in expand_rule_paths(rule) {
        assert!(
          !is_critical_or_ancestor(&path),
          "规则 {} 命中了受保护路径 {}",
          rule.id,
          path.display()
        );
      }
    }
  }

  #[test]
  fn env_patterns_expand_to_windows_paths() {
    let paths = expand_patterns(&["%WINDIR%\\Temp".to_string()]);
    assert!(paths.iter().all(|path| path.exists()));
    assert!(paths
      .iter()
      .all(|path| !path.to_string_lossy().contains('%')));
  }
}
