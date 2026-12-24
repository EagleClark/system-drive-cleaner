import { create } from 'zustand';
import {
  apiCancelScan,
  apiCleanCandidates,
  apiCleanRules,
  apiClearHistory,
  apiGetAppInfo,
  apiGetDriveInfo,
  apiGetHistory,
  apiGetScanState,
  apiLlmAnalyze,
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
  readScanCache,
  writeCandidateCache,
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
  scanFollow: boolean;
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
  candidatesLoaded: boolean;
  selectedRuleIds: string[];
  selectedCandidateIds: string[];
  history: HistoryEntry[];
  cleaning: boolean;
  analyzing: boolean;
  error: string | null;
  bootstrap: () => Promise<void>;
  scanAll: (follow?: boolean) => Promise<void>;
  scanOnlyCandidates: () => Promise<void>;
  setScanFollow: (follow: boolean) => void;
  cancelScan: () => void;
  refreshDrive: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  toggleRule: (ruleId: string) => void;
  selectSafeRules: () => void;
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
  cleanRules: (mode: CleanTransport) => Promise<CleanResult>;
  cleanCandidates: (mode: CleanTransport) => Promise<CleanResult>;
  clearHistory: () => Promise<void>;
  clearError: () => void;
}

let bootstrapPromise: Promise<void> | null = null;
let cancelRequested = false;
let scanPollGeneration = 0;
const IGNORED_CANDIDATES_KEY = 'drivetidy-ignored-candidates';

const DATA_RESET = {
  ready: false,
  isDesktop: false,
  scanning: false,
  scanStatus: 'idle',
  scanMode: 'full',
  scanFollow: false,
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
      next.report = report;
      next.selectedRuleIds = defaultSelectedRuleIds(report);
    }

    if (snapshot.mode !== 'rules' && snapshot.candidates) {
      const verdicts = options.preserveVerdicts ? current.verdicts : {};
      const split = splitIgnoredCandidates(
        snapshot.candidates,
        current.ignoredCandidates,
      );
      const available = new Set(split.visible.map((candidate) => candidate.id));
      next.candidates = split.visible;
      next.ignoredCandidates = split.ignored;
      next.candidatesLoaded = true;
      next.selectedCandidateIds = [];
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
    if (snapshot.mode !== 'rules' && snapshot.candidates) {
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

async function beginScan(mode: ScanJobMode, follow = false) {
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
    scanFollow: follow,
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
        let report = cached
          ? { ...cached.report, isAdmin: drive.isAdmin }
          : null;
        let candidates = cachedCandidates?.candidates ?? [];
        let ignoredCandidates = readIgnoredCandidates();
        let verdicts = cachedCandidates?.verdicts ?? {};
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

        const split = splitIgnoredCandidates(candidates, ignoredCandidates);
        candidates = split.visible;
        ignoredCandidates = split.ignored;
        const visibleIds = new Set(candidates.map((candidate) => candidate.id));
        verdicts = Object.fromEntries(
          Object.entries(verdicts).filter(([id]) => visibleIds.has(id)),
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
          candidatesLoaded,
          selectedRuleIds: report ? defaultSelectedRuleIds(report) : [],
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
  scanAll: async (follow = false) => {
    await beginScan(hasActiveAiReview() ? 'full' : 'rules', follow);
  },
  scanOnlyCandidates: async () => {
    if (!hasActiveAiReview()) {
      set({ error: '请先在设置中配置并启用 AI 模型，再查找 AI 候选。' });
      return;
    }

    await beginScan('candidates');
  },
  setScanFollow: (follow) => {
    set({ scanFollow: follow });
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

    set({ candidates, verdicts, selectedCandidateIds });
    persistCandidates(state.appInfo, candidates, verdicts);
  },
  analyzeAll: async (config) => {
    if (get().analyzing) {
      return null;
    }

    const ids = get()
      .candidates.filter(
        (candidate) =>
          candidate.source !== '大目录' && candidate.source !== '目录树',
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

    set({ analyzing: true, error: null });

    try {
      const verdicts = await apiLlmAnalyze(config, ids);
      const merged = { ...get().verdicts };
      for (const verdict of verdicts) {
        merged[verdict.id] = verdict;
      }
      set({ verdicts: merged });
      persistCandidates(get().appInfo, get().candidates, merged);
      return verdicts;
    } catch (error) {
      set({ error: getErrorMessage(error) });
      return null;
    } finally {
      set({ analyzing: false });
    }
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
