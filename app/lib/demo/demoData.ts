import { CLEANUP_RULES, findRule } from '../rules';
import type {
  AiCandidate,
  AiTreeChildren,
  AiVerdict,
  CleanResult,
  CleanedItemResult,
  CleanupItem,
  DriveInfo,
  HistoryEntry,
  ScanReport,
} from '../types';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const DAY = 86_400_000;

const DEMO_SIZES: Record<string, { bytes: number; files: number }> = {
  'user-temp': { bytes: 1.82 * GB, files: 1842 },
  'windows-temp': { bytes: 560 * MB, files: 412 },
  'chrome-cache': { bytes: 2.31 * GB, files: 9120 },
  'edge-cache': { bytes: 1.45 * GB, files: 6021 },
  'firefox-cache': { bytes: 320 * MB, files: 2180 },
  'inet-cache': { bytes: 486 * MB, files: 3982 },
  'directx-cache': { bytes: 210 * MB, files: 44 },
  'nvidia-cache': { bytes: 740 * MB, files: 128 },
  'crash-dumps': { bytes: 1.12 * GB, files: 6 },
  'wer-user': { bytes: 180 * MB, files: 904 },
  'delivery-optimization': { bytes: 1.36 * GB, files: 320 },
  prefetch: { bytes: 38 * MB, files: 126 },
  'thumbnail-cache': { bytes: 86 * MB, files: 4 },
  'vscode-cache': { bytes: 620 * MB, files: 4201 },
  'windows-update-cache': { bytes: 3.64 * GB, files: 92 },
  minidump: { bytes: 420 * MB, files: 3 },
  'recycle-bin': { bytes: 2.8 * GB, files: 248 },
  'npm-cache': { bytes: 1.25 * GB, files: 8420 },
  'pnpm-store': { bytes: 2.03 * GB, files: 12831 },
  'pip-cache': { bytes: 540 * MB, files: 3104 },
  'yarn-cache': { bytes: 290 * MB, files: 1840 },
  'windows-old': { bytes: 8.6 * GB, files: 34820 },
  'hibernation-file': { bytes: 6.38 * GB, files: 1 },
  'winsxs-components': { bytes: 0, files: 0 },
  'system-restore': { bytes: 0, files: 0 },
};

const DEMO_PATHS: Record<string, string> = {
  'user-temp': 'C:\\Users\\Demo\\AppData\\Local\\Temp',
  'windows-temp': 'C:\\Windows\\Temp',
  'chrome-cache': 'C:\\Users\\Demo\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache',
  'edge-cache': 'C:\\Users\\Demo\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default\\Cache',
  'firefox-cache': 'C:\\Users\\Demo\\AppData\\Local\\Mozilla\\Firefox\\Profiles\\Default\\cache2',
  'inet-cache': 'C:\\Users\\Demo\\AppData\\Local\\Microsoft\\Windows\\INetCache',
  'directx-cache': 'C:\\Users\\Demo\\AppData\\Local\\D3DSCache',
  'nvidia-cache': 'C:\\Users\\Demo\\AppData\\Local\\NVIDIA\\DXCache',
  'crash-dumps': 'C:\\Users\\Demo\\AppData\\Local\\CrashDumps',
  'wer-user': 'C:\\Users\\Demo\\AppData\\Local\\Microsoft\\Windows\\WER\\ReportArchive',
  'delivery-optimization':
    'C:\\Windows\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache',
  prefetch: 'C:\\Windows\\Prefetch',
  'thumbnail-cache': 'C:\\Users\\Demo\\AppData\\Local\\Microsoft\\Windows\\Explorer\\thumbcache_Default.db',
  'vscode-cache': 'C:\\Users\\Demo\\AppData\\Roaming\\Code\\Cache',
  'windows-update-cache': 'C:\\Windows\\SoftwareDistribution\\Download',
  minidump: 'C:\\Windows\\Minidump',
  'recycle-bin': 'C:\\$Recycle.Bin',
  'npm-cache': 'C:\\Users\\Demo\\AppData\\Local\\npm-cache',
  'pnpm-store': 'C:\\Users\\Demo\\AppData\\Local\\pnpm\\store',
  'pip-cache': 'C:\\Users\\Demo\\AppData\\Local\\pip\\Cache',
  'yarn-cache': 'C:\\Users\\Demo\\AppData\\Local\\Yarn\\Cache',
  'windows-old': 'C:\\Windows.old',
  'hibernation-file': 'C:\\hiberfil.sys',
};

