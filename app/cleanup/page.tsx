'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DeleteOutlined,
  ExclamationCircleFilled,
  EyeInvisibleOutlined,
  FileSearchOutlined,
  LoadingOutlined,
  LockOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { App, Button, Input, Select } from 'antd';
import { CandidateRow } from '../ai-review/components/CandidateRow';
import { IgnoredCandidatesModal } from '../ai-review/components/IgnoredCandidatesModal';
import { TreeReviewModal } from '../ai-review/components/TreeReviewModal';
import { AppLink } from '../components/AppLink';
import { CleanConfirmModal, type ConfirmCleanItem } from '../components/CleanConfirmModal';
import { CleanResultModal } from '../components/CleanResultModal';
import { EmptyState } from '../components/EmptyState';
import { LoadingPanel } from '../components/LoadingPanel';
import { ModeControl } from '../components/ModeControl';
import { PageIntro } from '../components/PageIntro';
import { RelaunchButton } from '../components/RelaunchButton';
import { CleanupRow } from './components/CleanupRow';
import { ScanProgressPanel } from './components/ScanProgressPanel';
import { formatBytes, formatCount, getErrorMessage } from '../lib/format';
import { isLlmActive, isLlmConfigured, isLlmReady, useLlm } from '../lib/store/llm';
import { useCleanup } from '../lib/store/cleanup';
import { useSettings } from '../lib/store/settings';
import { consumeScanAutostart } from '../lib/scanFlow';
import { RISK_META } from '../lib/rules';
import type {
  AiCandidate,
  CleanResult,
  CleanTransport,
  CleanupItem,
  RiskLevel,
} from '../lib/types';

const PAGE_TITLE = '清理建议';
const GROUP_RISKS: RiskLevel[] = ['safe', 'caution', 'risky'];
type CleanupFilter =
  | 'all'
  | RiskLevel
  | 'large-files'
  | 'ai-candidates'
  | 'rules';

type CleanupSort = 'size' | 'name' | 'newest';

const SORT_OPTIONS: Array<{ value: CleanupSort; label: string }> = [
  { value: 'size', label: '按体积' },
  { value: 'name', label: '按名称' },
  { value: 'newest', label: '按最近修改' },
];

interface CleanupGroup {
  risk: RiskLevel;
  rules: CleanupItem[];
  candidates: AiCandidate[];
  entries: Array<
    | { kind: 'rule'; item: CleanupItem; bytes: number }
    | { kind: 'candidate'; candidate: AiCandidate; bytes: number }
  >;
}

function isSelectable(item: CleanupItem, isAdmin: boolean) {
  return item.cleanable && item.exists && (!item.requiresAdmin || isAdmin);
}

