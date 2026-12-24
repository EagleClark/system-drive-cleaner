'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DeleteOutlined,
  ExclamationCircleFilled,
  LockOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { Button } from 'antd';
import { CleanConfirmModal, type ConfirmCleanItem } from '../components/CleanConfirmModal';
import { CleanResultModal } from '../components/CleanResultModal';
import { EmptyState } from '../components/EmptyState';
import { LoadingPanel } from '../components/LoadingPanel';
import { ModeControl } from '../components/ModeControl';
import { PageIntro } from '../components/PageIntro';
import { RelaunchButton } from '../components/RelaunchButton';
import { WorkspaceTabs } from '../components/WorkspaceTabs';
import { CleanupRow } from './components/CleanupRow';
import { ScanProgressPanel } from './components/ScanProgressPanel';
import {
  formatBytes,
  formatCount,
} from '../lib/format';
import { groupByRisk, RISK_META } from '../lib/rules';
import { useCleanup } from '../lib/store/cleanup';
import { consumeScanAutostart } from '../lib/scanFlow';
import type { CleanResult, CleanTransport } from '../lib/types';

const PAGE_TITLE = (
  <>
    清理建议，
    <br />
    按风险分三层。
  </>
);

const PAGE_DESCRIPTION =
  '安全项默认勾选，谨慎项需要你确认，高风险项只给建议。每项都能展开查看理由与路径，清理前还会再确认。';

const SCAN_TITLE = (
  <>
    正在扫描 C 盘，
    <br />
    清理建议马上出来。
  </>
);

const SCAN_DESCRIPTION =
  '正在逐项检查内置清理规则与 AI 候选；扫描完成后，这个页面会直接显示清理建议。';