export const DEMO_DRIVE: DriveInfo = {
  drive: 'C:',
  totalBytes: 476.94 * GB,
  freeBytes: 42.81 * GB,
  usedBytes: 434.13 * GB,
  usedPercent: 91,
  isAdmin: false,
};

export const DEMO_APP_INFO = {
  name: 'C: 删删乐',
  version: '0.14.2',
  description: 'Windows C 盘分级清理与 LLM 辅助研判工具',
  repository: 'https://github.com/EagleClark/system-drive-cleaner',
  isAdmin: false,
  sessionId: 'demo-session',
};

export const DEMO_MODELS = [
  'deepseek-chat',
  'deepseek-reasoner',
  'qwen2.5:7b',
  'gpt-4o-mini',
];

const INITIAL_CANDIDATES: AiCandidate[] = [
  {
    id: 'demo-cand-1',
    name: 'Windows11_23H2_Chinese_x64.iso',
    path: 'C:\\Users\\Demo\\Downloads\\Windows11_23H2_Chinese_x64.iso',
    kind: 'file',
    source: '光盘/系统映像',
    sizeBytes: 5.24 * GB,
    fileCount: 1,
    modifiedAt: Date.now() - 302 * DAY,
    ageDays: 302,
    extension: 'iso',
  },
  {
    id: 'demo-cand-2',
    name: 'PhotoStudio_2023_Installer.exe',
    path: 'C:\\Users\\Demo\\Downloads\\PhotoStudio_2023_Installer.exe',
    kind: 'file',
    source: '安装包',
    sizeBytes: 1.86 * GB,
    fileCount: 1,
    modifiedAt: Date.now() - 418 * DAY,
    ageDays: 418,
    extension: 'exe',
  },
  {
    id: 'demo-cand-3',
    name: 'discord / Cache',
    path: 'C:\\Users\\Demo\\AppData\\Roaming\\discord\\Cache',
    kind: 'folder',
    source: '疑似应用缓存/日志',
    sizeBytes: 612 * MB,
    fileCount: 7821,
    modifiedAt: Date.now() - 45 * DAY,
    ageDays: 45,
    extension: null,
  },
  {
    id: 'demo-cand-4',
    name: 'project-backup-2024.zip',
    path: 'C:\\Users\\Demo\\Downloads\\project-backup-2024.zip',
    kind: 'file',
    source: '压缩包',
    sizeBytes: 864 * MB,
    fileCount: 1,
    modifiedAt: Date.now() - 286 * DAY,
    ageDays: 286,
    extension: 'zip',
  },
  {
    id: 'demo-cand-5',
    name: 'Slack / Cache',
    path: 'C:\\Users\\Demo\\AppData\\Roaming\\Slack\\Cache',
    kind: 'folder',
    source: '疑似应用缓存/日志',
    sizeBytes: 384 * MB,
    fileCount: 4210,
    modifiedAt: Date.now() - 68 * DAY,
    ageDays: 68,
    extension: null,
  },
  {
    id: 'demo-cand-6',
    name: 'SomeApp / Logs',
    path: 'C:\\Users\\Demo\\AppData\\Local\\SomeApp\\Logs',
    kind: 'folder',
    source: '疑似应用缓存/日志',
    sizeBytes: 96 * MB,
    fileCount: 62,
    modifiedAt: Date.now() - 194 * DAY,
    ageDays: 194,
    extension: null,
  },
  {
    id: 'demo-cand-7',
    name: 'old-driver-package.cab',
    path: 'C:\\Users\\Demo\\Downloads\\old-driver-package.cab',
    kind: 'file',
    source: '更新/驱动包',
    sizeBytes: 218 * MB,
    fileCount: 1,
    modifiedAt: Date.now() - 207 * DAY,
    ageDays: 207,
    extension: 'cab',
  },
  {
    id: 'demo-cand-8',
    name: 'Local / .cache',
    path: 'C:\\Users\\Demo\\AppData\\Local\\.cache',
    kind: 'folder',
    source: '大目录',
    sizeBytes: 2.4 * GB,
    fileCount: 15200,
    modifiedAt: Date.now() - 12 * DAY,
    ageDays: 12,
    extension: null,
  },
  {
    id: 'demo-large-1',
    name: 'build-debug.log',
    path: 'C:\\Users\\Demo\\Documents\\logs\\build-debug.log',
    kind: 'file',
    source: '大文件',
    risk: 'safe',
    sizeBytes: 1.2 * GB,
    fileCount: 1,
    modifiedAt: Date.now() - 21 * DAY,
    ageDays: 21,
    extension: 'log',
  },
  {
    id: 'demo-large-2',
    name: 'holiday-2024.mp4',
    path: 'C:\\Users\\Demo\\Videos\\holiday-2024.mp4',
    kind: 'file',
    source: '大文件',
    risk: 'caution',
    sizeBytes: 3.2 * GB,
    fileCount: 1,
    modifiedAt: Date.now() - 120 * DAY,
    ageDays: 120,
    extension: 'mp4',
  },
];

