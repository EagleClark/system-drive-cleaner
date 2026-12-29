import { isTauriRuntime } from '../desktop';
import {
  DEMO_APP_INFO,
  DEMO_DRIVE,
  DEMO_MODELS,
  demoCleanCandidates,
  demoCleanItems,
  demoCleanRuleTreeCandidates,
  demoCleanRules,
  demoClearHistory,
  demoHistory,
  demoRuleTreeChildren,
  demoTreeChildren,
  demoVerdicts,
} from '../demo/demoData';
import {
  demoCancelScan,
  demoGetScanState,
  demoStartScan,
} from '../demo/demoScan';
import type {
  AiTreeChildren,
  AppInfo,
  CleanResult,
  DriveInfo,
  HistoryEntry,
  LlmConfig,
  LlmAnalyzeResult,
  ScanJobMode,
  ScanStateSnapshot,
} from '../types';

async function invokeDesktop<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

export async function apiGetAppInfo(): Promise<AppInfo> {
  if (isTauriRuntime()) {
    return invokeDesktop<AppInfo>('get_app_info');
  }
  return DEMO_APP_INFO;
}

export async function apiGetDriveInfo(): Promise<DriveInfo> {
  if (isTauriRuntime()) {
    return invokeDesktop<DriveInfo>('get_drive_info');
  }
  return { ...DEMO_DRIVE };
}

export async function apiStartScan(
  mode: ScanJobMode,
  largeFileMinBytes?: number,
): Promise<ScanStateSnapshot> {
  if (isTauriRuntime()) {
    return invokeDesktop<ScanStateSnapshot>('start_scan', {
      mode,
      largeFileMinBytes: largeFileMinBytes ?? null,
    });
  }
  return demoStartScan(mode, largeFileMinBytes);
}

export async function apiGetScanState(): Promise<ScanStateSnapshot> {
  if (isTauriRuntime()) {
    return invokeDesktop<ScanStateSnapshot>('get_scan_state');
  }
  return demoGetScanState();
}

/**
 * 轻量进度快照：不含 report 与 candidates，轮询扫描进度时使用。
 */
export async function apiGetScanProgress(): Promise<ScanStateSnapshot> {
  if (isTauriRuntime()) {
    return invokeDesktop<ScanStateSnapshot>('get_scan_progress');
  }
  const snapshot = demoGetScanState();
  return { ...snapshot, report: null, candidates: null };
}

export async function apiCancelScan(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeDesktop<void>('cancel_scan');
    return;
  }
  demoCancelScan();
}

export async function apiCleanRules(
  ruleIds: string[],
  permanent: boolean,
): Promise<CleanResult> {
  if (isTauriRuntime()) {
    return invokeDesktop<CleanResult>('clean_rules', { ruleIds, permanent });
  }
  return demoCleanRules(ruleIds, permanent);
}

export async function apiCleanCandidates(
  candidateIds: string[],
  permanent: boolean,
): Promise<CleanResult> {
  if (isTauriRuntime()) {
    return invokeDesktop<CleanResult>('clean_candidates', {
      candidateIds,
      permanent,
    });
  }
  return demoCleanCandidates(candidateIds, permanent);
}

export async function apiCleanRuleTreeCandidates(
  candidateIds: string[],
  permanent: boolean,
): Promise<CleanResult> {
  if (isTauriRuntime()) {
    return invokeDesktop<CleanResult>('clean_rule_tree_candidates', {
      candidateIds,
      permanent,
    });
  }
  return demoCleanRuleTreeCandidates(candidateIds, permanent);
}

export async function apiCleanItems(
  ruleIds: string[],
  candidateIds: string[],
  permanent: boolean,
): Promise<CleanResult> {
  if (isTauriRuntime()) {
    return invokeDesktop<CleanResult>('clean_items', {
      ruleIds,
      candidateIds,
      permanent,
    });
  }
  return demoCleanItems(ruleIds, candidateIds, permanent);
}

