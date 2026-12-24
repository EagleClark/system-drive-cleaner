import { isTauriRuntime } from '../desktop';
import {
  DEMO_APP_INFO,
  DEMO_DRIVE,
  demoCandidates,
  demoCleanCandidates,
  demoCleanRules,
  demoClearHistory,
  demoHistory,
  demoScanReport,
  demoVerdicts,
} from '../demo/demoData';
import type {
  AiCandidate,
  AiVerdict,
  AppInfo,
  CleanResult,
  DriveInfo,
  HistoryEntry,
  LlmConfig,
  ScanProgress,
  ScanReport,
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

export async function apiScanCleanup(): Promise<ScanReport> {
  if (isTauriRuntime()) {
    return invokeDesktop<ScanReport>('scan_cleanup');
  }
  return demoScanReport();
}

export async function apiBeginScan(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeDesktop<void>('begin_scan');
  }
}

export async function apiCancelScan(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeDesktop<void>('cancel_scan');
  }
}

export async function apiScanAiCandidates(): Promise<AiCandidate[]> {
  if (isTauriRuntime()) {
    return invokeDesktop<AiCandidate[]>('scan_ai_candidates');
  }
  return demoCandidates();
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

export async function apiLlmTest(config: LlmConfig): Promise<string> {
  if (isTauriRuntime()) {
    return invokeDesktop<string>('llm_test', { config });
  }
  return '连接成功：浏览器演示模式，不会实际请求模型。';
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

export async function subscribeScanProgress(
  handler: (progress: ScanProgress) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }

  const { listen } = await import('@tauri-apps/api/event');
  return listen<ScanProgress>('scan-progress', (event) => {
    handler(event.payload);
  });
}
