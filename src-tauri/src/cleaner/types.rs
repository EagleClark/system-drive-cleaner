use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RiskLevel {
  Safe,
  Caution,
  Risky,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanMethod {
  Contents,
  Targets,
  RecycleBin,
  Manual,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupRule {
  pub id: String,
  pub title: String,
  pub description: String,
  pub advice: String,
  pub risk: RiskLevel,
  pub default_selected: bool,
  pub requires_admin: bool,
  pub cleanable: bool,
  pub method: CleanMethod,
  pub paths: Vec<String>,
  pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuleSet {
  pub version: u32,
  pub rules: Vec<CleanupRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
  pub drive: String,
  pub total_bytes: u64,
  pub free_bytes: u64,
  pub used_bytes: u64,
  pub used_percent: f64,
  pub is_admin: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupItem {
  pub rule_id: String,
  pub title: String,
  pub description: String,
  pub advice: String,
  pub risk: RiskLevel,
  pub requires_admin: bool,
  pub cleanable: bool,
  pub method: CleanMethod,
  pub tags: Vec<String>,
  pub paths: Vec<String>,
  pub path_count: usize,
  pub bytes: u64,
  pub file_count: u64,
  pub exists: bool,
  pub newest_modified_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
  pub items: Vec<CleanupItem>,
  #[serde(default)]
  pub large_files: Vec<AiCandidate>,
  pub total_bytes: u64,
  pub total_files: u64,
  pub scanned_at: u64,
  pub is_admin: bool,
  pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanChecklistItem {
  pub key: String,
  pub title: String,
  pub group: String,
  pub risk: Option<RiskLevel>,
  pub status: String,
  pub bytes: u64,
  pub file_count: u64,
  pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStateSnapshot {
  pub scan_id: u64,
  pub mode: String,
  pub status: String,
  pub started_at: u64,
  pub finished_at: Option<u64>,
  pub items: Vec<ScanChecklistItem>,
  pub completed_count: usize,
  pub total_count: usize,
  pub error: Option<String>,
  pub report: Option<ScanReport>,
  pub candidates: Option<Vec<AiCandidate>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanedItemResult {
  pub id: String,
  pub title: String,
  pub bytes: u64,
  pub file_count: u64,
  pub failed_count: u64,
  pub mode: String,
  /// 清理后目标路径是否仍然存在（部分失败或被占用时为 true）。
  pub remaining: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanResult {
  pub bytes: u64,
  pub file_count: u64,
  pub failed_count: u64,
  pub messages: Vec<String>,
  pub items: Vec<CleanedItemResult>,
  pub history_id: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
  pub id: u64,
  pub timestamp: u64,
  pub source: String,
  pub mode: String,
  pub bytes: u64,
  pub item_count: usize,
  pub failed_count: u64,
  pub titles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCandidate {
  pub id: String,
  pub name: String,
  pub path: String,
  pub kind: String,
  pub source: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub risk: Option<RiskLevel>,
  pub size_bytes: u64,
  pub file_count: u64,
  pub modified_at: u64,
  pub age_days: u64,
  pub extension: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiTreeChildren {
  pub items: Vec<AiCandidate>,
  pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiVerdict {
  pub id: String,
  pub verdict: String,
  pub confidence: f64,
  pub reason: String,
  pub risk: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmConfig {
  #[serde(default = "default_llm_protocol")]
  pub protocol: String,
  pub endpoint: String,
  pub model: String,
  pub api_key: String,
  #[serde(default)]
  pub proxy: Option<String>,
}

impl std::fmt::Debug for LlmConfig {
  fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    formatter
      .debug_struct("LlmConfig")
      .field("protocol", &self.protocol)
      .field("endpoint", &self.endpoint)
      .field("model", &self.model)
      .field("api_key", &"<redacted>")
      .field("proxy", &self.proxy)
      .finish()
  }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmAnalyzeResult {
  pub verdicts: Vec<AiVerdict>,
  pub warnings: Vec<String>,
  pub skipped: usize,
}

fn default_llm_protocol() -> String {
  "openai".into()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
  pub name: String,
  pub version: String,
  pub description: String,
  pub repository: String,
  pub is_admin: bool,
  pub session_id: String,
}
