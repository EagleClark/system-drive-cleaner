import { create } from 'zustand';
import {
  apiCancelScan,
  apiCancelLlmAnalyze,
  apiCleanItems,
  apiClearHistory,
  apiGetAppInfo,
  apiGetDriveInfo,
  apiGetExcludedRules,
  apiGetHistory,
  apiGetScanProgress,
  apiGetScanState,
  apiLlmAnalyze,
  apiSetExcludedRules,
  apiStartScan,
} from '../api/cleaner';
import { isTauriRuntime } from '../desktop';
import { getErrorMessage } from '../format';
import { defaultSelectedRuleIds } from '../rules';
import { isLlmActive, useLlm } from './llm';
import { useSettings } from './settings';
import {
  clearScanCaches,
  hasAttemptedAutoScan,
  markAutoScanAttempted,
  readCandidateCache,
  readRuleVerdicts,
  readScanCache,
  writeCandidateCache,
  writeRuleVerdicts,
  writeScanCache,
} from '../scanCache';
import { isScanFresh } from '../scanPolicy';
import type {
  AiCandidate,
  AiVerdict,
  AppInfo,
  CleanResult,
  CleanTransport,
  CleanedItemResult,
  CleanupItem,
  DriveInfo,
  HistoryEntry,
  LlmConfig,
  LlmAnalyzeResult,
  ScanChecklistItem,
  ScanJobMode,
  ScanJobStatus,
  ScanReport,
  ScanStateSnapshot,
} from '../types';

export interface CandidateFailure {
  failedCount: number;
  at: number;
}

interface CleanupState {
  ready: boolean;
  isDesktop: boolean;
  scanning: boolean;
  scanStatus: ScanJobStatus;
  scanMode: ScanJobMode;
  scanChecklist: ScanChecklistItem[];
  scanLabel: string;
  scanCurrent: number;
  scanTotal: number;
  scanStartedAt: number | null;
  scanFinishedAt: number | null;
  drive: DriveInfo | null;
  appInfo: AppInfo | null;
  report: ScanReport | null;
  candidates: AiCandidate[];
  ignoredCandidates: AiCandidate[];
  verdicts: Record<string, AiVerdict>;
  ruleVerdicts: Record<string, AiVerdict>;
  candidatesLoaded: boolean;
  selectedRuleIds: string[];
  selectedCandidateIds: string[];
  history: HistoryEntry[];
  excludedRuleIds: string[];
  lastFailures: Record<string, CandidateFailure>;
  cleaning: boolean;
  analyzing: boolean;
  error: string | null;
  bootstrap: () => Promise<void>;
  retryBootstrap: () => Promise<void>;
  scanAll: () => Promise<void>;
  scanOnlyCandidates: () => Promise<void>;
  cancelScan: () => void;
  toggleRule: (ruleId: string) => void;
  setRuleSelection: (ruleIds: string[]) => void;
  clearRuleSelection: () => void;
  toggleCandidate: (candidateId: string) => void;
  setCandidateSelection: (candidateIds: string[]) => void;
  clearCandidateSelection: () => void;
  ignoreCandidate: (candidateId: string) => void;
  ignoreCandidateObject: (candidate: AiCandidate) => void;
  unignoreCandidate: (candidateId: string) => void;
  restoreAllIgnoredCandidates: () => void;
  removeCandidateIds: (candidateIds: string[]) => void;
  applyCandidateCleanResult: (
    candidateIds: string[],
    result: CleanResult,
  ) => { removed: string[]; kept: string[] };
  dismissFailure: (candidateId: string) => void;
  setExcludedRuleIds: (ruleIds: string[]) => Promise<void>;
  analyzeCandidates: (
    config: LlmConfig,
    candidateIds: string[],
  ) => Promise<LlmAnalyzeResult | null>;
  analyzeAllUnified: (config: LlmConfig) => Promise<LlmAnalyzeResult | null>;
  analyzeTreeCandidates: (
    config: LlmConfig,
    candidateIds: string[],
  ) => Promise<LlmAnalyzeResult | null>;
  cancelAnalyze: () => void;
  applyRuleTreeCleanResult: (ruleId: string, result: CleanResult) => void;
  cleanSelection: (mode: CleanTransport) => Promise<CleanResult>;
  clearHistory: () => Promise<void>;
  clearError: () => void;
}

let bootstrapPromise: Promise<void> | null = null;
let cancelRequested = false;
let scanPollGeneration = 0;
let analysisGeneration = 0;
const IGNORED_CANDIDATES_KEY = 'drivetidy-ignored-candidates';
const SELECTION_KEY = 'purgepop-selection-v1';

interface StoredSelection {
  scannedAt: number;
  ruleIds: string[];
  candidateIds: string[];
}

const DATA_RESET = {
  ready: false,
  isDesktop: false,
  scanning: false,
  scanStatus: 'idle',
  scanMode: 'full',
  scanChecklist: [],
  scanLabel: '',
  scanCurrent: 0,
  scanTotal: 0,
  scanStartedAt: null,
  scanFinishedAt: null,
  drive: null,
  appInfo: null,
  report: null,
  candidates: [],
  ignoredCandidates: [],
  verdicts: {},
  ruleVerdicts: {},
  candidatesLoaded: false,
  selectedRuleIds: [],
  selectedCandidateIds: [],
  history: [],
  excludedRuleIds: [],
  lastFailures: {},
  cleaning: false,
  analyzing: false,
  error: null,
} satisfies Partial<CleanupState>;

