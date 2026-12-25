import { create } from 'zustand';
import {
  apiCancelScan,
  apiCancelLlmAnalyze,
  apiCleanCandidates,
  apiCleanItems,
  apiCleanRules,
  apiClearHistory,
  apiGetAppInfo,
  apiGetDriveInfo,
  apiGetHistory,
  apiGetScanState,
  apiLlmAnalyze,
  apiLlmAnalyzeItems,
  apiStartScan,
} from '../api/cleaner';
import { isTauriRuntime } from '../desktop';
import { getErrorMessage } from '../format';
import { defaultSelectedRuleIds } from '../rules';
import { isLlmActive, useLlm } from './llm';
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
  CleanupItem,
  DriveInfo,
  HistoryEntry,
  LlmConfig,
  RiskLevel,
  ScanChecklistItem,
  ScanJobMode,
  ScanJobStatus,
  ScanReport,
  ScanStateSnapshot,
} from '../types';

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
  cleaning: boolean;
  analyzing: boolean;
  error: string | null;
  bootstrap: () => Promise<void>;
  scanAll: () => Promise<void>;
  scanOnlyCandidates: () => Promise<void>;
  cancelScan: () => void;
  refreshDrive: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  toggleRule: (ruleId: string) => void;
  selectSafeRules: () => void;
  setRuleSelection: (ruleIds: string[]) => void;
  selectRuleGroup: (risk: RiskLevel) => void;
  clearRuleGroup: (risk: RiskLevel) => void;
  clearRuleSelection: () => void;
  toggleCandidate: (candidateId: string) => void;
  setCandidateSelection: (candidateIds: string[]) => void;
  clearCandidateSelection: () => void;
  ignoreCandidate: (candidateId: string) => void;
  ignoreCandidateObject: (candidate: AiCandidate) => void;
  unignoreCandidate: (candidateId: string) => void;
  restoreAllIgnoredCandidates: () => void;
  removeCandidateIds: (candidateIds: string[]) => void;
  analyzeAll: (config: LlmConfig) => Promise<AiVerdict[] | null>;
  analyzeRuleItems: (
    config: LlmConfig,
    ruleIds: string[],
  ) => Promise<AiVerdict[] | null>;
  analyzeCandidates: (
    config: LlmConfig,
    candidateIds: string[],
  ) => Promise<AiVerdict[] | null>;
  analyzeAllUnified: (config: LlmConfig) => Promise<AiVerdict[] | null>;
  analyzeTreeCandidates: (
    config: LlmConfig,
    candidateIds: string[],
  ) => Promise<AiVerdict[] | null>;
  cancelAnalyze: () => void;
  applyRuleTreeCleanResult: (ruleId: string, result: CleanResult) => void;
  cleanRules: (mode: CleanTransport) => Promise<CleanResult>;
  cleanCandidates: (mode: CleanTransport) => Promise<CleanResult>;
  cleanSelection: (mode: CleanTransport) => Promise<CleanResult>;
  clearHistory: () => Promise<void>;
  clearError: () => void;
}

let bootstrapPromise: Promise<void> | null = null;
let cancelRequested = false;
let scanPollGeneration = 0;
let analysisGeneration = 0;
const IGNORED_CANDIDATES_KEY = 'drivetidy-ignored-candidates';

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