const DEMO_TREE_CHILDREN: Record<string, AiCandidate[]> = {
  'demo-cand-8': [
    {
      id: 'demo-tree-hf',
      name: 'huggingface',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\huggingface',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 1.25 * GB,
      fileCount: 12840,
      modifiedAt: Date.now() - 42 * DAY,
      ageDays: 42,
      extension: null,
    },
    {
      id: 'demo-tree-pip',
      name: 'pip',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\pip',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 820 * MB,
      fileCount: 5400,
      modifiedAt: Date.now() - 16 * DAY,
      ageDays: 16,
      extension: null,
    },
    {
      id: 'demo-tree-torch',
      name: 'torch',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\torch',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 310 * MB,
      fileCount: 940,
      modifiedAt: Date.now() - 2 * DAY,
      ageDays: 2,
      extension: null,
    },
    {
      id: 'demo-tree-index',
      name: 'index.json',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\index.json',
      kind: 'file',
      source: '目录树',
      sizeBytes: 3 * MB,
      fileCount: 1,
      modifiedAt: Date.now() - DAY,
      ageDays: 1,
      extension: 'json',
    },
    {
      id: 'demo-tree-lock',
      name: 'cache.lock',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\cache.lock',
      kind: 'file',
      source: '目录树',
      sizeBytes: 2 * MB,
      fileCount: 1,
      modifiedAt: Date.now() - 12 * DAY,
      ageDays: 12,
      extension: 'lock',
    },
  ],
  'demo-tree-hf': [
    {
      id: 'demo-tree-hf-datasets',
      name: 'datasets',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\huggingface\\datasets',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 700 * MB,
      fileCount: 6000,
      modifiedAt: Date.now() - 42 * DAY,
      ageDays: 42,
      extension: null,
    },
    {
      id: 'demo-tree-hf-hub',
      name: 'hub',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\huggingface\\hub',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 520 * MB,
      fileCount: 6800,
      modifiedAt: Date.now() - 30 * DAY,
      ageDays: 30,
      extension: null,
    },
    {
      id: 'demo-tree-hf-token',
      name: 'token',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\huggingface\\token',
      kind: 'file',
      source: '目录树',
      sizeBytes: MB,
      fileCount: 1,
      modifiedAt: Date.now() - 90 * DAY,
      ageDays: 90,
      extension: null,
    },
  ],
  'demo-tree-pip': [
    {
      id: 'demo-tree-pip-http',
      name: 'http-v2',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\pip\\http-v2',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 500 * MB,
      fileCount: 3400,
      modifiedAt: Date.now() - 16 * DAY,
      ageDays: 16,
      extension: null,
    },
    {
      id: 'demo-tree-pip-wheels',
      name: 'wheels',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\pip\\wheels',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 300 * MB,
      fileCount: 1900,
      modifiedAt: Date.now() - 20 * DAY,
      ageDays: 20,
      extension: null,
    },
    {
      id: 'demo-tree-pip-selfcheck',
      name: 'selfcheck.json',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\pip\\selfcheck.json',
      kind: 'file',
      source: '目录树',
      sizeBytes: MB,
      fileCount: 1,
      modifiedAt: Date.now() - 16 * DAY,
      ageDays: 16,
      extension: 'json',
    },
  ],
  'demo-tree-torch': [
    {
      id: 'demo-tree-torch-hub',
      name: 'hub',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\torch\\hub',
      kind: 'folder',
      source: '目录树',
      sizeBytes: 250 * MB,
      fileCount: 800,
      modifiedAt: Date.now() - 2 * DAY,
      ageDays: 2,
      extension: null,
    },
    {
      id: 'demo-tree-torch-version',
      name: 'version',
      path: 'C:\\Users\\Demo\\AppData\\Local\\.cache\\torch\\version',
      kind: 'file',
      source: '目录树',
      sizeBytes: MB,
      fileCount: 1,
      modifiedAt: Date.now() - 2 * DAY,
      ageDays: 2,
      extension: null,
    },
  ],
};

