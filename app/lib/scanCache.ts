import type { AiCandidate, AiVerdict, ScanReport } from './types';

const SCAN_CACHE_KEY = 'drivetidy-scan-cache-v1';
const CANDIDATE_CACHE_KEY = 'drivetidy-candidate-cache-v1';
const RULE_VERDICTS_KEY = 'drivetidy-rule-verdicts-v1';
const AUTO_SCAN_KEY = 'drivetidy-auto-scan-attempt-v1';
const CACHE_VERSION = 1;

interface CachedScanPayload {
  version: number;
  appVersion: string;
  savedAt: number;
  report: ScanReport;
}

interface CachedCandidatePayload {
  version: number;
  appVersion: string;
  sessionId: string;
  savedAt: number;
  candidates: AiCandidate[];
  verdicts: Record<string, AiVerdict>;
}

interface CachedRuleVerdictsPayload {
  version: number;
  appVersion: string;
  sessionId: string;
  savedAt: number;
  verdicts: Record<string, AiVerdict>;
}

export interface CachedScan {
  savedAt: number;
  report: ScanReport;
}

export interface CachedCandidates {
  candidates: AiCandidate[];
  verdicts: Record<string, AiVerdict>;
}

function isValidReport(value: unknown): value is ScanReport {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const report = value as Partial<ScanReport>;
  return (
    Array.isArray(report.items) &&
    typeof report.scannedAt === 'number' &&
    (report.largeFiles === undefined || Array.isArray(report.largeFiles))
  );
}

function isValidCandidateList(value: unknown): value is AiCandidate[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        typeof (entry as Partial<AiCandidate>).id === 'string' &&
        typeof (entry as Partial<AiCandidate>).name === 'string' &&
        typeof (entry as Partial<AiCandidate>).path === 'string',
    )
  );
}

export function readScanCache(appVersion: string): CachedScan | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(SCAN_CACHE_KEY);
    if (!raw) {
      return null;
    }

    const payload = JSON.parse(raw) as Partial<CachedScanPayload>;
    if (
      payload.version !== CACHE_VERSION ||
      payload.appVersion !== appVersion ||
      typeof payload.savedAt !== 'number' ||
      !isValidReport(payload.report)
    ) {
      return null;
    }

    return {
      savedAt: payload.savedAt,
      report: {
        ...payload.report,
        largeFiles: Array.isArray(payload.report.largeFiles)
          ? payload.report.largeFiles
          : [],
      },
    };
  } catch {
    return null;
  }
}

export function writeScanCache(report: ScanReport, appVersion: string) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const payload: CachedScanPayload = {
      version: CACHE_VERSION,
      appVersion,
      savedAt: Date.now(),
      report,
    };
    window.localStorage.setItem(SCAN_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // 本地存储不可用时仍展示当前会话结果，下次打开会重新扫描。
  }
}

export function readCandidateCache(
  appVersion: string,
  sessionId: string,
): CachedCandidates | null {
  if (typeof window === 'undefined' || !sessionId) {
    return null;
  }

  try {
    const raw = window.sessionStorage.getItem(CANDIDATE_CACHE_KEY);
    if (!raw) {
      return null;
    }

    const payload = JSON.parse(raw) as Partial<CachedCandidatePayload>;
    if (
      payload.version !== CACHE_VERSION ||
      payload.sessionId !== sessionId ||
      payload.appVersion !== appVersion ||
      !isValidCandidateList(payload.candidates)
    ) {
      return null;
    }

    return {
      candidates: payload.candidates,
      verdicts: payload.verdicts ?? {},
    };
  } catch {
    return null;
  }
}

export function writeCandidateCache(
  candidates: AiCandidate[],
  verdicts: Record<string, AiVerdict>,
  appVersion: string,
  sessionId: string,
) {
  if (typeof window === 'undefined' || !sessionId) {
    return;
  }

  try {
    const payload: CachedCandidatePayload = {
      version: CACHE_VERSION,
      appVersion,
      sessionId,
      savedAt: Date.now(),
      candidates,
      verdicts,
    };
    window.sessionStorage.setItem(CANDIDATE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // 候选列表缓存失败只影响页面重载后的恢复，不影响当前操作。
  }
}

export function readRuleVerdicts(
  appVersion: string,
  sessionId: string,
): Record<string, AiVerdict> {
  if (typeof window === 'undefined' || !sessionId) {
    return {};
  }

  try {
    const raw = window.sessionStorage.getItem(RULE_VERDICTS_KEY);
    if (!raw) {
      return {};
    }
    const payload = JSON.parse(raw) as Partial<CachedRuleVerdictsPayload>;
    if (
      payload.version !== CACHE_VERSION ||
      payload.sessionId !== sessionId ||
      payload.appVersion !== appVersion ||
      !payload.verdicts ||
      typeof payload.verdicts !== 'object'
    ) {
      return {};
    }
    return payload.verdicts;
  } catch {
    return {};
  }
}

export function writeRuleVerdicts(
  verdicts: Record<string, AiVerdict>,
  appVersion: string,
  sessionId: string,
) {
  if (typeof window === 'undefined' || !sessionId) {
    return;
  }

  try {
    const payload: CachedRuleVerdictsPayload = {
      version: CACHE_VERSION,
      appVersion,
      sessionId,
      savedAt: Date.now(),
      verdicts,
    };
    window.sessionStorage.setItem(RULE_VERDICTS_KEY, JSON.stringify(payload));
  } catch {
    // 规则 AI 研判结果缓存失败不影响当前页面。
  }
}

export function clearScanCaches() {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.removeItem(SCAN_CACHE_KEY);
    window.sessionStorage.removeItem(CANDIDATE_CACHE_KEY);
    window.sessionStorage.removeItem(RULE_VERDICTS_KEY);
    window.sessionStorage.removeItem(AUTO_SCAN_KEY);
  } catch {
    // 忽略本地存储不可用的情况。
  }
}

export function hasAttemptedAutoScan(appVersion: string, sessionId: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  try {
    return (
      window.sessionStorage.getItem(AUTO_SCAN_KEY) ===
      `${appVersion}:${sessionId}`
    );
  } catch {
    return false;
  }
}

export function markAutoScanAttempted(appVersion: string, sessionId: string) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.sessionStorage.setItem(
      AUTO_SCAN_KEY,
      `${appVersion}:${sessionId}`,
    );
  } catch {
    // 忽略本地存储不可用的情况。
  }
}
