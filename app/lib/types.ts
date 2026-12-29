export type RiskLevel = 'safe' | 'caution' | 'risky';

export type CleanMethod = 'contents' | 'targets' | 'recycle_bin' | 'manual';

export type CleanTransport = 'permanent' | 'recycle';

export interface CleanupRule {
  id: string;
  title: string;
  description: string;
  advice: string;
  risk: RiskLevel;
  defaultSelected: boolean;
  requiresAdmin: boolean;
  cleanable: boolean;
  method: CleanMethod;
  paths: string[];
  tags: string[];
}

export interface RuleSet {
  version: number;
  rules: CleanupRule[];
}

export interface DriveInfo {
  drive: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
  isAdmin: boolean;
}

export interface CleanupItem {
  ruleId: string;
  title: string;
  description: string;
  advice: string;
  risk: RiskLevel;
  requiresAdmin: boolean;
  cleanable: boolean;
  method: CleanMethod;
  tags: string[];
  paths: string[];
  pathCount: number;
  bytes: number;
  fileCount: number;
  exists: boolean;
  newestModifiedAt: number;
}

export interface ScanReport {
  items: CleanupItem[];
  largeFiles: AiCandidate[];
  totalBytes: number;
  totalFiles: number;
  scannedAt: number;
  isAdmin: boolean;
  warnings: string[];
}

export type ScanJobMode = 'full' | 'rules' | 'candidates';

export type ScanJobStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type ScanItemStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'cancelled'
  | 'failed';

export interface ScanChecklistItem {
  key: string;
  title: string;
  group: 'rules' | 'large-files' | 'candidates';
  risk: RiskLevel | null;
  status: ScanItemStatus;
  bytes: number;
  fileCount: number;
  durationMs: number;
}

export interface ScanStateSnapshot {
  scanId: number;
  mode: ScanJobMode;
  status: ScanJobStatus;
  startedAt: number;
  finishedAt: number | null;
  items: ScanChecklistItem[];
  completedCount: number;
  totalCount: number;
  error: string | null;
  report: ScanReport | null;
  candidates: AiCandidate[] | null;
}

export interface CleanedItemResult {
  id: string;
  title: string;
  bytes: number;
  fileCount: number;
  failedCount: number;
  mode: 'permanent' | 'recycle' | 'empty_recycle_bin';
  /** 清理后目标路径是否仍然存在（部分失败或被占用时为 true）。 */
  remaining?: boolean;
}

export interface CleanResult {
  bytes: number;
  fileCount: number;
  failedCount: number;
  messages: string[];
  items: CleanedItemResult[];
  historyId: number;
}

export interface HistoryEntry {
  id: number;
  timestamp: number;
  source: 'rules' | 'ai' | 'mixed';
  mode: 'permanent' | 'recycle' | 'empty_recycle_bin' | 'mixed' | 'none';
  bytes: number;
  itemCount: number;
  failedCount: number;
  titles: string[];
}

export interface AiCandidate {
  id: string;
  name: string;
  path: string;
  kind: 'file' | 'folder';
  source: string;
  risk?: RiskLevel;
  sizeBytes: number;
  fileCount: number;
  modifiedAt: number;
  ageDays: number;
  extension: string | null;
}

export interface AiTreeChildren {
  items: AiCandidate[];
  truncated: boolean;
}

export type AiVerdictValue = 'delete' | 'keep' | 'review';

export interface AiVerdict {
  id: string;
  verdict: AiVerdictValue;
  confidence: number;
  reason: string;
  risk: 'low' | 'medium' | 'high';
}

export interface LlmAnalyzeResult {
  verdicts: AiVerdict[];
  warnings: string[];
  skipped?: number;
}

export type LlmProtocol =
  | 'openai'
  | 'openai-responses'
  | 'anthropic'
  | 'gemini'
  | 'ollama';

export interface LlmConfig {
  protocol: LlmProtocol;
  endpoint: string;
  model: string;
  apiKey: string;
  proxy: string;
}

export interface AppInfo {
  name: string;
  version: string;
  description: string;
  repository: string;
  isAdmin: boolean;
  sessionId: string;
}

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  name: string;
  notes: string;
  publishedAt: string;
  htmlUrl: string;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number;
  assetDigest: string | null;
  downloadAvailable: boolean;
}

export type UpdateDownloadStatus =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'error';

export interface UpdateDownloadState {
  status: UpdateDownloadStatus;
  downloadedBytes: number;
  totalBytes: number;
  version: string | null;
  installerPath: string | null;
  message: string | null;
}

export interface UpdateSnapshot {
  info: UpdateInfo | null;
  download: UpdateDownloadState;
}