function ruleAiCandidate(item: CleanupItem): AiCandidate {
  return {
    id: item.ruleId,
    name: item.title,
    path: item.paths[0] ?? '',
    kind: 'folder',
    source: '清理规则',
    sizeBytes: item.bytes,
    fileCount: item.fileCount,
    modifiedAt: item.newestModifiedAt,
    ageDays:
      item.newestModifiedAt > 0
        ? Math.max(
            0,
            Math.floor((Date.now() - item.newestModifiedAt) / 86_400_000),
          )
        : 0,
    extension: null,
  };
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
      const report = {
        ...snapshot.report,
        isAdmin: current.drive?.isAdmin ?? snapshot.report.isAdmin,
      };
      const ruleIds = new Set(report.items.map((item) => item.ruleId));
      const preserved = options.preserveVerdicts ? current.ruleVerdicts : {};
      next.report = report;
      next.selectedRuleIds = defaultSelectedRuleIds(report);
      next.ruleVerdicts = Object.fromEntries(
        Object.entries(preserved).filter(([id]) => ruleIds.has(id)),
      );
    }

    if (snapshot.candidates) {
      const verdicts = options.preserveVerdicts ? current.verdicts : {};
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
      next.selectedCandidateIds = defaultSelectedCandidateIds(split.visible);
      next.verdicts = Object.fromEntries(
        Object.entries(verdicts).filter(([id]) => available.has(id)),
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
    if (state.report) {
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

async function pollUntilTerminal(
  initial: ScanStateSnapshot,
  generation: number,
) {
  let snapshot = initial;

  while (snapshot.status === 'running' && generation === scanPollGeneration) {
    await delay(140);
    if (generation !== scanPollGeneration) {
      return;
    }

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
    const initial = await apiStartScan(mode);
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

export const useCleanup = create<CleanupState>()((set, get) => ({
  ...DATA_RESET,
  bootstrap: () => {
    if (bootstrapPromise) {
      return bootstrapPromise;
    }

    bootstrapPromise = (async () => {
      try {
        const [appInfo, drive, history, scanState] = await Promise.all([
          apiGetAppInfo(),
          apiGetDriveInfo(),
          apiGetHistory(),
          apiGetScanState(),
        ]);

        const cached = readScanCache(appInfo.version);
        const cachedCandidates = readCandidateCache(appInfo.version, appInfo.sessionId);
        const cachedRuleVerdicts = readRuleVerdicts(
          appInfo.version,
          appInfo.sessionId,
        );
        let report = cached
          ? { ...cached.report, isAdmin: drive.isAdmin }
          : null;
        let candidates = cachedCandidates?.candidates ?? [];
        let ignoredCandidates = readIgnoredCandidates();
        const verdicts = cachedCandidates?.verdicts ?? {};
        let candidatesLoaded = Boolean(cachedCandidates);

        // 后端仍有当前进程的扫描任务时，它比页面缓存更新。
        // 页面切换不会重启 Rust 任务；这里重新接上即可。
        if (scanState.status === 'completed') {
          if (scanState.report) {
            report = { ...scanState.report, isAdmin: drive.isAdmin };
          }
          if (scanState.candidates) {
            candidates = scanState.candidates;
            candidatesLoaded = true;
          }
        } else if (scanState.status === 'running') {
          if (!report && scanState.report) {
            report = { ...scanState.report, isAdmin: drive.isAdmin };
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
          selectedRuleIds: report ? defaultSelectedRuleIds(report) : [],
          selectedCandidateIds: defaultSelectedCandidateIds(candidates),
          ready: true,
          isDesktop: isTauriRuntime(),
          error: null,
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
        const needsAutoScan =
          scanState.status === 'idle' &&
          (!currentReport || !isScanFresh(currentReport.scannedAt));
        const alreadyAttempted = hasAttemptedAutoScan(
          appInfo.version,
          appInfo.sessionId,
        );

        if (needsAutoScan && !alreadyAttempted) {
          markAutoScanAttempted(appInfo.version, appInfo.sessionId);
          await get().scanAll();
        }
      } catch (error) {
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
  refreshDrive: async () => {
    try {
      const drive = await apiGetDriveInfo();
      set({ drive });
    } catch (error) {
      set({ error: getErrorMessage(error) });
    }
  },
  refreshHistory: async () => {
    try {
      const history = await apiGetHistory();
      set({ history });
    } catch (error) {
      set({ error: getErrorMessage(error) });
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
  },
  selectSafeRules: () => {
    const report = get().report;
    if (!report) {
      return;
    }

    set({
      selectedRuleIds: report.items
        .filter(
          (item) =>
            isSelectable(item, report.isAdmin) && item.risk === 'safe',
        )
        .map((item) => item.ruleId),
    });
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
    set({
      selectedRuleIds: Array.from(new Set(ruleIds)).filter((id) =>
        selectable.has(id),
      ),
    });
  },
  selectRuleGroup: (risk) => {
    const report = get().report;
    if (!report) {
      return;
    }

    const groupIds = report.items
      .filter(
        (item) =>
          item.risk === risk && isSelectable(item, report.isAdmin),
      )
      .map((item) => item.ruleId);

    set((state) => ({
      selectedRuleIds: Array.from(
        new Set([...state.selectedRuleIds, ...groupIds]),
      ),
    }));
  },
  clearRuleGroup: (risk) => {
    const report = get().report;
    if (!report) {
      return;
    }

    const groupIds = new Set(
      report.items
        .filter((item) => item.risk === risk)
        .map((item) => item.ruleId),
    );

    set((state) => ({
      selectedRuleIds: state.selectedRuleIds.filter(
        (id) => !groupIds.has(id),
      ),
    }));
  },
  clearRuleSelection: () => set({ selectedRuleIds: [] }),
  toggleCandidate: (candidateId) => {
    set((state) => ({
      selectedCandidateIds: state.selectedCandidateIds.includes(candidateId)
        ? state.selectedCandidateIds.filter((id) => id !== candidateId)
        : [...state.selectedCandidateIds, candidateId],
    }));
  },
  setCandidateSelection: (candidateIds) => {
    const available = new Set(get().candidates.map((candidate) => candidate.id));
    set({
      selectedCandidateIds: Array.from(new Set(candidateIds)).filter((id) =>
        available.has(id),
      ),
    });
  },
  clearCandidateSelection: () => set({ selectedCandidateIds: [] }),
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
    const candidates =
      candidate.source === '目录树'
        ? state.candidates
        : state.candidates.some((item) => item.id === candidateId)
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
      ...state.ignoredCandidates.filter((item) => item.source !== '目录树'),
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
  analyzeAll: async (config) => {
    if (get().analyzing) {
      return null;
    }

    const ids = get()
      .candidates.filter(
        (candidate) =>
          candidate.kind !== 'folder' &&
          candidate.source !== '大目录' &&
          candidate.source !== '目录树',
      )
      .map((candidate) => candidate.id);

    if (ids.length === 0) {
      set({
        error: get().candidatesLoaded
          ? '没有待研判的候选项。'
          : 'AI 候选列表尚未加载，请先重新查找候选。',
      });
      return null;
    }

    const generation = ++analysisGeneration;
    set({ analyzing: true, error: null });

    try {
      const verdicts = await apiLlmAnalyze(config, ids);
      if (generation !== analysisGeneration) {
        return null;
      }
      const merged = { ...get().verdicts };
      for (const verdict of verdicts) {
        merged[verdict.id] = verdict;
      }
      set({ verdicts: merged });
      persistCandidates(get().appInfo, get().candidates, merged);
      return verdicts;
    } catch (error) {
      if (generation === analysisGeneration) {
        set({ error: getErrorMessage(error) });
      }
      return null;
    } finally {
      if (generation === analysisGeneration) {
        set({ analyzing: false });
      }
    }
  },
  analyzeRuleItems: async (config, ruleIds) => {
    if (get().analyzing) {
      return null;
    }

    const report = get().report;
    const items = report?.items.filter((item) => ruleIds.includes(item.ruleId)) ?? [];
    if (items.length === 0) {
      set({ error: '没有可研判的清理建议项。' });
      return null;
    }

    const generation = ++analysisGeneration;
    set({ analyzing: true, error: null });

    try {
      const verdicts = await apiLlmAnalyzeItems(
        config,
        items.map(ruleAiCandidate),
      );
      if (generation !== analysisGeneration) {
        return null;
      }
      const merged = { ...get().ruleVerdicts };
      for (const verdict of verdicts) {
        merged[verdict.id] = verdict;
      }
      set({ ruleVerdicts: merged });
      persistRuleVerdicts(get().appInfo, merged);
      return verdicts;
    } catch (error) {
      if (generation === analysisGeneration) {
        set({ error: getErrorMessage(error) });
      }
      return null;
    } finally {
      if (generation === analysisGeneration) {
        set({ analyzing: false });
      }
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

    const generation = ++analysisGeneration;
    set({ analyzing: true, error: null });

    try {
      const verdicts = await apiLlmAnalyze(config, ids);
      if (generation !== analysisGeneration) {
        return null;
      }
      const merged = { ...get().verdicts };
      for (const verdict of verdicts) {
        merged[verdict.id] = verdict;
      }
      set({ verdicts: merged });
      persistCandidates(get().appInfo, get().candidates, merged);
      return verdicts;
    } catch (error) {
      if (generation === analysisGeneration) {
        set({ error: getErrorMessage(error) });
      }
      return null;
    } finally {
      if (generation === analysisGeneration) {
        set({ analyzing: false });
      }
    }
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

    const generation = ++analysisGeneration;
    set({ analyzing: true, error: null });

    try {
      const verdicts = await apiLlmAnalyze(config, candidateIds);
      if (generation !== analysisGeneration) {
        return null;
      }
      const mergedCandidates = { ...get().verdicts };
      for (const verdict of verdicts) {
        mergedCandidates[verdict.id] = verdict;
      }
      set({ verdicts: mergedCandidates });
      persistCandidates(get().appInfo, get().candidates, mergedCandidates);
      return verdicts;
    } catch (error) {
      if (generation === analysisGeneration) {
        set({ error: getErrorMessage(error) });
      }
      return null;
    } finally {
      if (generation === analysisGeneration) {
        set({ analyzing: false });
      }
    }
  },
  analyzeTreeCandidates: async (config, candidateIds) => {
    if (get().analyzing) {
      return null;
    }

    const ids = Array.from(new Set(candidateIds));
    if (ids.length === 0) {
      return null;
    }

    const generation = ++analysisGeneration;
    set({ analyzing: true, error: null });

    try {
      const verdicts = await apiLlmAnalyze(config, ids);
      if (generation !== analysisGeneration) {
        return null;
      }
      const merged = { ...get().verdicts };
      for (const verdict of verdicts) {
        merged[verdict.id] = verdict;
      }
      set({ verdicts: merged });
      persistCandidates(get().appInfo, get().candidates, merged);
      return verdicts;
    } catch (error) {
      if (generation === analysisGeneration) {
        set({ error: getErrorMessage(error) });
      }
      return null;
    } finally {
      if (generation === analysisGeneration) {
        set({ analyzing: false });
      }
    }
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
  cleanRules: async (mode) => {
    const ids = get().selectedRuleIds;

    if (ids.length === 0) {
      const message = '请先选择要清理的项目。';
      set({ error: message });
      throw new Error(message);
    }

    set({ cleaning: true, error: null });

    try {
      const result = await apiCleanRules(ids, mode === 'permanent');
      const state = get();

      if (state.report) {
        const updated = applyRuleCleanResult(state.report, result);
        const completed = new Set(
          result.items
            .filter((item) => item.failedCount === 0)
            .map((item) => item.id),
        );
        const selectedRuleIds = state.selectedRuleIds.filter(
          (id) => !completed.has(id),
        );

        set({ report: updated, selectedRuleIds });
        persistReport(updated, state.appInfo);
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
  cleanCandidates: async (mode) => {
    const ids = get().selectedCandidateIds;

    if (ids.length === 0) {
      const message = '请先选择要清理的候选项。';
      set({ error: message });
      throw new Error(message);
    }

    set({ cleaning: true, error: null });

    try {
      const result = await apiCleanCandidates(ids, mode === 'permanent');
      const removed = new Set(ids);

      set((state) => {
        const verdicts = { ...state.verdicts };
        for (const id of ids) {
          delete verdicts[id];
        }

        return {
          candidates: state.candidates.filter(
            (candidate) => !removed.has(candidate.id),
          ),
          selectedCandidateIds: [],
          verdicts,
          report: state.report
            ? removeLargeFiles(state.report, removed)
            : state.report,
        };
      });
      persistCandidates(get().appInfo, get().candidates, get().verdicts);
      if (get().report) {
        persistReport(get().report!, get().appInfo);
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
      const candidateSet = new Set(candidateIds);

      if (current.report) {
        const updated = removeLargeFiles(
          applyRuleCleanResult(current.report, result),
          candidateSet,
        );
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

      set((previous) => {
        const verdicts = { ...previous.verdicts };
        for (const id of candidateIds) {
          delete verdicts[id];
        }
        return {
          candidates: previous.candidates.filter(
            (candidate) => !candidateSet.has(candidate.id),
          ),
          selectedCandidateIds: previous.selectedCandidateIds.filter(
            (id) => !candidateSet.has(id),
          ),
          verdicts,
        };
      });
      persistCandidates(get().appInfo, get().candidates, get().verdicts);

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
    } catch (error) {
      set({ error: getErrorMessage(error) });
    }
  },
  clearError: () => set({ error: null }),
}));

export function resetCleanupStore() {
  bootstrapPromise = null;
  cancelRequested = false;
  scanPollGeneration += 1;
  clearScanCaches();
  writeIgnoredCandidates([]);
  useCleanup.setState(DATA_RESET);
}