function isSelectable(item: CleanupItem, isAdmin: boolean) {
  return item.cleanable && item.exists && (!item.requiresAdmin || isAdmin);
}

function defaultSelectedCandidateIds(candidates: AiCandidate[]) {
  return candidates
    .filter(
      (candidate) =>
        candidate.source === '大文件' && candidate.risk === 'safe',
    )
    .map((candidate) => candidate.id);
}

function mergeCandidates(
  existing: AiCandidate[],
  incoming: AiCandidate[],
): AiCandidate[] {
  const byId = new Map<string, AiCandidate>();
  for (const candidate of existing) {
    byId.set(candidate.id, candidate);
  }
  for (const candidate of incoming) {
    byId.set(candidate.id, candidate);
  }
  return Array.from(byId.values());
}

function findItem(report: ScanReport | null, ruleId: string) {
  return report?.items.find((item) => item.ruleId === ruleId);
}

function persistReport(report: ScanReport, appInfo: AppInfo | null) {
  if (appInfo) {
    writeScanCache(report, appInfo.version);
  }
}

function persistCandidates(
  appInfo: AppInfo | null,
  candidates: AiCandidate[],
  verdicts: Record<string, AiVerdict>,
) {
  if (appInfo) {
    writeCandidateCache(candidates, verdicts, appInfo.version, appInfo.sessionId);
  }
}

function persistRuleVerdicts(
  appInfo: AppInfo | null,
  verdicts: Record<string, AiVerdict>,
) {
  if (appInfo) {
    writeRuleVerdicts(verdicts, appInfo.version, appInfo.sessionId);
  }
}

function readStoredSelection(): StoredSelection | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(SELECTION_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredSelection>;
    if (
      typeof parsed.scannedAt !== 'number' ||
      !Array.isArray(parsed.ruleIds) ||
      !Array.isArray(parsed.candidateIds)
    ) {
      return null;
    }
    return {
      scannedAt: parsed.scannedAt,
      ruleIds: parsed.ruleIds.filter(
        (id): id is string => typeof id === 'string',
      ),
      candidateIds: parsed.candidateIds.filter(
        (id): id is string => typeof id === 'string',
      ),
    };
  } catch {
    return null;
  }
}

function writeStoredSelection(
  scannedAt: number,
  ruleIds: string[],
  candidateIds: string[],
) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(
      SELECTION_KEY,
      JSON.stringify({ scannedAt, ruleIds, candidateIds } satisfies StoredSelection),
    );
  } catch {
    // 会话存储不可用时仅保留内存中的选择。
  }
}

function clearStoredSelection() {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.removeItem(SELECTION_KEY);
  } catch {
    // 忽略。
  }
}

function filterReportByExclusions(
  report: ScanReport,
  excluded: string[],
): ScanReport {
  if (excluded.length === 0) {
    return report;
  }
  const excludedSet = new Set(excluded);
  const items = report.items.filter((item) => !excludedSet.has(item.ruleId));
  if (items.length === report.items.length) {
    return report;
  }
  return {
    ...report,
    items,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    totalFiles: items.reduce((sum, item) => sum + item.fileCount, 0),
  };
}

function filterRuleSelection(ruleIds: string[], report: ScanReport | null) {
  if (!report) {
    return [];
  }
  const selectable = new Set(
    report.items
      .filter((item) => isSelectable(item, report.isAdmin))
      .map((item) => item.ruleId),
  );
  return ruleIds.filter((id) => selectable.has(id));
}

function filterCandidateSelection(
  candidateIds: string[],
  candidates: AiCandidate[],
) {
  const available = new Set(candidates.map((candidate) => candidate.id));
  return candidateIds.filter((id) => available.has(id));
}

function normalizeIgnoredCandidates(value: unknown): AiCandidate[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const seen = new Set<string>();
  const result: AiCandidate[] = [];

  for (const raw of value) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }

    const candidate = raw as Partial<AiCandidate>;
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.path !== 'string' ||
      seen.has(candidate.id)
    ) {
      continue;
    }

    seen.add(candidate.id);
    result.push({
      id: candidate.id,
      name:
        typeof candidate.name === 'string' ? candidate.name : candidate.path,
      path: candidate.path,
      kind: candidate.kind === 'file' ? 'file' : 'folder',
      source:
        typeof candidate.source === 'string' ? candidate.source : '手动忽略',
      sizeBytes:
        typeof candidate.sizeBytes === 'number' ? candidate.sizeBytes : 0,
      fileCount:
        typeof candidate.fileCount === 'number' ? candidate.fileCount : 0,
      modifiedAt:
        typeof candidate.modifiedAt === 'number' ? candidate.modifiedAt : 0,
      ageDays: typeof candidate.ageDays === 'number' ? candidate.ageDays : 0,
      extension:
        typeof candidate.extension === 'string' ? candidate.extension : null,
    });
  }

  return result;
}

function readIgnoredCandidates(): AiCandidate[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(IGNORED_CANDIDATES_KEY);
    if (!raw) {
      return [];
    }
    return normalizeIgnoredCandidates(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writeIgnoredCandidates(candidates: AiCandidate[]) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(IGNORED_CANDIDATES_KEY, JSON.stringify(candidates));
  } catch {
    // 本地存储不可用时仍保留当前会话的忽略状态。
  }
}

