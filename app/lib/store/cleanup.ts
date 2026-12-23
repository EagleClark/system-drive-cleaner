import { create } from 'zustand';
import {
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
import { getErrorMessage } from '../format';
import { isTauriRuntime } from '../desktop';
import { defaultSelectedRuleIds } from '../rules';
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
  selectedRuleIds: string[];
  selectedCandidateIds: string[];
  history: HistoryEntry[];
  cleaning: boolean;
  analyzing: boolean;
  error: string | null;
  bootstrap: () => Promise<void>;
  scanAll: () => Promise<void>;
  rescanRules: () => Promise<void>;
  refreshDrive: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  toggleRule: (ruleId: string) => void;
  selectSafeRules: () => void;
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

        set({
          appInfo,
          drive,
          history,
          ready: true,
          isDesktop: isTauriRuntime(),
          error: null,
        });
        await get().scanAll();
      } catch (error) {
        set({ ready: true, error: getErrorMessage(error) });
      }
    })();

    return bootstrapPromise;
  },
  scanAll: async () => {
    if (get().scanning) {
      return;
    }

    set({
      scanning: true,
      error: null,
      scanLabel: '正在准备扫描…',
      scanCurrent: 0,
      scanTotal: 0,
    });

    try {
      const report = await apiScanCleanup();
      set({
        report,
        selectedRuleIds: defaultSelectedRuleIds(report),
        scanLabel: '正在寻找需要 AI 判断的项目…',
      });

      const candidates = await apiScanAiCandidates();
      set({
        candidates,
        selectedCandidateIds: [],
        verdicts: {},
      });

      try {
        const drive = await apiGetDriveInfo();
        set({ drive });
      } catch {
        // 容量刷新失败不影响清理建议结果。
      }
    } catch (error) {
      set({ error: getErrorMessage(error) });
    } finally {
      set({ scanning: false, scanLabel: '' });
    }
  },
  rescanRules: async () => {
    if (get().scanning) {
      return;
    }

    set({
      scanning: true,
      error: null,
      scanLabel: '正在重新扫描清理建议…',
      scanCurrent: 0,
      scanTotal: 0,
    });

    try {
      const report = await apiScanCleanup();
      set({
        report,
        selectedRuleIds: defaultSelectedRuleIds(report),
      });
    } catch (error) {
      set({ error: getErrorMessage(error) });
    } finally {
      set({ scanning: false, scanLabel: '' });
    }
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
      set({ error: '没有待研判的候选项。' });
      return null;
    }

    set({ analyzing: true, error: null });

    try {
      const verdicts = await apiLlmAnalyze(config, ids);
      set((state) => {
        const merged = { ...state.verdicts };
        for (const verdict of verdicts) {
          merged[verdict.id] = verdict;
        }
        return { verdicts: merged };
      });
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

      await get().rescanRules();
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
  useCleanup.setState(DATA_RESET);
}