const DEMO_VERDICTS: Record<string, Omit<AiVerdict, 'id'>> = {
  'user-temp': {
    verdict: 'delete',
    confidence: 0.87,
    reason: '用户临时文件通常可重新生成，清理后不影响已保存内容。',
    risk: 'low',
  },
  'chrome-cache': {
    verdict: 'delete',
    confidence: 0.91,
    reason: 'Chrome 缓存可重新下载，不会删除书签与浏览历史。',
    risk: 'low',
  },
  'edge-cache': {
    verdict: 'delete',
    confidence: 0.9,
    reason: 'Edge 缓存可重新下载，不会删除收藏夹与历史记录。',
    risk: 'low',
  },
  'directx-cache': {
    verdict: 'delete',
    confidence: 0.86,
    reason: 'DirectX 着色器缓存可重新生成，首次启动游戏会稍慢。',
    risk: 'low',
  },
  'npm-cache': {
    verdict: 'delete',
    confidence: 0.84,
    reason: 'npm 下载缓存可重新获取，不影响已安装的依赖。',
    risk: 'low',
  },
  'windows-update-cache': {
    verdict: 'review',
    confidence: 0.63,
    reason: '更新缓存通常可清理，但可能影响后续更新的下载与安装。',
    risk: 'medium',
  },
  'windows-old': {
    verdict: 'keep',
    confidence: 0.72,
    reason: 'Windows.old 用于回退旧版本，确认不再需要后再通过系统设置清理。',
    risk: 'high',
  },
  'demo-cand-1': {
    verdict: 'delete',
    confidence: 0.78,
    reason: '旧系统安装镜像，若不再重装系统可删除并重新下载。',
    risk: 'medium',
  },
  'demo-cand-2': {
    verdict: 'delete',
    confidence: 0.83,
    reason: '长期未使用的旧版安装包，需要时可重新获取。',
    risk: 'medium',
  },
  'demo-cand-3': {
    verdict: 'delete',
    confidence: 0.87,
    reason: '应用缓存目录，可由 Discord 自动重建，不影响聊天记录。',
    risk: 'low',
  },
  'demo-cand-4': {
    verdict: 'review',
    confidence: 0.56,
    reason: '名称像项目备份，无法确认内容，建议先打开确认。',
    risk: 'high',
  },
  'demo-cand-5': {
    verdict: 'delete',
    confidence: 0.85,
    reason: '应用缓存目录，清理后首次打开会重新下载资源。',
    risk: 'low',
  },
  'demo-cand-6': {
    verdict: 'delete',
    confidence: 0.81,
    reason: '长期未更新的应用日志，诊断价值较低。',
    risk: 'low',
  },
  'demo-cand-7': {
    verdict: 'review',
    confidence: 0.62,
    reason: '驱动包可能用于离线重装，建议确认当前驱动稳定后再删。',
    risk: 'medium',
  },
  'demo-cand-8': {
    verdict: 'review',
    confidence: 0.48,
    reason: '体积较大的应用数据目录，名称不明确，无法确认是否可重建。',
    risk: 'high',
  },
  'demo-tree-hf': {
    verdict: 'delete',
    confidence: 0.86,
    reason: '旧模型缓存目录，未使用时可重新下载。',
    risk: 'medium',
  },
  'demo-tree-hf-datasets': {
    verdict: 'delete',
    confidence: 0.82,
    reason: '长期未更新的数据集缓存，可重新下载。',
    risk: 'medium',
  },
  'demo-tree-hf-hub': {
    verdict: 'review',
    confidence: 0.58,
    reason: '模型权重缓存；如果本地仍有模型依赖，应保留。',
    risk: 'high',
  },
  'demo-tree-hf-token': {
    verdict: 'keep',
    confidence: 0.95,
    reason: '这是登录令牌，不能删除。',
    risk: 'high',
  },
  'demo-tree-pip': {
    verdict: 'review',
    confidence: 0.55,
    reason: 'pip 下载缓存可能被正在安装的环境引用，建议先确认。',
    risk: 'medium',
  },
  'demo-tree-pip-http': {
    verdict: 'delete',
    confidence: 0.8,
    reason: '旧的 HTTP 下载缓存，可重新获取。',
    risk: 'low',
  },
  'demo-tree-pip-wheels': {
    verdict: 'keep',
    confidence: 0.76,
    reason: '本地 wheel 包可能用于离线安装，建议保留。',
    risk: 'high',
  },
  'demo-tree-torch': {
    verdict: 'keep',
    confidence: 0.84,
    reason: 'PyTorch 扩展与版本信息，可能仍被本地环境使用。',
    risk: 'high',
  },
  'demo-tree-torch-hub': {
    verdict: 'keep',
    confidence: 0.78,
    reason: '模型扩展缓存，可能与当前训练环境绑定。',
    risk: 'high',
  },
  'demo-tree-index': {
    verdict: 'review',
    confidence: 0.5,
    reason: '不确定该索引文件的用途，建议先打开所在位置确认。',
    risk: 'medium',
  },
  'demo-tree-lock': {
    verdict: 'review',
    confidence: 0.52,
    reason: '锁文件可能用于缓存并发控制，建议确认后再处理。',
    risk: 'low',
  },
};