function splitIgnoredCandidates(
  candidates: AiCandidate[],
  ignored: AiCandidate[],
): { visible: AiCandidate[]; ignored: AiCandidate[] } {
  const ignoredById = new Map(ignored.map((candidate) => [candidate.id, candidate]));
  const visible: AiCandidate[] = [];

  for (const candidate of candidates) {
    if (ignoredById.has(candidate.id)) {
      ignoredById.set(candidate.id, candidate);
    } else {
      visible.push(candidate);
    }
  }

  return { visible, ignored: Array.from(ignoredById.values()) };
}

function applyRuleCleanResult(report: ScanReport, result: CleanResult): ScanReport {
  const cleaned = new Map(result.items.map((item) => [item.id, item]));
  const items = report.items.map((item) => {
    const handled = cleaned.get(item.ruleId);

    if (!handled) {
      return item;
    }

    const bytes = Math.max(0, item.bytes - handled.bytes);
    const fileCount = Math.max(0, item.fileCount - handled.fileCount);
    const hasFailures = handled.failedCount > 0;

    return {
      ...item,
      bytes,
      fileCount,
      exists: hasFailures ? item.exists : bytes > 0,
    };
  });

  return {
    ...report,
    items,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    totalFiles: items.reduce((sum, item) => sum + item.fileCount, 0),
  };
}

function removeLargeFiles(
  report: ScanReport,
  ids: Set<string>,
): ScanReport {
  if (ids.size === 0 || report.largeFiles.length === 0) {
    return report;
  }
  return {
    ...report,
    largeFiles: report.largeFiles.filter((candidate) => !ids.has(candidate.id)),
  };
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function scanModeLabel(mode: ScanJobMode) {
  return mode === 'candidates' ? '正在查找 AI 候选项目' : '正在扫描清理建议';
}

function hasActiveAiReview() {
  const { config, enabled } = useLlm.getState();
  return isLlmActive(config, enabled);
}

function applyScanSnapshot(
  snapshot: ScanStateSnapshot,
  options: { preserveVerdicts?: boolean } = {},
) {
  const current = useCleanup.getState();
  const running = snapshot.status === 'running';
  const excluded = current.excludedRuleIds;
  const next: Partial<CleanupState> = {
    scanning: running,
    scanStatus: snapshot.status,
    scanMode: snapshot.mode,
    scanChecklist: snapshot.items,
    scanLabel: running
      ? cancelRequested
        ? '正在停止扫描…'
        : scanModeLabel(snapshot.mode)
      : '',
    scanCurrent: snapshot.completedCount,
    scanTotal: snapshot.totalCount,
    scanStartedAt: snapshot.startedAt > 0 ? snapshot.startedAt : null,
    scanFinishedAt: snapshot.finishedAt,
  };

  if (snapshot.status === 'completed') {
    if (snapshot.mode !== 'candidates' && snapshot.report) {
      const rawReport = {
        ...snapshot.report,
        isAdmin: current.drive?.isAdmin ?? snapshot.report.isAdmin,
      };
      const report = filterReportByExclusions(rawReport, excluded);
      const ruleIds = new Set(report.items.map((item) => item.ruleId));
      const preserved = options.preserveVerdicts ? current.ruleVerdicts : {};
      next.report = report;
      const stored = readStoredSelection();
      const storedMatches =
        stored !== null &&
        report.scannedAt > 0 &&
        stored.scannedAt === report.scannedAt;
      if (storedMatches) {
        next.selectedRuleIds = filterRuleSelection(stored.ruleIds, report);
      } else if (
        current.report?.scannedAt === report.scannedAt &&
        current.selectedRuleIds.length > 0
      ) {
        next.selectedRuleIds = filterRuleSelection(
          current.selectedRuleIds,
          report,
        );
      } else {
        next.selectedRuleIds = defaultSelectedRuleIds(report);
      }
      next.ruleVerdicts = Object.fromEntries(
        Object.entries(preserved).filter(([id]) => ruleIds.has(id)),
      );
    }

    if (snapshot.candidates) {
      const previousCandidateIds = new Set(
        current.candidates.map((candidate) => candidate.id),
      );
      const verdicts = current.verdicts;
      const merged = mergeCandidates(
        snapshot.candidates,
        snapshot.report?.largeFiles ?? [],
      );
      const split = splitIgnoredCandidates(
        merged,
        current.ignoredCandidates,
      );
      const available = new Set(split.visible.map((candidate) => candidate.id));
      next.candidates = split.visible;
      next.ignoredCandidates = split.ignored;
      next.candidatesLoaded = true;
      const scannedAt =
        (next.report ?? current.report)?.scannedAt ?? 0;
      const stored = readStoredSelection();
      if (
        stored !== null &&
        scannedAt > 0 &&
        stored.scannedAt === scannedAt
      ) {
        next.selectedCandidateIds = filterCandidateSelection(
          stored.candidateIds,
          split.visible,
        );
      } else if (
        current.candidates.length > 0 &&
        (next.report ?? current.report)?.scannedAt === current.report?.scannedAt
      ) {
        next.selectedCandidateIds = filterCandidateSelection(
          current.selectedCandidateIds,
          split.visible,
        );
      } else {
        next.selectedCandidateIds = defaultSelectedCandidateIds(split.visible);
      }
      next.verdicts = Object.fromEntries(
        Object.entries(verdicts).filter(
          ([id]) => !previousCandidateIds.has(id) || available.has(id),
        ),
      );
    }

    next.error = null;
  } else if (snapshot.status === 'failed') {
    next.error = snapshot.error ?? '扫描失败。';
  } else if (snapshot.status === 'cancelled') {
    next.error = null;
  }

  if (!running) {
    cancelRequested = false;
  }

  useCleanup.setState(next);

  if (snapshot.status === 'completed') {
    const state = useCleanup.getState();
    const scannedAt = state.report?.scannedAt ?? 0;
    if (scannedAt > 0) {
      writeStoredSelection(
        scannedAt,
        state.selectedRuleIds,
        state.selectedCandidateIds,
      );
    }
    // 只在报告确实更新时重写缓存，页面切换或重新接上同一次扫描不应刷新“缓存时间”。
    if (state.report && state.report.scannedAt !== current.report?.scannedAt) {
      persistReport(state.report, state.appInfo);
    }
    persistRuleVerdicts(state.appInfo, state.ruleVerdicts);
    if (snapshot.candidates) {
      persistCandidates(state.appInfo, state.candidates, state.verdicts);
      writeIgnoredCandidates(state.ignoredCandidates);
    }
    void apiGetDriveInfo()
      .then((drive) => {
        useCleanup.setState({ drive });
      })
      .catch(() => {
        // 容量刷新失败不影响扫描结果。
      });
  }
}

function waitForVisible(timeoutMs = 2000): Promise<void> {
  if (typeof document === 'undefined' || !document.hidden) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      clearTimeout(timer);
      resolve();
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        finish();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    const timer = setTimeout(finish, timeoutMs);
  });
}

