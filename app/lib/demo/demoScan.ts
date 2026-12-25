import { CLEANUP_RULES } from '../rules';
import type {
  AiCandidate,
  ScanChecklistItem,
  ScanJobMode,
  ScanStateSnapshot,
} from '../types';
import { demoCandidates, demoScanReport } from './demoData';

const STEP_MS = 80;

let state = idleScanState();
let timer: ReturnType<typeof setTimeout> | null = null;
let pendingReport: ReturnType<typeof demoScanReport> | null = null;
let pendingCandidates: AiCandidate[] = [];
let nextItem = 0;
let currentItem = -1;
let activeMode: ScanJobMode = 'full';

function idleScanState(): ScanStateSnapshot {
  return {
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
}

function cloneState(): ScanStateSnapshot {
  return JSON.parse(JSON.stringify(state)) as ScanStateSnapshot;
}

function stopTimer() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function initialItems(mode: ScanJobMode): ScanChecklistItem[] {
  const items: ScanChecklistItem[] = [];

  if (mode !== 'candidates') {
    for (const rule of CLEANUP_RULES) {
      items.push({
        key: rule.id,
        title: rule.title,
        group: 'rules',
        risk: rule.risk,
        status: 'pending',
        bytes: 0,
        fileCount: 0,
        durationMs: 0,
      });
    }
  }

  if (mode !== 'candidates') {
    items.push({
      key: 'large-files',
      title: '扫描大文件',
      group: 'large-files',
      risk: null,
      status: 'pending',
      bytes: 0,
      fileCount: 0,
      durationMs: 0,
    });
  }

  if (mode !== 'rules') {
    items.push({
      key: 'ai-candidates',
      title: '查找 AI 候选项目',
      group: 'candidates',
      risk: null,
      status: 'pending',
      bytes: 0,
      fileCount: 0,
      durationMs: 0,
    });
  }

  return items;
}

function completeItem(item: ScanChecklistItem) {
  if (item.group === 'candidates') {
    item.bytes = pendingCandidates.reduce(
      (sum, candidate) => sum + candidate.sizeBytes,
      0,
    );
    item.fileCount = pendingCandidates.reduce(
      (sum, candidate) => sum + candidate.fileCount,
      0,
    );
  } else if (item.group === 'large-files') {
    const files = pendingReport?.largeFiles ?? [];
    item.bytes = files.reduce((sum, candidate) => sum + candidate.sizeBytes, 0);
    item.fileCount = files.length;
  } else {
    const reportItem = pendingReport?.items.find(
      (candidate) => candidate.ruleId === item.key,
    );
    item.bytes = reportItem?.bytes ?? 0;
    item.fileCount = reportItem?.fileCount ?? 0;
  }

  item.status = 'done';
  item.durationMs = STEP_MS;
  state.completedCount += 1;
}

function finishScan() {
  stopTimer();
  state.status = 'completed';
  state.finishedAt = Date.now();

  if (activeMode !== 'candidates' && pendingReport) {
    pendingReport.scannedAt = Date.now();
    state.report = pendingReport;
  }

  const previousCandidates = state.candidates ?? [];
  const previousLargeFiles = state.report?.largeFiles ?? [];
  const nextLargeFiles =
    activeMode !== 'candidates'
      ? (pendingReport?.largeFiles ?? [])
      : previousLargeFiles;
  const nextAiCandidates =
    activeMode !== 'rules'
      ? pendingCandidates.filter((candidate) => candidate.source !== '大文件')
      : previousCandidates.filter((candidate) => candidate.source !== '大文件');
  state.candidates = [...nextLargeFiles, ...nextAiCandidates];
  state.completedCount = state.totalCount;
}

function step() {
  if (state.status !== 'running') {
    return;
  }

  if (currentItem >= 0) {
    completeItem(state.items[currentItem]);
    currentItem = -1;
  }

  if (nextItem < state.items.length) {
    currentItem = nextItem;
    nextItem += 1;
    state.items[currentItem].status = 'running';
    timer = setTimeout(step, STEP_MS);
    return;
  }

  finishScan();
}

export function demoStartScan(mode: ScanJobMode): ScanStateSnapshot {
  if (state.status === 'running') {
    return cloneState();
  }

  stopTimer();
  activeMode = mode;
  pendingReport = demoScanReport();
  pendingCandidates = demoCandidates();
  nextItem = 0;
  currentItem = -1;

  const items = initialItems(mode);
  state = {
    scanId: state.scanId + 1,
    mode,
    status: 'running',
    startedAt: Date.now(),
    finishedAt: null,
    items,
    completedCount: 0,
    totalCount: items.length,
    error: null,
    report: state.report,
    candidates: state.candidates,
  };
  timer = setTimeout(step, STEP_MS);

  return cloneState();
}

export function demoGetScanState(): ScanStateSnapshot {
  return cloneState();
}

export function demoCancelScan() {
  if (state.status !== 'running') {
    return;
  }

  stopTimer();
  state.status = 'cancelled';
  state.finishedAt = Date.now();
  for (const item of state.items) {
    if (item.status === 'running') {
      item.status = 'cancelled';
    }
  }
}

export function resetDemoScanState() {
  stopTimer();
  state = idleScanState();
  pendingReport = null;
  pendingCandidates = [];
  nextItem = 0;
  currentItem = -1;
}