interface DemoState {
  cleanedRules: Set<string>;
  removedCandidates: Set<string>;
  history: HistoryEntry[];
}

function initialDemoHistory(): HistoryEntry[] {
  return [
    {
      id: 2,
      timestamp: Date.now() - 2 * DAY,
      source: 'rules',
      mode: 'permanent',
      bytes: 2.36 * GB,
      itemCount: 5,
      failedCount: 0,
      titles: ['用户临时文件', 'Google Chrome 缓存', 'DirectX 着色器缓存', '应用崩溃转储', '缩略图缓存'],
    },
    {
      id: 1,
      timestamp: Date.now() - 9 * DAY,
      source: 'rules',
      mode: 'recycle',
      bytes: 894 * MB,
      itemCount: 2,
      failedCount: 2,
      titles: ['Visual Studio Code 缓存', 'Windows 更新下载缓存'],
    },
  ];
}

const state: DemoState = {
  cleanedRules: new Set(),
  removedCandidates: new Set(),
  history: initialDemoHistory(),
};

export function demoRuleItems(): CleanupItem[] {
  const now = Date.now();

  return CLEANUP_RULES.map((rule) => {
    const size = DEMO_SIZES[rule.id] ?? { bytes: 0, files: 0 };
    const cleaned = state.cleanedRules.has(rule.id);
    const demoPath = DEMO_PATHS[rule.id];
    const hasPath = Boolean(demoPath) && rule.paths.length > 0;
    const exists = hasPath && !cleaned;

    return {
      ruleId: rule.id,
      title: rule.title,
      description: rule.description,
      advice: rule.advice,
      risk: rule.risk,
      requiresAdmin: rule.requiresAdmin,
      cleanable: rule.cleanable,
      method: rule.method,
      tags: rule.tags,
      paths: exists ? [demoPath] : [],
      pathCount: exists ? 1 : 0,
      bytes: exists ? size.bytes : 0,
      fileCount: exists ? size.files : 0,
      exists,
      newestModifiedAt: exists ? now - 31 * DAY : 0,
    };
  });
}

export function demoScanReport(): ScanReport {
  const items = demoRuleItems();
  const largeFiles = demoCandidates().filter(
    (candidate) => candidate.source === '大文件',
  );
  return {
    items,
    largeFiles,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    totalFiles: items.reduce((sum, item) => sum + item.fileCount, 0),
    scannedAt: Date.now(),
    isAdmin: DEMO_DRIVE.isAdmin,
    warnings: ['浏览器演示模式：以下内容为示例数据，不会读取或修改本机文件。'],
  };
}