function pollIntervalFor(elapsedMs: number): number {
  // 扫描前期逐项推进快，轮询密一些；后期放慢，减少 IPC 与克隆开销。
  if (elapsedMs < 2000) {
    return 180;
  }
  if (elapsedMs < 10_000) {
    return 350;
  }
  return 600;
}

async function pollUntilTerminal(
  initial: ScanStateSnapshot,
  generation: number,
) {
  let snapshot = initial;
  const startedAt = Date.now();

  while (snapshot.status === 'running' && generation === scanPollGeneration) {
    await waitForVisible();
    if (generation !== scanPollGeneration) {
      return;
    }
    await delay(pollIntervalFor(Date.now() - startedAt));
    if (generation !== scanPollGeneration) {
      return;
    }
    if (typeof document !== 'undefined' && document.hidden) {
      continue;
    }

    // 运行中只取轻量进度快照，避免每 ~200ms 克隆完整报告与候选列表。
    const progress = await apiGetScanProgress();
    if (generation !== scanPollGeneration) {
      return;
    }
    if (progress.status === 'running') {
      snapshot = progress;
      applyScanSnapshot(progress);
      continue;
    }

    // 到达终态后再取一次完整快照。
    snapshot = await apiGetScanState();
    if (generation !== scanPollGeneration) {
      return;
    }
    applyScanSnapshot(snapshot);
  }
}

async function beginScan(mode: ScanJobMode) {
  const current = useCleanup.getState();
  if (current.scanning || current.cleaning) {
    return;
  }
  if (current.analyzing) {
    useCleanup.setState({
      error: 'AI 正在研判，请先停止研判后再扫描。',
    });
    return;
  }

  cancelRequested = false;
  const generation = ++scanPollGeneration;
  useCleanup.setState({
    scanning: true,
    scanStatus: 'running',
    scanMode: mode,
    scanChecklist: [],
    scanLabel: scanModeLabel(mode),
    scanCurrent: 0,
    scanTotal: 0,
    scanStartedAt: Date.now(),
    scanFinishedAt: null,
    error: null,
  });

  try {
    const { largeFileThresholdMb } = useSettings.getState();
    const largeFileMinBytes = Math.round(largeFileThresholdMb * 1024 * 1024);
    const initial = await apiStartScan(mode, largeFileMinBytes);
    if (generation !== scanPollGeneration) {
      return;
    }

    applyScanSnapshot(initial);
    if (initial.status === 'running') {
      await pollUntilTerminal(initial, generation);
    }
  } catch (error) {
    if (generation === scanPollGeneration) {
      cancelRequested = false;
      useCleanup.setState({
        scanning: false,
        scanStatus: 'failed',
        scanLabel: '',
        error: getErrorMessage(error),
      });
    }
  }
}

async function runAnalysis(
  config: LlmConfig,
  ids: string[],
): Promise<LlmAnalyzeResult | null> {
  const generation = ++analysisGeneration;
  useCleanup.setState({ analyzing: true, error: null });

  try {
    const result = await apiLlmAnalyze(config, ids);
    if (generation !== analysisGeneration) {
      return null;
    }
    const state = useCleanup.getState();
    const merged = { ...state.verdicts };
    for (const verdict of result.verdicts) {
      merged[verdict.id] = verdict;
    }
    useCleanup.setState({
      verdicts: merged,
      error:
        result.warnings.length > 0 ? result.warnings.join(' ') : null,
    });
    persistCandidates(state.appInfo, state.candidates, merged);
    return result;
  } catch (error) {
    if (generation === analysisGeneration) {
      useCleanup.setState({ error: getErrorMessage(error) });
    }
    return null;
  } finally {
    if (generation === analysisGeneration) {
      useCleanup.setState({ analyzing: false });
    }
  }
}

