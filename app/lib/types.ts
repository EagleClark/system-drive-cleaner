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
  totalBytes: number;
  totalFiles: number;
  scannedAt: number;
  isAdmin: boolean;
  warnings: string[];
}

export interface ScanProgress {
  phase: 'rules' | 'candidates';
  current: number;
  total: number;
  label: string;
}

export interface CleanedItemResult {
  id: string;
  title: string;
  bytes: number;
  fileCount: number;
  failedCount: number;
  mode: 'permanent' | 'recycle' | 'empty_recycle_bin';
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
  source: 'rules' | 'ai';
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
  sizeBytes: number;
  fileCount: number;
  modifiedAt: number;
  ageDays: number;
  extension: string | null;
}

export type AiVerdictValue = 'delete' | 'keep' | 'review';

export interface AiVerdict {
  id: string;
  verdict: AiVerdictValue;
  confidence: number;
  reason: string;
  risk: 'low' | 'medium' | 'high';
}

export interface LlmConfig {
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