export function demoCandidates(): AiCandidate[] {
  return INITIAL_CANDIDATES.filter((candidate) => !state.removedCandidates.has(candidate.id));
}

function demoTreeCandidates(): AiCandidate[] {
  return Object.values(DEMO_TREE_CHILDREN)
    .flat()
    .filter((candidate) => !state.removedCandidates.has(candidate.id));
}

function demoAllCandidates(): AiCandidate[] {
  return [
    ...demoCandidates(),
    ...demoTreeCandidates(),
    ...demoRuleTreeCandidates(),
  ];
}

export function demoTreeChildren(parentId: string): AiTreeChildren {
  if (state.removedCandidates.has(parentId)) {
    return { items: [], truncated: false };
  }

  return {
    items: (DEMO_TREE_CHILDREN[parentId] ?? []).filter(
      (candidate) => !state.removedCandidates.has(candidate.id),
    ),
    truncated: false,
  };
}

function demoRuleTreeChildrenFor(ruleId: string): AiCandidate[] {
  const item = demoRuleItems().find((entry) => entry.ruleId === ruleId);
  if (!item) {
    return [];
  }

  return item.paths.map((path, index) => {
    const name = path.split('\\').filter(Boolean).pop() ?? path;
    const kind = ruleId === 'thumbnail-cache' ? 'file' : 'folder';
    const extension =
      kind === 'file' && name.includes('.') ? name.split('.').pop() ?? null : null;
    return {
      id: `demo-rule-${ruleId}-${index}`,
      name,
      path,
      kind,
      source: '清理规则',
      sizeBytes: Math.max(0, Math.round(item.bytes / item.paths.length)),
      fileCount: Math.max(0, Math.round(item.fileCount / item.paths.length)),
      modifiedAt: item.newestModifiedAt,
      ageDays: 31,
      extension,
    };
  });
}

export function demoRuleTreeChildren(ruleId: string): AiTreeChildren {
  return {
    items: demoRuleTreeChildrenFor(ruleId).filter(
      (candidate) => !state.removedCandidates.has(candidate.id),
    ),
    truncated: false,
  };
}

function demoRuleTreeCandidates(): AiCandidate[] {
  return CLEANUP_RULES.flatMap((rule) => demoRuleTreeChildrenFor(rule.id));
}

export function demoVerdictsForAny(ids: string[]): AiVerdict[] {
  return ids.map((id) => {
    const verdict = DEMO_VERDICTS[id] ?? {
      verdict: 'review' as const,
      confidence: 0.5,
      reason: '演示模式没有对应结果，请在实际桌面端配置模型后重试。',
      risk: 'medium' as const,
    };
    return { id, ...verdict };
  });
}

export function demoVerdicts(candidateIds: string[]): AiVerdict[] {
  const candidates = demoAllCandidates();
  return demoVerdictsForAny(
    candidateIds.filter((id) => candidates.some((candidate) => candidate.id === id)),
  );
}

function appendDemoHistory(
  source: HistoryEntry['source'],
  result: Omit<CleanResult, 'historyId'>,
): number {
  const now = Date.now();
  const modes = Array.from(new Set(result.items.map((item) => item.mode)));
  const mode = modes.length === 1 ? modes[0] : 'mixed';

  state.history.unshift({
    id: now,
    timestamp: now,
    source,
    mode,
    bytes: result.bytes,
    itemCount: result.items.length,
    failedCount: result.failedCount,
    titles: result.items.map((item) => item.title),
  });
  state.history = state.history.slice(0, 100);
  return now;
}