export default function CleanupPage() {
  const { message } = App.useApp();
  const ready = useCleanup((state) => state.ready);
  const report = useCleanup((state) => state.report);
  const scanning = useCleanup((state) => state.scanning);
  const scanStatus = useCleanup((state) => state.scanStatus);
  const selectedRuleIds = useCleanup((state) => state.selectedRuleIds);
  const toggleRule = useCleanup((state) => state.toggleRule);
  const clearRuleSelection = useCleanup((state) => state.clearRuleSelection);
  const setRuleSelection = useCleanup((state) => state.setRuleSelection);
  const cleaning = useCleanup((state) => state.cleaning);
  const isDesktop = useCleanup((state) => state.isDesktop);
  const scanAll = useCleanup((state) => state.scanAll);
  const cleanSelection = useCleanup((state) => state.cleanSelection);
  const candidates = useCleanup((state) => state.candidates);
  const ignoredCandidates = useCleanup((state) => state.ignoredCandidates);
  const verdicts = useCleanup((state) => state.verdicts);
  const selectedCandidateIds = useCleanup((state) => state.selectedCandidateIds);
  const toggleCandidate = useCleanup((state) => state.toggleCandidate);
  const setCandidateSelection = useCleanup((state) => state.setCandidateSelection);
  const clearCandidateSelection = useCleanup((state) => state.clearCandidateSelection);
  const ignoreCandidate = useCleanup((state) => state.ignoreCandidate);
  const unignoreCandidate = useCleanup((state) => state.unignoreCandidate);
  const restoreAllIgnoredCandidates = useCleanup(
    (state) => state.restoreAllIgnoredCandidates,
  );
  const scanOnlyCandidates = useCleanup((state) => state.scanOnlyCandidates);
  const analyzing = useCleanup((state) => state.analyzing);
  const analyzeCandidates = useCleanup((state) => state.analyzeCandidates);
  const analyzeAllUnified = useCleanup((state) => state.analyzeAllUnified);
  const cancelAnalyze = useCleanup((state) => state.cancelAnalyze);
  const lastFailures = useCleanup((state) => state.lastFailures);
  const excludedRuleIds = useCleanup((state) => state.excludedRuleIds);

  const llmConfig = useLlm((state) => state.config);
  const llmEnabled = useLlm((state) => state.enabled);
  const configured = isLlmConfigured(llmConfig);
  const llmReady = isLlmReady(llmConfig);
  const aiActive = isLlmActive(llmConfig, llmEnabled);
  const defaultCleanMode = useSettings((state) => state.cleanMode);

  const [mode, setMode] = useState<CleanTransport>(defaultCleanMode);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [result, setResult] = useState<CleanResult | null>(null);
  const [processing, setProcessing] = useState(false);
  const [ignoredOpen, setIgnoredOpen] = useState(false);
  const [treeRoot, setTreeRoot] = useState<AiCandidate | null>(null);
  const [treeReviewOnly, setTreeReviewOnly] = useState(false);
  const [analyzingTarget, setAnalyzingTarget] = useState<string | null>(null);
  const [filter, setFilter] = useState<CleanupFilter>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<CleanupSort>('size');

  const handleModeChange = (next: CleanTransport) => {
    setMode(next);
    useSettings.getState().setCleanMode(next);
  };

  const autostartHandledRef = useRef(false);
  useEffect(() => {
    if (!ready || autostartHandledRef.current) {
      return;
    }
    autostartHandledRef.current = true;
    if (!consumeScanAutostart()) {
      return;
    }

    const state = useCleanup.getState();
    if (!state.scanning && !state.cleaning) {
      void scanAll();
    }
  }, [ready, scanAll]);

  const mainCandidates = useMemo(
    () =>
      candidates.filter(
        (candidate) =>
          candidate.source !== '目录树' &&
          candidate.source !== '规则树' &&
          candidate.source !== '清理规则',
      ),
    [candidates],
  );

  const ruleItems = useMemo(
    () =>
      report
        ? report.items.filter((item) => item.risk === 'risky' || item.exists)
        : [],
    [report],
  );

  const groups = useMemo<CleanupGroup[]>(() => {
    const candidateRisk = (candidate: AiCandidate): RiskLevel =>
      candidate.source === '大文件'
        ? candidate.risk ?? 'caution'
        : 'caution';
    const keyword = query.trim().toLowerCase();
    const matchesRule = (item: CleanupItem) =>
      keyword.length === 0 ||
      [item.title, item.description, item.advice, ...item.tags, ...item.paths]
        .join('\n')
        .toLowerCase()
        .includes(keyword);
    const matchesCandidate = (candidate: AiCandidate) =>
      keyword.length === 0 ||
      [candidate.name, candidate.path, candidate.source]
        .join('\n')
        .toLowerCase()
        .includes(keyword);

    return GROUP_RISKS.map((risk) => {
      const rules =
        filter === 'all' ||
        filter === 'rules' ||
        filter === risk
          ? ruleItems.filter((item) => item.risk === risk && matchesRule(item))
          : [];
      const groupCandidates =
        filter === 'rules'
          ? []
          : mainCandidates.filter((candidate) => candidateRisk(candidate) === risk);
      const filteredCandidates = groupCandidates.filter((candidate) => {
        if (filter === 'large-files') {
          return candidate.source === '大文件' && matchesCandidate(candidate);
        }
        if (filter === 'ai-candidates') {
          return candidate.source !== '大文件' && matchesCandidate(candidate);
        }
        return matchesCandidate(candidate);
      });
      const visibleRules =
        filter === 'large-files' || filter === 'ai-candidates'
          ? []
          : rules;
      const entries = [
        ...visibleRules.map((item) => ({
          kind: 'rule' as const,
          item,
          bytes: item.bytes,
        })),
        ...filteredCandidates.map((candidate) => ({
          kind: 'candidate' as const,
          candidate,
          bytes: candidate.sizeBytes,
        })),
      ].sort((left, right) => {
        if (sort === 'name') {
          const leftName = left.kind === 'rule' ? left.item.title : left.candidate.name;
          const rightName =
            right.kind === 'rule' ? right.item.title : right.candidate.name;
          return leftName.localeCompare(rightName, 'zh-CN');
        }
        if (sort === 'newest') {
          const leftTime =
            left.kind === 'rule'
              ? left.item.newestModifiedAt
              : left.candidate.modifiedAt;
          const rightTime =
            right.kind === 'rule'
              ? right.item.newestModifiedAt
              : right.candidate.modifiedAt;
          return rightTime - leftTime;
        }
        return right.bytes - left.bytes;
      });
      return {
        risk,
        rules: visibleRules,
        candidates: filteredCandidates,
        entries,
      };
    }).filter((group) => group.entries.length > 0);
  }, [filter, mainCandidates, query, ruleItems, sort]);

  const aiDeleteCandidateIds = useMemo(
    () =>
      mainCandidates
        .filter(
          (candidate) =>
            candidate.kind === 'file' &&
            verdicts[candidate.id]?.verdict === 'delete',
        )
        .map((candidate) => candidate.id),
    [mainCandidates, verdicts],
  );

  if (!ready) {
    return (
      <div className="app-page cleanup-page">
        <PageIntro title={PAGE_TITLE} />
        <LoadingPanel />
      </div>
    );
  }

  const scanInProgress = scanning || scanStatus === 'running';
  const scanIncomplete = scanStatus === 'failed' || scanStatus === 'cancelled';
  const hasContent = Boolean(report) || mainCandidates.length > 0;
  const isAdmin = report?.isAdmin ?? false;
  const busy = scanning || cleaning || processing;
  const aiBusy = busy || analyzing;
  const aiDeleteCount = aiDeleteCandidateIds.length;
  const candidateRisk = (candidate: AiCandidate): RiskLevel =>
    candidate.source === '大文件'
      ? candidate.risk ?? 'caution'
      : 'caution';
  const filterCounts: Record<CleanupFilter, number> = {
    all: ruleItems.length + mainCandidates.length,
    safe:
      ruleItems.filter((item) => item.risk === 'safe').length +
      mainCandidates.filter((candidate) => candidateRisk(candidate) === 'safe')
        .length,
    caution:
      ruleItems.filter((item) => item.risk === 'caution').length +
      mainCandidates.filter((candidate) => candidateRisk(candidate) === 'caution')
        .length,
    risky: ruleItems.filter((item) => item.risk === 'risky').length,
    'large-files': mainCandidates.filter(
      (candidate) => candidate.source === '大文件',
    ).length,
    'ai-candidates': mainCandidates.filter(
      (candidate) => candidate.source !== '大文件',
    ).length,
    rules: ruleItems.length,
  };
  const filterOptions: Array<{ key: CleanupFilter; label: string }> = [
    { key: 'all', label: '全部' },
    { key: 'safe', label: RISK_META.safe.label },
    { key: 'caution', label: RISK_META.caution.label },
    { key: 'risky', label: RISK_META.risky.label },
    { key: 'large-files', label: '大文件' },
    { key: 'ai-candidates', label: 'AI 候选' },
    { key: 'rules', label: '规则项' },
  ];

  const selectedRuleItems =
    report?.items.filter((item) => selectedRuleIds.includes(item.ruleId)) ?? [];
  const selectedCandidates = mainCandidates.filter((candidate) =>
    selectedCandidateIds.includes(candidate.id),
  );
  const selectedBytes =
    selectedRuleItems.reduce((sum, item) => sum + item.bytes, 0) +
    selectedCandidates.reduce((sum, item) => sum + item.sizeBytes, 0);
  const selectedFiles =
    selectedRuleItems.reduce((sum, item) => sum + item.fileCount, 0) +
    selectedCandidates.reduce((sum, item) => sum + item.fileCount, 0);
  const selectedCount = selectedRuleItems.length + selectedCandidates.length;
  const lockedItems = report
    ? report.items.filter(
        (item) =>
          item.cleanable &&
          item.exists &&
          item.requiresAdmin &&
          !isAdmin &&
          item.bytes > 0,
      )
    : [];
  const confirmItems: ConfirmCleanItem[] = [
    ...selectedRuleItems.map((item) => ({
      id: item.ruleId,
      title: item.title,
      bytes: item.bytes,
      fileCount: item.fileCount,
      risk: item.risk,
    })),
    ...selectedCandidates.map((candidate) => ({
      id: candidate.id,
      title: candidate.name,
      bytes: candidate.sizeBytes,
      fileCount: candidate.fileCount,
      risk: candidate.source === '大文件' ? (candidate.risk ?? 'caution') : 'caution',
    })),
  ];
  // 永久删除不可恢复，始终要求勾选确认；移入回收站时仅非安全项需要确认。
  const requireAck =
    mode === 'permanent' ||
    selectedRuleItems.some(
      (item) => item.risk !== 'safe' || item.method === 'recycle_bin',
    ) ||
    selectedCandidates.some(
      (candidate) =>
        candidate.source !== '大文件' || (candidate.risk ?? 'caution') !== 'safe',
    );

  const handleConfirm = async () => {
    setProcessing(true);
    setConfirmError(null);
    try {
      const cleaned = await cleanSelection(mode);
      setConfirmOpen(false);
      setResult(cleaned);
      setResultOpen(true);
    } catch (error) {
      // 弹窗遮罩会挡住页面顶部的全局错误条，因此在弹窗内直接显示原因。
      setConfirmError(getErrorMessage(error));
    } finally {
      setProcessing(false);
    }
  };

  const handleClearSelection = () => {
    clearRuleSelection();
    clearCandidateSelection();
  };

  const handleSelectGroup = (group: CleanupGroup) => {
    const groupRuleIds = group.rules
      .filter((item) => isSelectable(item, isAdmin))
      .map((item) => item.ruleId);
    if (groupRuleIds.length > 0) {
      setRuleSelection(Array.from(new Set([...selectedRuleIds, ...groupRuleIds])));
    }
    if (group.candidates.length > 0) {
      setCandidateSelection(
        Array.from(
          new Set([
            ...selectedCandidateIds,
            ...group.candidates.map((candidate) => candidate.id),
          ]),
        ),
      );
    }
  };

  const handleClearGroup = (group: CleanupGroup) => {
    const groupRuleIds = new Set(group.rules.map((item) => item.ruleId));
    if (groupRuleIds.size > 0) {
      setRuleSelection(
        selectedRuleIds.filter((ruleId) => !groupRuleIds.has(ruleId)),
      );
    }
    if (group.candidates.length > 0) {
      const groupIds = new Set(group.candidates.map((candidate) => candidate.id));
      setCandidateSelection(
        selectedCandidateIds.filter((id) => !groupIds.has(id)),
      );
    }
  };

  const handleSelectAiRecommendations = () => {
    setCandidateSelection(
      Array.from(new Set([...selectedCandidateIds, ...aiDeleteCandidateIds])),
    );
  };

  const showAnalyzeError = () => {
    const error = useCleanup.getState().error;
    if (error) {
      message.error(error);
    }
  };

  const openCandidateTree = (candidateId: string) => {
    const root = mainCandidates.find((candidate) => candidate.id === candidateId);
    if (root) {
      setTreeReviewOnly(false);
      setTreeRoot(root);
    }
  };

  const openRuleTree = (item: CleanupItem) => {
    const path =
      item.paths.length === 1
        ? item.paths[0]
        : `规则类别 · ${item.paths.length} 个实际路径`;
    setTreeReviewOnly(item.method === 'recycle_bin');
    setTreeRoot({
      id: `rule-tree:${item.ruleId}`,
      name: item.title,
      path,
      kind: 'folder',
      source: '清理规则',
      sizeBytes: item.bytes,
      fileCount: item.fileCount,
      modifiedAt: item.newestModifiedAt,
      ageDays:
        item.newestModifiedAt > 0
          ? Math.max(
              0,
              Math.floor(
                (Date.now() - item.newestModifiedAt) / 86_400_000,
              ),
            )
          : 0,
      extension: null,
    });
  };

  const handleAnalyzeCandidate = async (candidateId: string) => {
    const candidate = mainCandidates.find((item) => item.id === candidateId);
    if (candidate?.kind === 'folder') {
      setTreeReviewOnly(false);
      setTreeRoot(candidate);
      return;
    }
    if (!aiActive) {
      message.warning('请先在设置中配置并启用 AI 研判。');
      return;
    }
    setAnalyzingTarget(`candidate:${candidateId}`);
    const analyzed = await analyzeCandidates(llmConfig, [candidateId]);
    setAnalyzingTarget(null);
    if (analyzed) {
      if (analyzed.warnings.length > 0) {
        message.warning(analyzed.warnings.join(' '));
      }
      message.success('模型已完成该项目的研判');
    } else {
      showAnalyzeError();
    }
  };

  const handleAnalyzeAll = async () => {
    if (!aiActive) {
      message.warning('请先在设置中配置并启用 AI 研判。');
      return;
    }
    setAnalyzingTarget('all');
    const analyzed = await analyzeAllUnified(llmConfig);
    setAnalyzingTarget(null);
    if (analyzed) {
      if (analyzed.warnings.length > 0) {
        message.warning(analyzed.warnings.join(' '));
      }
      const folderCount = mainCandidates.filter(
        (candidate) => candidate.kind === 'folder',
      ).length;
      message.success(
        folderCount > 0
          ? `模型已完成 ${analyzed.verdicts.length} 项单文件研判；文件夹请在目录树中逐层研判`
          : `模型已完成 ${analyzed.verdicts.length} 项研判`,
      );
    } else {
      showAnalyzeError();
    }
  };

  const handleCancelAnalyze = () => {
    cancelAnalyze();
    setAnalyzingTarget(null);
    message.info('已停止 AI 研判，已完成的结论会保留。');
  };

  const handleIgnoreCandidate = (candidateId: string) => {
    const candidate = candidates.find((item) => item.id === candidateId);
    ignoreCandidate(candidateId);
    message.info(
      `已把 ${candidate?.name ?? '这个项目'} 加入不处理清单，可在页面右上角管理。`,
    );
  };

  const aiBar = hasContent ? (
    <div className="cleanup-ai-bar">
      <div className="cleanup-ai-status">
        <AppLink
          href="/settings"
          className={`model-chip${aiActive ? ' is-ready' : ''}`}
          data-testid="model-chip"
        >
          <span className="model-chip-dot" />
          <span>
            {!llmReady
              ? configured
                ? '还差 API Key'
                : '尚未配置模型'
              : !llmEnabled
                ? 'AI 研判已关闭'
                : llmConfig.model || '未填写模型'}
          </span>
          <SettingOutlined />
        </AppLink>
        <Button
          className="ai-ignored-trigger"
          icon={<EyeInvisibleOutlined />}
          onClick={() => setIgnoredOpen(true)}
          data-testid="ai-open-ignored"
        >
          不处理清单（{ignoredCandidates.length}）
        </Button>
      </div>
      <div className="cleanup-ai-actions">
        {analyzing ? (
          <span className="cleanup-ai-progress" role="status">
            <LoadingOutlined spin /> AI 正在研判…
          </span>
        ) : null}
        {analyzing ? (
          <Button
            danger
            onClick={handleCancelAnalyze}
            data-testid="cleanup-ai-stop"
          >
            停止研判
          </Button>
        ) : null}
        {aiActive ? (
          <Button
            icon={<ThunderboltOutlined />}
            loading={analyzing}
            disabled={aiBusy}
            onClick={() => {
              void handleAnalyzeAll();
            }}
            title="单文件候选直接研判；规则类别与文件夹请在目录树中逐层研判"
            data-testid="cleanup-ai-analyze-all"
          >
            AI 研判全部
          </Button>
        ) : null}
        {aiActive ? (
          <Button
            icon={<FileSearchOutlined />}
            disabled={busy}
            onClick={() => {
              void scanOnlyCandidates();
            }}
            data-testid="ai-scan-candidates"
          >
            查找 AI 候选
          </Button>
        ) : null}
        {aiDeleteCount > 0 ? (
          <Button
            type="dashed"
            icon={<SafetyCertificateOutlined />}
            disabled={aiBusy}
            onClick={handleSelectAiRecommendations}
            data-testid="cleanup-ai-select"
          >
            选择 AI 建议（{aiDeleteCount}）
          </Button>
        ) : null}
      </div>
    </div>
  ) : undefined;

  return (
    <div className="app-page cleanup-page">
      <PageIntro
        title={PAGE_TITLE}
        description="按风险分级勾选要清理的内容。安全项可以放心清理，谨慎项需要再次确认，高风险项目只提供操作建议。"
        actions={!scanInProgress ? aiBar : undefined}
      />

      {scanInProgress ? (
        <ScanProgressPanel />
      ) : !hasContent ? (
        <EmptyState
          icon={<DeleteOutlined />}
          title={
            scanStatus === 'failed'
              ? '上次扫描失败'
              : scanStatus === 'cancelled'
                ? '上次扫描已停止'
                : '还没有可展示的清理建议'
          }
          action={
            <Button
              type="primary"
              icon={<ReloadOutlined />}
              disabled={cleaning}
              onClick={() => {
                void scanAll();
              }}
              data-testid="cleanup-start-scan"
            >
              开始扫描
            </Button>
          }
        />
      ) : (
        <>
          {scanIncomplete && report ? (
            <div
              className="scan-issue-banner"
              role="status"
              data-testid="scan-issue-banner"
            >
              <ExclamationCircleFilled />
              <span>
                {scanStatus === 'failed'
                  ? '上次扫描失败，以下仍是上一次结果。'
                  : '上次扫描已停止，以下仍是上一次结果。'}
              </span>
              <Button
                size="small"
                icon={<ReloadOutlined />}
                disabled={cleaning}
                onClick={() => {
                  void scanAll();
                }}
              >
                重新扫描
              </Button>
            </div>
          ) : null}

          <div className="cleanup-toolbar">
            <Input
              className="cleanup-search"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索名称、路径或说明"
              aria-label="搜索清理项目"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              data-testid="cleanup-search"
            />
            <Select<CleanupSort>
              className="cleanup-sort"
              value={sort}
              options={SORT_OPTIONS}
              onChange={setSort}
              popupMatchSelectWidth={false}
              aria-label="排序方式"
              data-testid="cleanup-sort"
            />
            {excludedRuleIds.length > 0 ? (
              <span className="cleanup-excluded-note">
                已排除 {formatCount(excludedRuleIds.length)} 条规则 ·{' '}
                <AppLink href="/settings" className="text-link">
                  管理
                </AppLink>
              </span>
            ) : null}
          </div>

          <div
            className="cleanup-filters"
            role="group"
            aria-label="筛选清理项目"
            data-testid="cleanup-filters"
          >
            {filterOptions.map((option) => {
              const count = filterCounts[option.key];
              return (
                <button
                  key={option.key}
                  type="button"
                  className={`cleanup-filter${
                    filter === option.key ? ' is-active' : ''
                  }`}
                  disabled={count === 0 && filter !== option.key}
                  aria-pressed={filter === option.key}
                  onClick={() => setFilter(option.key)}
                  data-testid={`cleanup-filter-${option.key}`}
                >
                  {option.label}
                  <span>{formatCount(count)}</span>
                </button>
              );
            })}
          </div>

          {report && lockedItems.length > 0 ? (
            <div className="admin-callout reveal">
              <span className="admin-callout-icon">
                <LockOutlined />
              </span>
              <div className="admin-callout-copy">
                <strong>
                  有 {formatCount(lockedItems.length)} 项系统清理需要管理员权限
                </strong>
              </div>
              {isDesktop ? <RelaunchButton size="small" /> : null}
            </div>
          ) : null}

          {groups.length === 0 ? (
            <EmptyState
              compact
              icon={<SearchOutlined />}
              title={query.trim() ? '没有匹配的项目' : '这个分类下没有项目'}
              description={
                query.trim()
                  ? '换一个关键词，或清空搜索后再看看。'
                  : undefined
              }
              action={
                <Button
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  清空搜索与筛选
                </Button>
              }
            />
          ) : null}

          <div className="risk-groups">
            {groups.map((group, groupIndex) => {
              const groupBytes = group.entries.reduce(
                (sum, entry) => sum + entry.bytes,
                0,
              );
              const selectableRules = group.rules.filter((item) =>
                isSelectable(item, isAdmin),
              );
              const selectableCount =
                selectableRules.length + group.candidates.length;
              const selectedInGroup =
                group.rules.filter((item) =>
                  selectedRuleIds.includes(item.ruleId),
                ).length +
                group.candidates.filter((candidate) =>
                  selectedCandidateIds.includes(candidate.id),
                ).length;

              return (
                <section
                  className={`risk-group risk-group-${group.risk} reveal`}
                  key={group.risk}
                  style={{ animationDelay: `${groupIndex * 70}ms` }}
                >
                  <div className="risk-group-head">
                    <div className="risk-group-copy">
                      <div className="risk-group-title-line">
                        <h2>{RISK_META[group.risk].label}</h2>
                        <span className="risk-group-count">
                          {formatCount(group.entries.length)} 项 ·{' '}
                          {formatBytes(groupBytes)}
                        </span>
                      </div>
                    </div>
                    {selectableCount > 0 ? (
                      <div className="risk-group-actions">
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => handleSelectGroup(group)}
                          disabled={busy || selectedInGroup === selectableCount}
                          data-testid={`select-group-${group.risk}`}
                        >
                          全选本类
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => handleClearGroup(group)}
                          disabled={busy || selectedInGroup === 0}
                          data-testid={`clear-group-${group.risk}`}
                        >
                          取消本类
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="rule-list">
                    {group.entries.map((entry) => {
                      if (entry.kind === 'rule') {
                        const item = entry.item;
                        const disabled =
                          busy ||
                          (item.requiresAdmin && !isAdmin) ||
                          !item.cleanable ||
                          !item.exists;
                        return (
                          <CleanupRow
                            key={item.ruleId}
                            item={item}
                            checked={selectedRuleIds.includes(item.ruleId)}
                            disabled={disabled}
                            isAdmin={isAdmin}
                              onToggle={toggleRule}
                              onTree={openRuleTree}
                              treeDisabled={busy}
                              showAi={item.risk !== 'risky'}
                          />
                        );
                      }

                      const candidate = entry.candidate;
                      return (
                        <CandidateRow
                          key={candidate.id}
                          candidate={candidate}
                          verdict={verdicts[candidate.id]}
                          checked={selectedCandidateIds.includes(candidate.id)}
                          disabled={busy}
                          onToggle={toggleCandidate}
                          onIgnore={handleIgnoreCandidate}
                          onAnalyze={
                            candidate.kind === 'file'
                              ? handleAnalyzeCandidate
                              : undefined
                          }
                          onExpand={
                            candidate.kind === 'folder'
                              ? openCandidateTree
                              : undefined
                          }
                          analyzing={
                            analyzingTarget === `candidate:${candidate.id}`
                          }
                          aiDisabled={!aiActive || aiBusy}
                          failure={lastFailures[candidate.id]}
                        />
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          <div className="selection-dock" data-testid="selection-dock">
            <div className="selection-dock-info">
              <div className="selection-dock-figure">
                <strong>{formatBytes(selectedBytes)}</strong>
                <span>
                  已选 {formatCount(selectedCount)} 项 ·{' '}
                  {formatCount(selectedFiles)} 个文件
                </span>
              </div>
              <div className="selection-dock-mode">
                <ModeControl
                  value={mode}
                  onChange={handleModeChange}
                  size="small"
                  disabled={busy}
                />
              </div>
            </div>
            <div className="selection-dock-actions">
              <Button
                type="text"
                onClick={handleClearSelection}
                disabled={selectedCount === 0 || busy}
              >
                清空选择
              </Button>
              <Button
                type="primary"
                danger={mode === 'permanent'}
                icon={
                  mode === 'permanent' ? (
                    <DeleteOutlined />
                  ) : (
                    <SafetyCertificateOutlined />
                  )
                }
                disabled={selectedCount === 0 || busy}
                onClick={() => {
                  setConfirmError(null);
                  setConfirmOpen(true);
                }}
                data-testid="open-confirm"
              >
                清理所选
              </Button>
            </div>
          </div>
        </>
      )}

      <CleanConfirmModal
        open={confirmOpen}
        title="确认清理这些项目？"
        items={confirmItems}
        mode={mode}
        onModeChange={handleModeChange}
        requireAck={requireAck}
        processing={processing}
        error={confirmError}
        onCancel={() => {
          setConfirmOpen(false);
          setConfirmError(null);
        }}
        onConfirm={() => {
          void handleConfirm();
        }}
      />

      <CleanResultModal
        open={resultOpen}
        result={result}
        onClose={() => setResultOpen(false)}
      />

      <IgnoredCandidatesModal
        open={ignoredOpen}
        candidates={ignoredCandidates}
        onClose={() => setIgnoredOpen(false)}
        onRestore={(candidateId) => {
          const ignored = ignoredCandidates.find(
            (candidate) => candidate.id === candidateId,
          );
          unignoreCandidate(candidateId);
          message.success(
            ignored?.source === '目录树' ||
              ignored?.source === '规则树' ||
              ignored?.source === '清理规则'
              ? '已恢复；重新打开目录树后可见。'
              : '已恢复到候选项列表。',
          );
        }}
        onRestoreAll={() => {
          restoreAllIgnoredCandidates();
          message.success('已全部恢复；目录树节点会在重新打开目录树时出现。');
        }}
      />

      {treeRoot ? (
        <TreeReviewModal
          key={treeRoot.id}
          root={treeRoot}
          reviewOnly={treeReviewOnly}
          onClose={() => setTreeRoot(null)}
        />
      ) : null}
    </div>
  );
}