export const useCleanup = create<CleanupState>()((set, get) => ({
  ...DATA_RESET,
  bootstrap: () => {
    if (bootstrapPromise) {
      return bootstrapPromise;
    }

    bootstrapPromise = (async () => {
      try {
        const [appInfoResult, driveResult, historyResult, scanStateResult, excludedResult] =
          await Promise.allSettled([
          apiGetAppInfo(),
          apiGetDriveInfo(),
          apiGetHistory(),
          apiGetScanState(),
          apiGetExcludedRules(),
        ]);

        if (appInfoResult.status === 'rejected') {
          throw appInfoResult.reason;
        }
        const appInfo = appInfoResult.value;
        const degraded: string[] = [];
        const drive =
          driveResult.status === 'fulfilled' ? driveResult.value : null;
        if (driveResult.status === 'rejected') {
          degraded.push(`无法读取 C 盘容量：${getErrorMessage(driveResult.reason)}`);
        }
        const history =
          historyResult.status === 'fulfilled' ? historyResult.value : [];
        if (historyResult.status === 'rejected') {
          degraded.push(
            `无法读取清理记录：${getErrorMessage(historyResult.reason)}`,
          );
        }
        const scanState: ScanStateSnapshot =
          scanStateResult.status === 'fulfilled'
            ? scanStateResult.value
            : {
                scanId: 0,
                mode: 'full',
                status: 'idle',
                startedAt: 0,
                finishedAt: null,
                items: [],
                completedCount: 0,
                totalCount: 0,
                error: null,
                report: null,
                candidates: null,
              };
        if (scanStateResult.status === 'rejected') {
          degraded.push(
            `无法读取扫描任务状态：${getErrorMessage(scanStateResult.reason)}`,
          );
        }
        const excludedRuleIds =
          excludedResult.status === 'fulfilled' ? excludedResult.value : [];
        const excludedSet = new Set(excludedRuleIds);

        const cached = readScanCache(appInfo.version);
        const cachedCandidates = readCandidateCache(appInfo.version, appInfo.sessionId);
        const cachedRuleVerdicts = readRuleVerdicts(
          appInfo.version,
          appInfo.sessionId,
        );
        const isAdmin = drive?.isAdmin ?? appInfo.isAdmin;
        let report = cached
          ? filterReportByExclusions(
              { ...cached.report, isAdmin },
              excludedRuleIds,
            )
          : null;
        let candidates = cachedCandidates?.candidates ?? [];
        let ignoredCandidates = readIgnoredCandidates();
        const verdicts = cachedCandidates?.verdicts ?? {};
        let candidatesLoaded = Boolean(cachedCandidates);

        // 后端仍有当前进程的扫描任务时，它比页面缓存更新。
        // 页面切换不会重启 Rust 任务；这里重新接上即可。
        if (scanState.status === 'completed') {
          if (scanState.report) {
            report = filterReportByExclusions(
              { ...scanState.report, isAdmin },
              excludedRuleIds,
            );
          }
          if (scanState.candidates) {
            candidates = scanState.candidates;
            candidatesLoaded = true;
          }
        } else if (scanState.status === 'running') {
          if (!report && scanState.report) {
            report = filterReportByExclusions(
              { ...scanState.report, isAdmin },
              excludedRuleIds,
            );
          }
          if (!candidatesLoaded && scanState.candidates) {
            candidates = scanState.candidates;
            candidatesLoaded = true;
          }
        }

        if (report?.largeFiles?.length) {
          candidates = mergeCandidates(candidates, report.largeFiles);
          candidatesLoaded = true;
        }
        const split = splitIgnoredCandidates(candidates, ignoredCandidates);
        candidates = split.visible;
        ignoredCandidates = split.ignored;
        // 保留目录树节点和规则类别树的研判结论；重新展开后仍能恢复。
        const ruleIds = new Set(report?.items.map((item) => item.ruleId) ?? []);
        const ruleVerdicts = Object.fromEntries(
          Object.entries(cachedRuleVerdicts).filter(([id]) => ruleIds.has(id)),
        );
        writeIgnoredCandidates(ignoredCandidates);

        // 恢复本页会话内保存的选择；只保留当前可选/可用项。
        const storedSelection = readStoredSelection();
        const selectionMatches =
          storedSelection !== null &&
          report !== null &&
          report.scannedAt > 0 &&
          storedSelection.scannedAt === report.scannedAt;
        const selectedRuleIds = selectionMatches
          ? filterRuleSelection(storedSelection!.ruleIds, report)
          : report
            ? defaultSelectedRuleIds(report)
            : [];
        const selectedCandidateIds = selectionMatches
          ? filterCandidateSelection(storedSelection!.candidateIds, candidates)
          : defaultSelectedCandidateIds(candidates);

        set({
          appInfo,
          drive,
          history,
          report,
          candidates,
          ignoredCandidates,
          verdicts,
          ruleVerdicts,
          candidatesLoaded,
          selectedRuleIds: selectedRuleIds.filter(
            (id) => !excludedSet.has(id),
          ),
          selectedCandidateIds,
          excludedRuleIds,
          ready: true,
          isDesktop: isTauriRuntime(),
          error: degraded.length > 0 ? degraded.join(' ') : null,
        });
        applyScanSnapshot(scanState, { preserveVerdicts: true });

        if (scanState.status === 'running') {
          const generation = ++scanPollGeneration;
          await pollUntilTerminal(scanState, generation);
          return;
        }

        // 只有首次运行，或上次扫描已超过自动刷新期限时才自动扫描。
        // 页面间跳转和普通重新打开都会优先复用本机缓存。
        const currentReport = get().report;
        const { autoScanDays } = useSettings.getState();
        const needsAutoScan =
          scanState.status === 'idle' &&
          autoScanDays > 0 &&
          (!currentReport ||
            !isScanFresh(currentReport.scannedAt, Date.now(), autoScanDays));
        const alreadyAttempted = hasAttemptedAutoScan(
          appInfo.version,
          appInfo.sessionId,
        );

        if (needsAutoScan && !alreadyAttempted) {
          markAutoScanAttempted(appInfo.version, appInfo.sessionId);
          await get().scanAll();
        }
      } catch (error) {
        bootstrapPromise = null;
        set({
          ready: true,
          error: getErrorMessage(error),
          scanning: false,
          scanLabel: '',
          scanStatus: get().scanning ? 'failed' : get().scanStatus,
        });
        cancelRequested = false;
      }
    })();

    return bootstrapPromise;
  },
  retryBootstrap: async () => {
    bootstrapPromise = null;
    set({ ready: false, error: null });
    await get().bootstrap();
  },
  scanAll: async () => {
    await beginScan(hasActiveAiReview() ? 'full' : 'rules');
  },
  scanOnlyCandidates: async () => {
    if (!hasActiveAiReview()) {
      set({ error: '请先在设置中配置并启用 AI 模型，再查找 AI 候选。' });
      return;
    }

    await beginScan('candidates');
  },
  cancelScan: () => {
    if (!get().scanning) {
      return;
    }

    cancelRequested = true;
    set({ scanLabel: '正在停止扫描…' });
    void apiCancelScan().catch(() => {
      // 取消失败时后端扫描最终结束，界面会自行恢复。
    });
  },
  applyCandidateCleanResult: (candidateIds, result) => {
    const state = get();
    const requested = new Set(candidateIds);
    const isKept = (item: CleanedItemResult) =>
      Boolean(item.remaining) || item.failedCount > 0;
    const keptItems = new Map(
      result.items
        .filter((item) => requested.has(item.id) && isKept(item))
        .map((item) => [item.id, item]),
    );
    const removedIds = new Set(
      result.items
        .filter((item) => requested.has(item.id) && !isKept(item))
        .map((item) => item.id),
    );
    // 后端未返回结果的请求项（例如已不存在）也视为已移除。
    for (const id of requested) {
      if (!keptItems.has(id)) {
        removedIds.add(id);
      }
    }
    const removed = Array.from(removedIds);
    const kept = Array.from(keptItems.keys());
    const now = Date.now();

    const candidates = state.candidates
      .filter((candidate) => !removedIds.has(candidate.id))
      .map((candidate) => {
        const failure = keptItems.get(candidate.id);
        if (!failure) {
          return candidate;
        }
        return {
          ...candidate,
          sizeBytes: Math.max(0, candidate.sizeBytes - failure.bytes),
          fileCount: Math.max(0, candidate.fileCount - failure.fileCount),
        };
      });
    const verdicts = { ...state.verdicts };
    for (const id of removed) {
      delete verdicts[id];
    }
    const lastFailures: Record<string, CandidateFailure> = {
      ...state.lastFailures,
    };
    for (const id of removed) {
      delete lastFailures[id];
    }
    for (const [id, item] of keptItems) {
      lastFailures[id] = { failedCount: item.failedCount || 1, at: now };
    }
    const report = state.report
      ? removeLargeFiles(state.report, removedIds)
      : state.report;
    const selectedCandidateIds = state.selectedCandidateIds.filter(
      (id) => !removedIds.has(id),
    );

    set({
      candidates,
      verdicts,
      lastFailures,
      report,
      selectedCandidateIds,
    });
    persistCandidates(state.appInfo, candidates, verdicts);
    if (report) {
      persistReport(report, state.appInfo);
    }
    if (report && report.scannedAt > 0) {
      writeStoredSelection(report.scannedAt, state.selectedRuleIds, selectedCandidateIds);
    }
    return { removed, kept };
  },
  dismissFailure: (candidateId) => {
    const lastFailures = { ...get().lastFailures };
    if (!lastFailures[candidateId]) {
      return;
    }
    delete lastFailures[candidateId];
    set({ lastFailures });
  },
  setExcludedRuleIds: async (ruleIds) => {
    try {
      const normalized = await apiSetExcludedRules(ruleIds);
      const state = get();
      const report = state.report
        ? filterReportByExclusions(state.report, normalized)
        : state.report;
      const selectedRuleIds = state.selectedRuleIds.filter(
        (id) => !normalized.includes(id),
      );
      set({
        excludedRuleIds: normalized,
        report,
        selectedRuleIds,
        error: null,
      });
      if (report) {
        persistReport(report, state.appInfo);
      }
    } catch (error) {
      set({ error: getErrorMessage(error) });
      throw error;
    }
  },
  toggleRule: (ruleId) => {
    const state = get();
    const item = findItem(state.report, ruleId);

    if (!item || !isSelectable(item, Boolean(state.report?.isAdmin))) {
      return;
    }

    const selected = state.selectedRuleIds.includes(ruleId)
      ? state.selectedRuleIds.filter((id) => id !== ruleId)
      : [...state.selectedRuleIds, ruleId];

    set({ selectedRuleIds: selected });
    const report = get().report;
    if (report && report.scannedAt > 0) {
      writeStoredSelection(
        report.scannedAt,
        selected,
        state.selectedCandidateIds,
      );
    }
  },
  setRuleSelection: (ruleIds) => {
    const report = get().report;
    if (!report) {
      return;
    }
    const selectable = new Set(
      report.items
        .filter((item) => isSelectable(item, report.isAdmin))
        .map((item) => item.ruleId),
    );
    const selected = Array.from(new Set(ruleIds)).filter((id) =>
      selectable.has(id),
    );
    set({
      selectedRuleIds: selected,
    });
    if (report.scannedAt > 0) {
      writeStoredSelection(
        report.scannedAt,
        selected,
        get().selectedCandidateIds,
      );
    }
  },
  clearRuleSelection: () => {
    set({ selectedRuleIds: [] });
    const state = get();
    if (state.report && state.report.scannedAt > 0) {
      writeStoredSelection(
        state.report.scannedAt,
        [],
        state.selectedCandidateIds,
      );
    }
  },
  toggleCandidate: (candidateId) => {
    const state = get();
    const selectedCandidateIds = state.selectedCandidateIds.includes(
      candidateId,
    )
      ? state.selectedCandidateIds.filter((id) => id !== candidateId)
      : [...state.selectedCandidateIds, candidateId];
    set({ selectedCandidateIds });
    if (state.report && state.report.scannedAt > 0) {
      writeStoredSelection(
        state.report.scannedAt,
        state.selectedRuleIds,
        selectedCandidateIds,
      );
    }
  },
  setCandidateSelection: (candidateIds) => {
    const state = get();
    const available = new Set(state.candidates.map((candidate) => candidate.id));
    const selectedCandidateIds = Array.from(new Set(candidateIds)).filter(
      (id) => available.has(id),
    );
    set({ selectedCandidateIds });
    if (state.report && state.report.scannedAt > 0) {
      writeStoredSelection(
        state.report.scannedAt,
        state.selectedRuleIds,
        selectedCandidateIds,
      );
    }
  },
  clearCandidateSelection: () => {
    const state = get();
    set({ selectedCandidateIds: [] });
    if (state.report && state.report.scannedAt > 0) {
      writeStoredSelection(
        state.report.scannedAt,
        state.selectedRuleIds,
        [],
      );
    }
  },
  ignoreCandidateObject: (candidate) => {
    const state = get();
    const existing = state.candidates.find((item) => item.id === candidate.id);
    const ignoredCandidate = existing ?? candidate;
    const candidates = state.candidates.filter(
      (item) => item.id !== candidate.id,
    );
    const ignoredCandidates = state.ignoredCandidates.some(
      (item) => item.id === candidate.id,
    )
      ? state.ignoredCandidates.map((item) =>
          item.id === candidate.id ? ignoredCandidate : item,
        )
      : [...state.ignoredCandidates, ignoredCandidate];
    const verdicts = { ...state.verdicts };
    delete verdicts[candidate.id];
    const selectedCandidateIds = state.selectedCandidateIds.filter(
      (id) => id !== candidate.id,
    );

    set({ candidates, ignoredCandidates, verdicts, selectedCandidateIds });
    writeIgnoredCandidates(ignoredCandidates);
    persistCandidates(state.appInfo, candidates, verdicts);
  },
  ignoreCandidate: (candidateId) => {
    const state = get();
    const candidate = state.candidates.find((item) => item.id === candidateId);
    if (!candidate) {
      return;
    }
    get().ignoreCandidateObject(candidate);
  },
  unignoreCandidate: (candidateId) => {
    const state = get();
    const candidate = state.ignoredCandidates.find(
      (item) => item.id === candidateId,
    );
    if (!candidate) {
      return;
    }

    const ignoredCandidates = state.ignoredCandidates.filter(
      (item) => item.id !== candidateId,
    );
    const treeSource =
      candidate.source === '目录树' ||
      candidate.source === '规则树' ||
      candidate.source === '清理规则';
    const candidates =
      treeSource || state.candidates.some((item) => item.id === candidateId)
        ? state.candidates
        : [...state.candidates, candidate].sort(
            (left, right) => right.sizeBytes - left.sizeBytes,
          );

    set({ candidates, ignoredCandidates });
    writeIgnoredCandidates(ignoredCandidates);
    persistCandidates(state.appInfo, candidates, state.verdicts);
  },
  restoreAllIgnoredCandidates: () => {
    const state = get();
    if (state.ignoredCandidates.length === 0) {
      return;
    }

    const byId = new Map<string, AiCandidate>();
    for (const candidate of [
      ...state.candidates,
      ...state.ignoredCandidates.filter(
        (item) =>
          item.source !== '目录树' &&
          item.source !== '规则树' &&
          item.source !== '清理规则',
      ),
    ]) {
      byId.set(candidate.id, candidate);
    }
    const candidates = Array.from(byId.values()).sort(
      (left, right) => right.sizeBytes - left.sizeBytes,
    );

    set({ candidates, ignoredCandidates: [] });
    writeIgnoredCandidates([]);
    persistCandidates(state.appInfo, candidates, state.verdicts);
  },
  removeCandidateIds: (candidateIds) => {
    const state = get();
    const removed = new Set(candidateIds);
    const candidates = state.candidates.filter(
      (candidate) => !removed.has(candidate.id),
    );
    const verdicts = Object.fromEntries(
      Object.entries(state.verdicts).filter(([id]) => !removed.has(id)),
    );
    const selectedCandidateIds = state.selectedCandidateIds.filter(
      (id) => !removed.has(id),
    );
    const report = state.report
      ? removeLargeFiles(state.report, removed)
      : state.report;

    set({ candidates, verdicts, selectedCandidateIds, report });
    persistCandidates(state.appInfo, candidates, verdicts);
    if (report) {
      persistReport(report, state.appInfo);
    }
  },
  analyzeCandidates: async (config, candidateIds) => {
    if (get().analyzing) {
      return null;
    }

    const ids = candidateIds.filter((id) =>
      get().candidates.some(
        (candidate) => candidate.id === id && candidate.kind !== 'folder',
      ),
    );
    if (ids.length === 0) {
      set({ error: '文件夹需要先打开目录树，再逐层研判其子项。' });
      return null;
    }

    return runAnalysis(config, ids);
  },
  analyzeAllUnified: async (config) => {
    if (get().analyzing) {
      return null;
    }

    const candidateIds = get()
      .candidates.filter(
        (candidate) =>
          candidate.kind === 'file' &&
          candidate.source !== '目录树' &&
          candidate.source !== '规则树' &&
          candidate.source !== '清理规则',
      )
      .map((candidate) => candidate.id);
    if (candidateIds.length === 0) {
      set({ error: '没有可研判的单文件候选。' });
      return null;
    }

    return runAnalysis(config, candidateIds);
  },
  analyzeTreeCandidates: async (config, candidateIds) => {
    if (get().analyzing) {
      return null;
    }

    const ids = Array.from(new Set(candidateIds));
    if (ids.length === 0) {
      return null;
    }

    return runAnalysis(config, ids);
  },
  cancelAnalyze: () => {
    if (!get().analyzing) {
      return;
    }
    analysisGeneration += 1;
    set({ analyzing: false, error: null });
    void apiCancelLlmAnalyze().catch(() => {
      // 后端请求已结束或取消失败时，界面仍然立即停止等待。
    });
  },
  applyRuleTreeCleanResult: (ruleId, result) => {
    const state = get();
    const ruleItem = state.report?.items.find((item) => item.ruleId === ruleId);
    if (!state.report || !ruleItem) {
      return;
    }

    const ruleResult: CleanResult = {
      ...result,
      items: [
        {
          id: ruleId,
          title: ruleItem.title,
          bytes: result.bytes,
          fileCount: result.fileCount,
          failedCount: result.failedCount,
          mode: result.items[0]?.mode ?? 'permanent',
        },
      ],
    };
    const report = applyRuleCleanResult(state.report, ruleResult);
    const selectedRuleIds = state.selectedRuleIds.filter(
      (id) =>
        id !== ruleId ||
        (report.items.find((item) => item.ruleId === id)?.exists ?? false),
    );
    const ruleVerdicts = { ...state.ruleVerdicts };
    delete ruleVerdicts[ruleId];

    set({ report, selectedRuleIds, ruleVerdicts });
    persistReport(report, state.appInfo);
    persistRuleVerdicts(state.appInfo, ruleVerdicts);
  },
  cleanSelection: async (mode) => {
    const state = get();
    const ruleIds = state.selectedRuleIds;
    const candidateIds = state.selectedCandidateIds.filter((id) =>
      state.candidates.some((candidate) => candidate.id === id),
    );

    if (ruleIds.length === 0 && candidateIds.length === 0) {
      const message = '请先选择要清理的项目。';
      set({ error: message });
      throw new Error(message);
    }

    set({ cleaning: true, error: null });

    try {
      const result = await apiCleanItems(
        ruleIds,
        candidateIds,
        mode === 'permanent',
      );
      const current = get();

      if (current.report) {
        // 规则项按本次结果扣减；候选项目（含大文件）统一交给
        // applyCandidateCleanResult 处理，失败项会保留在报告中。
        const updated = applyRuleCleanResult(current.report, result);
        const cleanedRuleIds = new Set(
          result.items
            .filter(
              (item) =>
                ruleIds.includes(item.id) && item.failedCount === 0,
            )
            .map((item) => item.id),
        );
        const selectedRuleIds = current.selectedRuleIds.filter(
          (id) => !cleanedRuleIds.has(id),
        );
        const ruleVerdicts = { ...current.ruleVerdicts };
        for (const id of cleanedRuleIds) {
          delete ruleVerdicts[id];
        }
        set({ report: updated, selectedRuleIds, ruleVerdicts });
        persistReport(updated, current.appInfo);
        persistRuleVerdicts(current.appInfo, ruleVerdicts);
      }

      if (candidateIds.length > 0) {
        get().applyCandidateCleanResult(candidateIds, result);
      }

      const [driveResult, historyResult] = await Promise.allSettled([
        apiGetDriveInfo(),
        apiGetHistory(),
      ]);

      if (driveResult.status === 'fulfilled') {
        set({ drive: driveResult.value });
      }
      if (historyResult.status === 'fulfilled') {
        set({ history: historyResult.value });
      }

      return result;
    } catch (error) {
      set({ error: getErrorMessage(error) });
      throw error;
    } finally {
      set({ cleaning: false });
    }
  },
  clearHistory: async () => {
    try {
      await apiClearHistory();
      set({ history: [] });
      clearStoredSelection();
    } catch (error) {
      set({ error: getErrorMessage(error) });
      throw error;
    }
  },
  clearError: () => set({ error: null }),
}));

export function resetCleanupStore() {
  bootstrapPromise = null;
  cancelRequested = false;
  scanPollGeneration += 1;
  analysisGeneration += 1;
  clearScanCaches();
  clearStoredSelection();
  writeIgnoredCandidates([]);
  useCleanup.setState(DATA_RESET);
}
