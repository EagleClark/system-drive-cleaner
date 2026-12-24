import { create } from 'zustand';
import {
  apiBeginScan,
  apiCancelScan,
  apiCleanCandidates,
  apiCleanRules,
  apiClearHistory,
  apiGetAppInfo,
  apiGetDriveInfo,
  apiGetHistory,
  apiLlmAnalyze,
  apiScanAiCandidates,
  apiScanCleanup,
  subscribeScanProgress,
} from '../api/cleaner';
import { isTauriRuntime } from '../desktop';
import { getErrorMessage } from '../format';
import { defaultSelectedRuleIds } from '../rules';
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
  ScanReport,
} from '../types';

interface CleanupState {
  ready: boolean;
  isDesktop: boolean;
  scanning: boolean;
  scanLabel: string;
  scanCurrent: number;
  scanTotal: number;
  drive: DriveInfo | null;
  appInfo: AppInfo | null;
  report: ScanReport | null;
  candidates: AiCandidate[];
  verdicts: Record<string, AiVerdict>;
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
  selectRuleGroup: (risk: RiskLevel) => void;
  clearRuleGroup: (risk: RiskLevel) => void;
  clearRuleSelection: () => void;
  toggleCandidate: (candidateId: string) => void;
  setCandidateSelection: (candidateIds: string[]) => void;
  clearCandidateSelection: () => void;
  analyzeAll: (config: LlmConfig) => Promise<AiVerdict[] | null>;
  cleanRules: (mode: CleanTransport) => Promise<CleanResult>;
  cleanCandidates: (mode: CleanTransport) => Promise<CleanResult>;
  clearHistory: () => Promise<void>;
  clearError: () => void;
}

let bootstrapPromise: Promise<void> | null = null;
let unsubscribeProgress: (() => void) | null = null;
let cancelRequested = false;

const DATA_RESET = {
  ready: false,
  isDesktop: false,
  scanning: false,
  scanLabel: '',
  scanCurrent: 0,
  scanTotal: 0,
  drive: null,
  appInfo: null,
  report: null,
  candidates: [],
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

export const useCleanup = create<CleanupState>()((set, get) => ({
  ...DATA_RESET,
  bootstrap: () => {
    if (bootstrapPromise) {
      return bootstrapPromise;
    }

    bootstrapPromise = (async () => {
      try {
        unsubscribeProgress?.();
        unsubscribeProgress = await subscribeScanProgress((progress) => {
          if (cancelRequested) {
            return;
          }

          set({
            scanLabel: progress.label,
            scanCurrent: progress.current,
            scanTotal: progress.total,
          });
        });

        const [appInfo, drive, history] = await Promise.all([
          apiGetAppInfo(),
          apiGetDriveInfo(),
          apiGetHistory(),
        ]);

        const cached = readScanCache(appInfo.version);
        const cachedCandidates = readCandidateCache(appInfo.version, appInfo.sessionId);
        const report = cached
          ? { ...cached.report, isAdmin: drive.isAdmin }
          : null;

        set({
          appInfo,
          drive,
          history,
          report,
          candidates: cachedCandidates?.candidates ?? [],
          verdicts: cachedCandidates?.verdicts ?? {},
          candidatesLoaded: Boolean(cachedCandidates),
          selectedRuleIds: report ? defaultSelectedRuleIds(report) : [],
          ready: true,
          isDesktop: isTauriRuntime(),
          error: null,
        });

        // 只有首次运行，或上次扫描已超过自动刷新期限时才自动扫描。
        // 页面间跳转和普通重新打开都会优先复用本机缓存。
        const needsAutoScan = !report || !isScanFresh(report.scannedAt);
        const alreadyAttempted = hasAttemptedAutoScan(
          appInfo.version,
          appInfo.sessionId,
        );

        if (needsAutoScan && !alreadyAttempted) {
          markAutoScanAttempted(appInfo.version, appInfo.sessionId);
          await get().scanAll();
        }
      } catch (error) {
        set({ ready: true, error: getErrorMessage(error) });
      }
    })();

    return bootstrapPromise;
  },
  scanAll: async () => {
    if (get().scanning || get().cleaning) {
      return;
    }

    cancelRequested = false;
    set({
      scanning: true,
      error: null,
      scanLabel: '正在准备扫描…',
      scanCurrent: 0,
      scanTotal: 0,
    });

    try {
      await apiBeginScan();
      const report = await apiScanCleanup();
      const appInfo = get().appInfo;

      set({
        report,
        selectedRuleIds: defaultSelectedRuleIds(report),
      });
      persistReport(report, appInfo);

      if (cancelRequested) {
        return;
      }

      const candidates = await apiScanAiCandidates();

      if (cancelRequested) {
        return;
      }

      set({
        candidates,
        selectedCandidateIds: [],
        verdicts: {},
        candidatesLoaded: true,
      });
      persistCandidates(get().appInfo, candidates, {});

      try {
        const drive = await apiGetDriveInfo();
        set({ drive });
      } catch {
        // 容量刷新失败不影响清理建议结果。
      }
    } catch (error) {
      const message = getErrorMessage(error);
      if (message !== 'SCAN_CANCELLED' && !cancelRequested) {
        set({ error: message });
      }
    } finally {
      set({
        scanning: false,
        scanLabel: '',
        scanCurrent: 0,
        scanTotal: 0,
      });
      cancelRequested = false;
    }
  },
  scanOnlyCandidates: async () => {
    if (get().scanning || get().cleaning) {
      return;
    }

    cancelRequested = false;
    set({
      scanning: true,
      error: null,
      scanLabel: '正在查找 AI 候选项目',
      scanCurrent: 0,
      scanTotal: 0,
    });

    try {
      await apiBeginScan();
      const candidates = await apiScanAiCandidates();

      if (cancelRequested) {
        return;
      }

      set({
        candidates,
        selectedCandidateIds: [],
        verdicts: {},
        candidatesLoaded: true,
      });
      persistCandidates(get().appInfo, candidates, {});
    } catch (error) {
      const message = getErrorMessage(error);
      if (message !== 'SCAN_CANCELLED' && !cancelRequested) {
        set({ error: message });
      }
    } finally {
      set({
        scanning: false,
        scanLabel: '',
        scanCurrent: 0,
        scanTotal: 0,
      });
      cancelRequested = false;
    }
  },
  cancelScan: () => {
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
  analyzeAll: async (config) => {
    if (get().analyzing) {
      return null;
    }

    const ids = get().candidates.map((candidate) => candidate.id);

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
  unsubscribeProgress?.();
  unsubscribeProgress = null;
  bootstrapPromise = null;
  cancelRequested = false;
  clearScanCaches();
  useCleanup.setState(DATA_RESET);
}