export async function apiLlmAnalyze(
  config: LlmConfig,
  candidateIds: string[],
): Promise<LlmAnalyzeResult> {
  if (isTauriRuntime()) {
    const result = await invokeDesktop<LlmAnalyzeResult>('llm_analyze', {
      config,
      candidateIds,
    });
    return {
      verdicts: result?.verdicts ?? [],
      warnings: result?.warnings ?? [],
      skipped: result?.skipped ?? 0,
    };
  }
  return {
    verdicts: demoVerdicts(candidateIds),
    warnings: [],
    skipped: 0,
  };
}

export async function apiCancelLlmAnalyze(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeDesktop<void>('cancel_llm_analyze');
  }
}

export async function apiLlmTest(config: LlmConfig): Promise<string> {
  if (isTauriRuntime()) {
    return invokeDesktop<string>('llm_test', { config });
  }
  return '连接成功：浏览器演示模式，不会实际请求模型。';
}

export async function apiLlmModels(config: LlmConfig): Promise<string[]> {
  if (isTauriRuntime()) {
    return invokeDesktop<string[]>('llm_models', { config });
  }
  return [...DEMO_MODELS];
}

export async function apiTreeChildren(
  parentId: string,
): Promise<AiTreeChildren> {
  if (parentId.startsWith('rule-tree:')) {
    const ruleId = parentId.slice('rule-tree:'.length);
    if (isTauriRuntime()) {
      return invokeDesktop<AiTreeChildren>('ai_rule_tree_children', { ruleId });
    }
    return demoRuleTreeChildren(ruleId);
  }
  if (isTauriRuntime()) {
    return invokeDesktop<AiTreeChildren>('ai_tree_children', { parentId });
  }
  return demoTreeChildren(parentId);
}

export async function apiGetHistory(): Promise<HistoryEntry[]> {
  if (isTauriRuntime()) {
    return invokeDesktop<HistoryEntry[]>('get_history');
  }
  return demoHistory();
}

export async function apiClearHistory(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeDesktop<void>('clear_history');
    return;
  }
  demoClearHistory();
}

export async function apiRelaunchAsAdmin(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('浏览器演示模式无法以管理员身份重新启动。');
  }
  await invokeDesktop<void>('relaunch_as_admin');
}

export async function apiRevealPath(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('浏览器演示模式无法打开本机资源管理器。');
  }
  await invokeDesktop<void>('reveal_path', { path });
}

export async function apiOpenRecycleBin(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('浏览器演示模式无法打开回收站。');
  }
  await invokeDesktop<void>('open_recycle_bin');
}

export async function apiExportTextFile(
  fileName: string,
  content: string,
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('浏览器演示模式无法导出文件。');
  }
  return invokeDesktop<string>('export_text_file', { fileName, content });
}

const DEMO_EXCLUDED_RULES_KEY = 'purgepop-demo-excluded-rules';

function readDemoExcludedRules(): string[] {
  if (typeof window === 'undefined') {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(DEMO_EXCLUDED_RULES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

export async function apiGetExcludedRules(): Promise<string[]> {
  if (isTauriRuntime()) {
    return invokeDesktop<string[]>('get_excluded_rules');
  }
  return readDemoExcludedRules();
}

export async function apiSetExcludedRules(ids: string[]): Promise<string[]> {
  if (isTauriRuntime()) {
    const normalized = await invokeDesktop<string[]>('set_excluded_rules', {
      ruleIds: ids,
    });
    return normalized ?? [];
  }
  const unique = Array.from(new Set(ids)).sort();
  try {
    window.localStorage.setItem(
      DEMO_EXCLUDED_RULES_KEY,
      JSON.stringify(unique),
    );
  } catch {
    // 本地存储不可用时仅保留当前会话的排除项。
  }
  return unique;
}

export async function apiOpenExternal(url: string): Promise<void> {
  if (!url.startsWith('https://')) {
    return;
  }

  if (isTauriRuntime()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return;
  }

  window.open(url, '_blank', 'noopener,noreferrer');
}
