'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CaretDownOutlined,
  CaretRightOutlined,
  DeleteOutlined,
  ExperimentOutlined,
  EyeInvisibleOutlined,
  FileOutlined,
  FolderOutlined,
  LoadingOutlined,
} from '@ant-design/icons';
import { App, Button, Checkbox, Modal, Select } from 'antd';
import {
  apiCleanCandidates,
  apiCleanRuleTreeCandidates,
  apiTreeChildren,
} from '../../lib/api/cleaner';
import {
  formatAge,
  formatBytes,
  formatCount,
  getErrorMessage,
} from '../../lib/format';
import { AI_VERDICT_META } from '../../lib/labels';
import { isLlmActive, useLlm } from '../../lib/store/llm';
import { useCleanup } from '../../lib/store/cleanup';
import type {
  AiCandidate,
  AiVerdict,
  CleanResult,
  CleanTransport,
} from '../../lib/types';
import {
  CleanConfirmModal,
  type ConfirmCleanItem,
} from '../../components/CleanConfirmModal';
import { CleanResultModal } from '../../components/CleanResultModal';
import { ModeControl } from '../../components/ModeControl';

const TREE_AI_BATCH_SIZE = 24;
const TREE_LOAD_LIMIT = 600;
const DEPTH_OPTIONS = [1, 2, 3].map((value) => ({
  value,
  label: `${value} 层`,
}));

interface TreeItemState {
  candidate: AiCandidate;
  parentId: string | null;
  depth: number;
  childrenIds: string[];
  childrenLoaded: boolean;
  childrenTruncated: boolean;
  expanded: boolean;
  loading: boolean;
  verdict?: AiVerdict;
}

function makeTreeItem(
  candidate: AiCandidate,
  parentId: string | null,
  depth: number,
): TreeItemState {
  return {
    candidate,
    parentId,
    depth,
    childrenIds: [],
    childrenLoaded: false,
    childrenTruncated: false,
    expanded: false,
    loading: false,
  };
}