export default function CleanupPage() {
  const ready = useCleanup((state) => state.ready);
  const report = useCleanup((state) => state.report);
  const scanning = useCleanup((state) => state.scanning);
  const scanStatus = useCleanup((state) => state.scanStatus);
  const selectedRuleIds = useCleanup((state) => state.selectedRuleIds);
  const toggleRule = useCleanup((state) => state.toggleRule);
  const selectRuleGroup = useCleanup((state) => state.selectRuleGroup);
  const clearRuleGroup = useCleanup((state) => state.clearRuleGroup);
  const clearRuleSelection = useCleanup((state) => state.clearRuleSelection);
  const cleaning = useCleanup((state) => state.cleaning);
  const isDesktop = useCleanup((state) => state.isDesktop);
  const scanAll = useCleanup((state) => state.scanAll);
  const cleanRules = useCleanup((state) => state.cleanRules);

  const [mode, setMode] = useState<CleanTransport>('permanent');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const [result, setResult] = useState<CleanResult | null>(null);
  const [processing, setProcessing] = useState(false);

  const items = useMemo(() => {
    if (!report) {
      return [];
    }

    return report.items.filter(
      (item) => item.risk === 'risky' || item.exists,
    );
  }, [report]);

  const groups = useMemo(() => groupByRisk(items), [items]);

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

  if (!ready) {
    return (
      <div className="app-page cleanup-page">
        <PageIntro eyebrow="CLEANUP PLAN" title={PAGE_TITLE} description={PAGE_DESCRIPTION} />
        <WorkspaceTabs active="cleanup" />
        <LoadingPanel />
      </div>
    );
  }

  const scanInProgress = scanning || scanStatus === 'running';
  const scanIncomplete = scanStatus === 'failed' || scanStatus === 'cancelled';
  const pageTitle = scanInProgress ? SCAN_TITLE : PAGE_TITLE;
  const pageDescription = scanInProgress ? SCAN_DESCRIPTION : PAGE_DESCRIPTION;
  const isAdmin = report?.isAdmin ?? false;

  const selectedItems = items.filter((item) => selectedRuleIds.includes(item.ruleId));
  const selectedCleanableItems = selectedItems.filter(
    (item) => item.cleanable && item.exists,
  );
  const selectedBytes = selectedCleanableItems.reduce(
    (sum, item) => sum + item.bytes,
    0,
  );
  const selectedFiles = selectedCleanableItems.reduce(
    (sum, item) => sum + item.fileCount,
    0,
  );
  const lockedItems = items.filter(
    (item) =>
      item.cleanable &&
      item.exists &&
      item.requiresAdmin &&
      !isAdmin &&
      item.bytes > 0,
  );
  const confirmItems: ConfirmCleanItem[] = selectedCleanableItems.map((item) => ({
    id: item.ruleId,
    title: item.title,
    bytes: item.bytes,
    fileCount: item.fileCount,
    risk: item.risk,
  }));
  const requireAck = selectedCleanableItems.some(
    (item) => item.risk !== 'safe' || item.method === 'recycle_bin',
  );
  const busy = scanning || cleaning || processing;

  const handleConfirm = async () => {
    setProcessing(true);
    try {
      const cleaned = await cleanRules(mode);
      setConfirmOpen(false);
      setResult(cleaned);
      setResultOpen(true);
    } catch {
      // 错误会显示在页面顶部的全局提示中，保留确认弹窗以便调整。
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="app-page cleanup-page">
      <PageIntro
        eyebrow="CLEANUP PLAN"
        title={pageTitle}
        description={pageDescription}
        actions={
          report && !scanInProgress ? (
            <div className="cleanup-legend-card">
              <span>
                <strong>
                  {formatCount(report.items.filter((item) => item.exists).length)}
                </strong>
                项扫描结果
              </span>
              <span className="cleanup-legend-divider" />
              <span>
                <strong>
                  {formatBytes(items.reduce((sum, item) => sum + item.bytes, 0))}
                </strong>
                涉及体积
              </span>
            </div>
          ) : undefined
        }
      />

      <WorkspaceTabs active="cleanup" />

      {scanInProgress ? (
        <ScanProgressPanel />
      ) : !report ? (
        <EmptyState
          icon={<DeleteOutlined />}
          title={
            scanStatus === 'failed'
              ? '上次扫描失败'
              : scanStatus === 'cancelled'
                ? '上次扫描已停止'
                : '还没有可展示的清理建议'
          }
          description={
            scanStatus === 'failed'
              ? '没有可展示的完整结果。请重新扫描一次。'
              : scanStatus === 'cancelled'
                ? '扫描已停止，还没有完整结果。请重新扫描一次。'
                : '先扫描一次 C 盘，DriveTidy 会按风险整理临时文件、缓存与系统项目。'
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
          {scanIncomplete ? (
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

      {lockedItems.length > 0 ? (
        <div className="admin-callout reveal">
          <span className="admin-callout-icon">
            <LockOutlined />
          </span>
          <div className="admin-callout-copy">
            <strong>有 {formatCount(lockedItems.length)} 项系统清理需要管理员权限</strong>
            <span>
              涉及 {formatBytes(lockedItems.reduce((sum, item) => sum + item.bytes, 0))}
              。标准权限下这些项目不会被勾选，也无法清理。
            </span>
          </div>
          {isDesktop ? <RelaunchButton size="small" /> : null}
        </div>
      ) : null}

      <div className="risk-groups">
        {groups.map((group, groupIndex) => {
          const groupBytes = group.items.reduce((sum, item) => sum + item.bytes, 0);
          const groupSelectable = group.items.filter(
            (item) =>
              item.cleanable &&
              item.exists &&
              (!item.requiresAdmin || isAdmin),
          );
          const selectedInGroup = group.items.filter((item) =>
            selectedRuleIds.includes(item.ruleId),
          ).length;

          return (
            <section
              className={`risk-group risk-group-${group.risk} reveal`}
              key={group.risk}
              style={{ animationDelay: `${groupIndex * 70}ms` }}
            >
              <div className="risk-group-head">
                <div className="risk-group-index">
                  0{groupIndex + 1}
                </div>
                <div className="risk-group-copy">
                  <div className="risk-group-title-line">
                    <h2>{RISK_META[group.risk].label}</h2>
                    <span className="risk-group-count">
                      {formatCount(group.items.length)} 项 · {formatBytes(groupBytes)}
                    </span>
                  </div>
                  <p>{RISK_META[group.risk].description}</p>
                </div>
                {groupSelectable.length > 0 ? (
                  <div className="risk-group-actions">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => selectRuleGroup(group.risk)}
                      disabled={busy || selectedInGroup === groupSelectable.length}
                      data-testid={`select-group-${group.risk}`}
                    >
                      全选本类
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => clearRuleGroup(group.risk)}
                      disabled={busy || selectedInGroup === 0}
                      data-testid={`clear-group-${group.risk}`}
                    >
                      取消本类
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="rule-list">
                {group.items.map((item) => {
                  const isChecked = selectedRuleIds.includes(item.ruleId);
                  const disabled =
                    busy ||
                    (item.requiresAdmin && !isAdmin) ||
                    !item.cleanable ||
                    !item.exists;

                  return (
                    <CleanupRow
                      key={item.ruleId}
                      item={item}
                      checked={isChecked}
                      disabled={disabled}
                      isAdmin={isAdmin}
                      onToggle={toggleRule}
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
              已选 {formatCount(selectedCleanableItems.length)} 项 · {formatCount(selectedFiles)} 个文件
            </span>
          </div>
          <div className="selection-dock-mode">
            <ModeControl value={mode} onChange={setMode} size="small" disabled={busy} />
          </div>
        </div>
        <div className="selection-dock-actions">
          <Button
            type="text"
            onClick={clearRuleSelection}
            disabled={selectedRuleIds.length === 0 || busy}
          >
            清空选择
          </Button>
          <Button
            type="primary"
            danger={mode === 'permanent'}
            icon={mode === 'permanent' ? <DeleteOutlined /> : <SafetyCertificateOutlined />}
            disabled={selectedRuleIds.length === 0 || busy}
            onClick={() => setConfirmOpen(true)}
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
        intro="以下内容来自本次扫描。你可以先回到列表调整选择，或在此切换清理方式。"
        items={confirmItems}
        mode={mode}
        onModeChange={setMode}
        requireAck={requireAck}
        processing={processing}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          void handleConfirm();
        }}
      />

      <CleanResultModal
        open={resultOpen}
        result={result}
        onClose={() => setResultOpen(false)}
      />
    </div>
  );
}
