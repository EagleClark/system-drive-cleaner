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
  demoVerdictsForAny,
} from '../demo/demoData';
import {
  demoCancelScan,
  demoGetScanState,
  demoStartScan,
} from '../demo/demoScan';
import type {
  AiCandidate,
  AiTreeChildren,
  AiVerdict,
  AppInfo,
  CleanResult,
  DriveInfo,
  HistoryEntry,
  LlmConfig,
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

export async function apiStartScan(mode: ScanJobMode): Promise<ScanStateSnapshot> {
  if (isTauriRuntime()) {
    return invokeDesktop<ScanStateSnapshot>('start_scan', { mode });
  }
  return demoStartScan(mode);
}

export async function apiGetScanState(): Promise<ScanStateSnapshot> {
  if (isTauriRuntime()) {
    return invokeDesktop<ScanStateSnapshot>('get_scan_state');
  }
  return demoGetScanState();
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
): Promise<AiVerdict[]> {
  if (isTauriRuntime()) {
    return invokeDesktop<AiVerdict[]>('llm_analyze', {
      config,
      candidateIds,
    });
  }
  return demoVerdicts(candidateIds);
}

export async function apiLlmAnalyzeItems(
  config: LlmConfig,
  candidates: AiCandidate[],
): Promise<AiVerdict[]> {
  if (isTauriRuntime()) {
    return invokeDesktop<AiVerdict[]>('llm_analyze_items', {
      config,
      candidates,
    });
  }
  return demoVerdictsForAny(candidates.map((candidate) => candidate.id));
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