function cleanDemoRulesResult(
  ruleIds: string[],
  permanent: boolean,
): Omit<CleanResult, 'historyId'> {
  const items: CleanedItemResult[] = [];

  for (const id of ruleIds) {
    const rule = findRule(id);
    const current = demoRuleItems().find((item) => item.ruleId === id);

    if (!rule || !current || !rule.cleanable || !current.exists) {
      continue;
    }

    state.cleanedRules.add(id);
    items.push({
      id,
      title: rule.title,
      bytes: current.bytes,
      fileCount: current.fileCount,
      failedCount: 0,
      mode: rule.method === 'recycle_bin' ? 'empty_recycle_bin' : permanent ? 'permanent' : 'recycle',
      remaining: false,
    });
  }

  return {
    bytes: items.reduce((sum, item) => sum + item.bytes, 0),
    fileCount: items.reduce((sum, item) => sum + item.fileCount, 0),
    failedCount: 0,
    messages: items.length === 0 ? ['当前没有可清理的项目。'] : [],
    items,
  };
}

export function demoCleanRules(ruleIds: string[], permanent: boolean): CleanResult {
  const result = cleanDemoRulesResult(ruleIds, permanent);
  return { ...result, historyId: appendDemoHistory('rules', result) };
}

function cleanDemoCandidatesResult(
  candidateIds: string[],
  permanent: boolean,
): Omit<CleanResult, 'historyId'> {
  const candidates = demoAllCandidates();
  const items: CleanedItemResult[] = [];

  for (const candidate of candidates) {
    if (!candidateIds.includes(candidate.id)) {
      continue;
    }

    if (candidate.id === 'demo-cand-4') {
      items.push({
        id: candidate.id,
        title: candidate.name,
        bytes: 0,
        fileCount: 0,
        failedCount: 1,
        mode: permanent ? 'permanent' : 'recycle',
        remaining: true,
      });
      continue;
    }

    state.removedCandidates.add(candidate.id);
    items.push({
      id: candidate.id,
      title: candidate.name,
      bytes: candidate.sizeBytes,
      fileCount: candidate.fileCount,
      failedCount: 0,
      mode: permanent ? 'permanent' : 'recycle',
      remaining: false,
    });
  }

  return {
    bytes: items.reduce((sum, item) => sum + item.bytes, 0),
    fileCount: items.reduce((sum, item) => sum + item.fileCount, 0),
    failedCount: items.reduce((sum, item) => sum + item.failedCount, 0),
    messages:
      items.length === 0
        ? ['当前没有可清理的项目。']
        : items
            .filter((item) => item.failedCount > 0)
            .map(
              (item) =>
                `无法删除 ${item.title}（可能被其他程序占用），已跳过。`,
            ),
    items,
  };
}

export function demoCleanCandidates(
  candidateIds: string[],
  permanent: boolean,
): CleanResult {
  const result = cleanDemoCandidatesResult(candidateIds, permanent);
  return { ...result, historyId: appendDemoHistory('ai', result) };
}

export function demoCleanRuleTreeCandidates(
  candidateIds: string[],
  permanent: boolean,
): CleanResult {
  const result = cleanDemoCandidatesResult(candidateIds, permanent);
  return { ...result, historyId: appendDemoHistory('rules', result) };
}

export function demoCleanItems(
  ruleIds: string[],
  candidateIds: string[],
  permanent: boolean,
): CleanResult {
  const ruleResult = ruleIds.length
    ? cleanDemoRulesResult(ruleIds, permanent)
    : null;
  const candidateResult = candidateIds.length
    ? cleanDemoCandidatesResult(candidateIds, permanent)
    : null;
  const results = [ruleResult, candidateResult].filter(
    (result): result is Omit<CleanResult, 'historyId'> => Boolean(result),
  );
  const items = results.flatMap((result) => result.items);
  const result = {
    bytes: results.reduce((sum, item) => sum + item.bytes, 0),
    fileCount: results.reduce((sum, item) => sum + item.fileCount, 0),
    failedCount: results.reduce((sum, item) => sum + item.failedCount, 0),
    messages:
      items.length === 0
        ? ['当前没有可清理的项目。']
        : results.flatMap((item) => item.messages),
    items,
  };
  const source =
    ruleResult && candidateResult
      ? 'mixed'
      : ruleResult
        ? 'rules'
        : 'ai';

  return { ...result, historyId: appendDemoHistory(source, result) };
}

export function demoHistory(): HistoryEntry[] {
  return [...state.history];
}

export function demoClearHistory() {
  state.history = [];
}

export function resetDemoState() {
  state.cleanedRules.clear();
  state.removedCandidates.clear();
  state.history = initialDemoHistory();
}