export function TreeReviewModal({
  root,
  reviewOnly = false,
  onClose,
}: {
  root: AiCandidate;
  reviewOnly?: boolean;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const config = useLlm((state) => state.config);
  const enabled = useLlm((state) => state.enabled);
  const active = isLlmActive(config, enabled);
  const ignoreCandidateObject = useCleanup((state) => state.ignoreCandidateObject);
  const applyCandidateCleanResult = useCleanup(
    (state) => state.applyCandidateCleanResult,
  );
  const lastFailures = useCleanup((state) => state.lastFailures);
  const verdicts = useCleanup((state) => state.verdicts);
  const analyzeTreeCandidates = useCleanup(
    (state) => state.analyzeTreeCandidates,
  );
  const cancelAnalyze = useCleanup((state) => state.cancelAnalyze);
  const applyRuleTreeCleanResult = useCleanup(
    (state) => state.applyRuleTreeCleanResult,
  );
  const analyzingGlobal = useCleanup((state) => state.analyzing);

  const [nodes, setNodes] = useState<Record<string, TreeItemState>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetDepth, setTargetDepth] = useState(1);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [analyzeProgress, setAnalyzeProgress] = useState({
    processed: 0,
    total: 0,
    batch: 0,
  });
  const [mode, setMode] = useState<CleanTransport>('recycle');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState<CleanResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [rootCleaned, setRootCleaned] = useState(false);

  const nodesRef = useRef<Record<string, TreeItemState>>({});
  const loadingPromisesRef = useRef(new Map<string, Promise<string[]>>());
  const initializedRef = useRef(false);
  const stopRequestedRef = useRef(false);

  const applyNodes = useCallback(
    (
      update: (
        previous: Record<string, TreeItemState>,
      ) => Record<string, TreeItemState>,
    ) => {
      const next = update(nodesRef.current);
      nodesRef.current = next;
      setNodes(next);
    },
    [],
  );

  const ensureChildren = useCallback(
    async (id: string) => {
      const node = nodesRef.current[id];
      if (!node) {
        throw new Error('目录树节点已不存在。');
      }
      if (node.childrenLoaded) {
        return node.childrenIds;
      }

      const pending = loadingPromisesRef.current.get(id);
      if (pending) {
        return pending;
      }

      const promise = (async () => {
        applyNodes((previous) =>
          previous[id]
            ? { ...previous, [id]: { ...previous[id], loading: true } }
            : previous,
        );
        try {
          const result = await apiTreeChildren(id);
          const ignored = new Set(
            useCleanup
              .getState()
              .ignoredCandidates.map((candidate) => candidate.id),
          );
          const items = result.items.filter(
            (candidate) => !ignored.has(candidate.id),
          );
          const childIds = items.map((candidate) => candidate.id);

          applyNodes((previous) => {
            const parent = previous[id];
            if (!parent) {
              return previous;
            }
            const next = { ...previous };
            for (const candidate of items) {
              if (!next[candidate.id]) {
                next[candidate.id] = makeTreeItem(
                  candidate,
                  id,
                  parent.depth + 1,
                );
              }
            }
            next[id] = {
              ...parent,
              childrenIds: childIds,
              childrenLoaded: true,
              childrenTruncated: result.truncated,
              expanded: true,
              loading: false,
            };
            return next;
          });

          setSelectedIds((previous) => {
            if (!previous.includes(id)) {
              return previous;
            }
            return Array.from(new Set([...previous, ...childIds]));
          });

          return childIds;
        } catch (error) {
          applyNodes((previous) =>
            previous[id]
              ? { ...previous, [id]: { ...previous[id], loading: false } }
              : previous,
          );
          throw error;
        }
      })();

      loadingPromisesRef.current.set(id, promise);
      try {
        return await promise;
      } finally {
        loadingPromisesRef.current.delete(id);
      }
    },
    [applyNodes],
  );

  useEffect(() => {
    if (initializedRef.current) {
      return;
    }
    initializedRef.current = true;

    const initial = {
      [root.id]: makeTreeItem(root, null, 0),
    };
    nodesRef.current = initial;
    setNodes(initial);
    setSelectedIds([]);
    setTargetDepth(1);
    setBulkLoading(false);
    setAnalyzingId(null);
    setAnalyzeProgress({ processed: 0, total: 0, batch: 0 });
    setConfirmOpen(false);
    setProcessing(false);
    setResult(null);
    setResultOpen(false);
    setRootCleaned(false);
    loadingPromisesRef.current.clear();

    void ensureChildren(root.id).catch((error) => {
      message.error(getErrorMessage(error));
    });
  }, [ensureChildren, message, root]);

  const busy =
    bulkLoading || processing || analyzingId !== null || analyzingGlobal;
  const analyzingNode = analyzingId ? nodes[analyzingId] : undefined;
  const analyzingTitle = analyzingNode
    ? analyzingNode.candidate.kind === 'folder'
      ? `AI 正在研判「${analyzingNode.candidate.name}」的直接子项`
      : `AI 正在研判「${analyzingNode.candidate.name}」`
    : 'AI 正在研判…';
  const analyzingDetail = analyzingNode
    ? analyzingNode.candidate.kind === 'folder'
      ? analyzingNode.childrenLoaded
        ? analyzeProgress.total > 0 && analyzeProgress.batch > 0
          ? `正在研判第 ${analyzeProgress.processed + 1}–${Math.min(
              analyzeProgress.processed + analyzeProgress.batch,
              analyzeProgress.total,
            )} 项（共 ${analyzeProgress.total} 项）`
          : '正在准备本层项目…'
        : '正在读取直接子项…'
      : '等待模型返回…'
    : '正在准备请求…';
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedNodes = useMemo(
    () =>
      selectedIds
        .map((id) => nodes[id])
        .filter((node): node is TreeItemState => {
          if (!node) {
            return false;
          }
          if (root.id.startsWith('rule-tree:') && node.candidate.id === root.id) {
            return false;
          }
          let ancestor = node.parentId;
          while (ancestor) {
            if (selectedSet.has(ancestor)) {
              return false;
            }
            ancestor = nodes[ancestor]?.parentId ?? null;
          }
          return true;
        }),
    [nodes, selectedIds, selectedSet, root.id],
  );
  const selectedBytes = selectedNodes.reduce(
    (sum, node) => sum + node.candidate.sizeBytes,
    0,
  );
  const confirmItems: ConfirmCleanItem[] = selectedNodes.map((node) => ({
    id: node.candidate.id,
    title: node.candidate.name,
    bytes: node.candidate.sizeBytes,
    fileCount: node.candidate.fileCount,
  }));

  const deleteRecommendationIds = useMemo(() => {
    const recommendations = Object.values(nodes)
      .filter(
        (node) => (verdicts[node.candidate.id] ?? node.verdict)?.verdict === 'delete',
      )
      .sort((left, right) => left.depth - right.depth);
    const selected = new Set<string>();

    for (const node of recommendations) {
      let ancestor = node.parentId;
      let covered = false;
      while (ancestor) {
        if (selected.has(ancestor)) {
          covered = true;
          break;
        }
        ancestor = nodes[ancestor]?.parentId ?? null;
      }
      if (!covered) {
        selected.add(node.candidate.id);
      }
    }

    return Array.from(selected);
  }, [nodes, verdicts]);

  const getDescendantIds = (id: string) => {
    const descendants: string[] = [];
    const stack = [...(nodesRef.current[id]?.childrenIds ?? [])];
    while (stack.length > 0) {
      const current = stack.pop()!;
      descendants.push(current);
      stack.push(...(nodesRef.current[current]?.childrenIds ?? []));
    }
    return descendants;
  };

  const getDescendantIdsFromState = (id: string) => {
    const descendants: string[] = [];
    const stack = [...(nodes[id]?.childrenIds ?? [])];
    while (stack.length > 0) {
      const current = stack.pop()!;
      descendants.push(current);
      stack.push(...(nodes[current]?.childrenIds ?? []));
    }
    return descendants;
  };

  const getAncestorIds = (id: string) => {
    const ancestors: string[] = [];
    let parent = nodesRef.current[id]?.parentId ?? null;
    while (parent) {
      ancestors.push(parent);
      parent = nodesRef.current[parent]?.parentId ?? null;
    }
    return ancestors;
  };

  const expandSelection = (ids: string[]) => {
    const next = new Set<string>();
    for (const id of ids) {
      next.add(id);
      for (const descendant of getDescendantIds(id)) {
        next.add(descendant);
      }
    }
    return Array.from(next);
  };

  const removeLocalSubtrees = (ids: string[]) => {
    const snapshot = nodesRef.current;
    const removed = new Set<string>();
    const collect = (id: string) => {
      if (removed.has(id)) {
        return;
      }
      removed.add(id);
      for (const child of snapshot[id]?.childrenIds ?? []) {
        collect(child);
      }
    };
    for (const id of ids) {
      collect(id);
    }

    applyNodes((previous) => {
      const next = { ...previous };
      for (const id of removed) {
        delete next[id];
      }
      for (const [id, node] of Object.entries(next)) {
        if (node.childrenIds.some((child) => removed.has(child))) {
          next[id] = {
            ...node,
            childrenIds: node.childrenIds.filter((child) => !removed.has(child)),
          };
        }
      }
      return next;
    });
    setSelectedIds((previous) => previous.filter((id) => !removed.has(id)));
    return removed;
  };

  const toggleSelected = (id: string, checked: boolean) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      const descendants = getDescendantIds(id);
      if (checked) {
        next.add(id);
        for (const descendant of descendants) {
          next.add(descendant);
        }
      } else {
        next.delete(id);
        for (const descendant of descendants) {
          next.delete(descendant);
        }
      }

      for (const ancestorId of getAncestorIds(id)) {
        if (root.id.startsWith('rule-tree:') && ancestorId === root.id) {
          continue;
        }
        const ancestor = nodesRef.current[ancestorId];
        if (!ancestor) {
          continue;
        }
        const allChildrenSelected =
          ancestor.childrenIds.length > 0 &&
          ancestor.childrenIds.every((childId) => next.has(childId));
        if (allChildrenSelected) {
          next.add(ancestorId);
        } else {
          next.delete(ancestorId);
        }
      }
      return Array.from(next);
    });
  };

  const handleToggle = (id: string) => {
    const node = nodesRef.current[id];
    if (!node || node.candidate.kind !== 'folder') {
      return;
    }
    if (node.childrenLoaded) {
      applyNodes((previous) =>
        previous[id]
          ? {
              ...previous,
              [id]: { ...previous[id], expanded: !previous[id].expanded },
            }
          : previous,
      );
      return;
    }
    void ensureChildren(id).catch((error) => {
      message.error(getErrorMessage(error));
    });
  };

  const loadToDepth = async (depth: number) => {
    setBulkLoading(true);
    try {
      const queue = [root.id];
      while (queue.length > 0) {
        if (Object.keys(nodesRef.current).length >= TREE_LOAD_LIMIT) {
          message.warning('已达到目录树加载上限，剩余节点请手动展开。');
          break;
        }

        const id = queue.shift()!;
        const node = nodesRef.current[id];
        if (
          !node ||
          node.candidate.kind !== 'folder' ||
          node.depth >= depth
        ) {
          continue;
        }

        const childIds = await ensureChildren(id);
        for (const childId of childIds) {
          const child = nodesRef.current[childId];
          if (
            child &&
            child.candidate.kind === 'folder' &&
            child.depth < depth
          ) {
            queue.push(childId);
          }
        }
      }
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setBulkLoading(false);
    }
  };

  const analyzeNode = async (id: string) => {
    if (!active) {
      message.warning('请先在设置中配置并启用 AI 研判。');
      return;
    }

    const node = nodesRef.current[id];
    if (!node) {
      return;
    }

    stopRequestedRef.current = false;
    setAnalyzingId(id);
    setAnalyzeProgress({ processed: 0, total: 0, batch: 0 });
    try {
      let completed = 0;

      if (node.candidate.kind === 'folder') {
        const childIds = await ensureChildren(id);
        if (childIds.length === 0) {
          message.info('这个目录没有可研判的子项。');
          return;
        }

        setAnalyzeProgress({
          processed: 0,
          total: childIds.length,
          batch: 0,
        });
        for (
          let index = 0;
          index < childIds.length;
          index += TREE_AI_BATCH_SIZE
        ) {
          const batch = childIds.slice(index, index + TREE_AI_BATCH_SIZE);
          setAnalyzeProgress({
            processed: index,
            total: childIds.length,
            batch: batch.length,
          });
          const result = await analyzeTreeCandidates(config, batch);
          if (!result || stopRequestedRef.current) {
            break;
          }
          completed += result.verdicts.length;
          if (result.warnings.length > 0) {
            message.warning(result.warnings.join(' '));
          }
        }
      } else {
        setAnalyzeProgress({ processed: 0, total: 1, batch: 1 });
        const result = await analyzeTreeCandidates(config, [id]);
        if (result) {
          completed += result.verdicts.length;
          if (result.warnings.length > 0) {
            message.warning(result.warnings.join(' '));
          }
        }
      }

      if (stopRequestedRef.current) {
        message.info('已停止 AI 研判，已完成的结论会保留。');
      } else {
        message.success(`模型已完成 ${completed} 项研判`);
      }
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setAnalyzingId(null);
      setAnalyzeProgress({ processed: 0, total: 0, batch: 0 });
    }
  };

  const handleStopAnalyze = () => {
    stopRequestedRef.current = true;
    cancelAnalyze();
    setAnalyzingId(null);
    setAnalyzeProgress({ processed: 0, total: 0, batch: 0 });
  };

  const handleIgnoreNode = (id: string) => {
    const node = nodesRef.current[id];
    if (!node) {
      return;
    }

    ignoreCandidateObject(node.candidate);
    if (id === root.id) {
      onClose();
      return;
    }
    removeLocalSubtrees([id]);
    message.info(`已把 ${node.candidate.name} 加入不处理清单。`);
  };

  const handleConfirmClean = async () => {
    const ids = selectedNodes.map((node) => node.candidate.id);
    if (ids.length === 0) {
      return;
    }

    setProcessing(true);
    try {
      const result =
        root.source === '清理规则'
          ? await apiCleanRuleTreeCandidates(ids, mode === 'permanent')
          : await apiCleanCandidates(ids, mode === 'permanent');
      const { removed } = applyCandidateCleanResult(ids, result);
      if (removed.length > 0) {
        const removedNodes = removeLocalSubtrees(removed);
        if (root.id.startsWith('rule-tree:')) {
          applyRuleTreeCleanResult(root.id.slice('rule-tree:'.length), result);
        }
        if (removedNodes.has(root.id)) {
          setRootCleaned(true);
        }
      }
      setConfirmOpen(false);
      setResult(result);
      setResultOpen(true);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setProcessing(false);
    }
  };

  const renderNode = (id: string) => {
    const node = nodes[id];
    if (!node) {
      return null;
    }

    const isFolder = node.candidate.kind === 'folder';
    const isSyntheticRuleRoot =
      root.id.startsWith('rule-tree:') && id === root.id;
    const verdict = verdicts[id] ?? node.verdict;
    const checked = selectedSet.has(id);
    const indeterminate =
      !checked &&
      getDescendantIdsFromState(id).some((descendant) =>
        selectedSet.has(descendant),
      );

    return (
      <div className="tree-item" key={id}>
        <div
          className="tree-node"
          data-testid={`tree-node-${id}`}
          style={{ paddingLeft: 10 + node.depth * 22 }}
        >
          <div className="tree-node-leading">
            <button
              type="button"
              className="tree-expand-button"
              aria-label={node.expanded ? '收起子项' : '展开子项'}
              aria-expanded={isFolder ? node.expanded : undefined}
              disabled={!isFolder || node.loading}
              onClick={() => handleToggle(id)}
            >
              {node.loading ? (
                <LoadingOutlined spin />
              ) : isFolder ? (
                node.expanded ? (
                  <CaretDownOutlined />
                ) : (
                  <CaretRightOutlined />
                )
              ) : (
                <span className="tree-expand-spacer" />
              )}
            </button>
            {reviewOnly || isSyntheticRuleRoot ? null : (
              <Checkbox
                checked={checked}
                indeterminate={indeterminate}
                disabled={processing}
                onChange={(event) => toggleSelected(id, event.target.checked)}
                aria-label={`选择 ${node.candidate.name}`}
                data-testid={`tree-select-${id}`}
              />
            )}
          </div>

          <div className="tree-node-main">
            <div className="tree-node-title">
              <span className="tree-kind-icon">
                {isFolder ? <FolderOutlined /> : <FileOutlined />}
              </span>
              <strong>{node.candidate.name}</strong>
              {verdict ? (
                <span className={`tree-verdict tree-verdict-${verdict.verdict}`}>
                  {AI_VERDICT_META[verdict.verdict].label}
                  <small>置信度 {Math.round(verdict.confidence * 100)}%</small>
                </span>
              ) : null}
              {lastFailures[id] ? (
                <span
                  className="tree-verdict tree-verdict-failed"
                  title="上次清理时有项目被跳过，可再次勾选重试"
                >
                  上次跳过 {formatCount(lastFailures[id].failedCount)} 项
                </span>
              ) : null}
            </div>
            <div className="tree-node-meta">
              <span>{formatBytes(node.candidate.sizeBytes)}</span>
              <span className="meta-dot" />
              <span>{formatCount(node.candidate.fileCount)} 个文件</span>
              <span className="meta-dot" />
              <span>
                {node.candidate.ageDays > 0
                  ? `最近变化 ${formatAge(node.candidate.ageDays)}前`
                  : '最近刚刚变化'}
              </span>
              {node.childrenTruncated ? (
                <>
                  <span className="meta-dot" />
                  <span>仅显示前 200 个子项</span>
                </>
              ) : null}
            </div>
            {verdict ? <p className="tree-node-reason">{verdict.reason}</p> : null}
          </div>

          <div className="tree-node-actions">
            <Button
              className="tree-ai-button"
              size="small"
              icon={<ExperimentOutlined />}
              loading={analyzingId === id}
              disabled={!active || busy}
              title={
                isFolder
                  ? '研判当前节点的全部直接子项'
                  : '只研判这个文件的元数据'
              }
              onClick={() => {
                void analyzeNode(id);
              }}
              data-testid={`tree-analyze-${id}`}
            >
              {isFolder ? 'AI 研判子项' : 'AI 研判'}
            </Button>
            {isSyntheticRuleRoot ? null : (
              <Button
                className="tree-ignore-button"
                size="small"
                icon={<EyeInvisibleOutlined />}
                disabled={processing || bulkLoading || analyzingId !== null}
                onClick={() => handleIgnoreNode(id)}
                data-testid={`tree-ignore-${id}`}
              >
                不处理
              </Button>
            )}
          </div>
        </div>

        {isFolder && node.expanded ? (
          <div className="tree-children">
            {node.childrenIds.length === 0 ? (
              <div
                className="tree-empty-child"
                style={{ paddingLeft: 44 + node.depth * 22 }}
              >
                空目录，或子项已全部处理
              </div>
            ) : (
              node.childrenIds.map((childId) => renderNode(childId))
            )}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <Modal
        open
        title={`目录树研判 · ${root.name}`}
        centered
        width={1120}
        footer={null}
        destroyOnHidden
        closable={!processing}
        mask={{ closable: !processing }}
        onCancel={processing ? undefined : onClose}
        styles={{ body: { paddingTop: 8 } }}
      >
        <div className="tree-review" data-testid="tree-review">
          <div className="tree-review-head">
            <div className="tree-review-copy">
              <h2>{root.name}</h2>
              <code>{root.path}</code>
              <div className="tree-review-meta">
                <span>{formatBytes(root.sizeBytes)}</span>
                <span className="meta-dot" />
                <span>{formatCount(root.fileCount)} 个文件</span>
              </div>
            </div>
            <div className="tree-review-controls">
              <label htmlFor="tree-depth-select">批量展开</label>
              <Select
                id="tree-depth-select"
                size="small"
                value={targetDepth}
                options={DEPTH_OPTIONS}
                disabled={busy}
                onChange={setTargetDepth}
                data-testid="tree-depth-select"
              />
              <Button
                size="small"
                loading={bulkLoading}
                disabled={busy}
                onClick={() => {
                  void loadToDepth(targetDepth);
                }}
                data-testid="tree-load-depth"
              >
                展开到该层
              </Button>
            </div>
          </div>

          {analyzingId || analyzingGlobal ? (
            <div
              className="tree-ai-loading"
              role="status"
              aria-live="polite"
              data-testid="tree-ai-loading"
            >
              <LoadingOutlined spin />
              <div>
                <strong>
                  {analyzingId ? analyzingTitle : 'AI 正在研判…'}
                </strong>
                <span>
                  {analyzingId
                    ? analyzingDetail
                    : '关闭弹窗不会取消已完成的结论；研判结果会自动保存。'}
                </span>
              </div>
              <Button
                size="small"
                danger
                onClick={handleStopAnalyze}
                data-testid="tree-ai-stop"
              >
                停止研判
              </Button>
            </div>
          ) : null}

          <div className="tree-scroll">
            {nodes[root.id] ? (
              <div className="tree-list">{renderNode(root.id)}</div>
            ) : (
              <div className="tree-empty">
                根目录已处理，关闭结果窗口后会自动关闭目录树。
              </div>
            )}
          </div>

          <div className="tree-selection-bar">
            {reviewOnly ? (
              <>
                <div className="tree-selection-info">
                  <span>规则类别树只用于 AI 研判；清理请回主列表勾选对应规则项。</span>
                </div>
                <div className="tree-selection-actions">
                  <Button
                    size="small"
                    disabled={processing}
                    onClick={onClose}
                    data-testid="tree-close"
                  >
                    关闭
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="tree-selection-info">
                  <strong>{formatBytes(selectedBytes)}</strong>
                  <span>已选 {selectedNodes.length} 项</span>
                </div>
                <ModeControl
                  value={mode}
                  onChange={setMode}
                  size="small"
                  disabled={busy}
                />
                <div className="tree-selection-actions">
                  {deleteRecommendationIds.length > 0 ? (
                    <Button
                      size="small"
                      type="dashed"
                      disabled={busy}
                      onClick={() =>
                        setSelectedIds(expandSelection(deleteRecommendationIds))
                      }
                      data-testid="tree-bulk-select"
                    >
                      勾选 AI 建议清理（{deleteRecommendationIds.length}）
                    </Button>
                  ) : null}
                  <Button
                    size="small"
                    disabled={selectedNodes.length === 0 || busy}
                    onClick={() => setSelectedIds([])}
                  >
                    清空选择
                  </Button>
                  <Button
                    size="small"
                    type="primary"
                    icon={<DeleteOutlined />}
                    disabled={selectedNodes.length === 0 || busy}
                    onClick={() => setConfirmOpen(true)}
                    data-testid="tree-clean-selected"
                  >
                    清理所选
                  </Button>
                  <Button
                    size="small"
                    disabled={processing}
                    onClick={onClose}
                    data-testid="tree-close"
                  >
                    关闭
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      </Modal>

      <CleanConfirmModal
        open={confirmOpen}
        title="确认清理这些目录树项目？"
        items={confirmItems}
        mode={mode}
        onModeChange={setMode}
        requireAck
        processing={processing}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          void handleConfirmClean();
        }}
      />

      <CleanResultModal
        open={resultOpen}
        result={result}
        onClose={() => {
          setResultOpen(false);
          if (rootCleaned) {
            onClose();
          }
        }}
      />
    </>
  );
}
