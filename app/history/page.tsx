'use client';

import {
  ApartmentOutlined,
  DeleteOutlined,
  DownloadOutlined,
  HistoryOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { App, Button } from 'antd';
import { AppLink } from '../components/AppLink';
import { EmptyState } from '../components/EmptyState';
import { LoadingPanel } from '../components/LoadingPanel';
import { PageIntro } from '../components/PageIntro';
import { apiExportTextFile } from '../lib/api/cleaner';
import {
  formatBytes,
  formatCount,
  formatDateTime,
  getErrorMessage,
} from '../lib/format';
import { HISTORY_MODE_LABELS, HISTORY_SOURCE_LABELS } from '../lib/labels';
import { useCleanup } from '../lib/store/cleanup';

const PAGE_TITLE = '清理记录';

export default function HistoryPage() {
  const { modal, message } = App.useApp();
  const ready = useCleanup((state) => state.ready);
  const history = useCleanup((state) => state.history);
  const clearHistory = useCleanup((state) => state.clearHistory);

  if (!ready) {
    return (
      <div className="app-page">
        <PageIntro
          title={PAGE_TITLE}
        />
        <LoadingPanel />
      </div>
    );
  }

  const totalBytes = history.reduce((sum, entry) => sum + entry.bytes, 0);
  const totalItems = history.reduce((sum, entry) => sum + entry.itemCount, 0);
  const totalFailed = history.reduce((sum, entry) => sum + entry.failedCount, 0);
  const lastEntry = history[0];

  const handleClear = () => {
    modal.confirm({
      title: '清空本机清理记录？',
      content: '只会删除清理历史记录，不会影响磁盘上的文件，也不会恢复已经删除的内容。',
      okText: '清空记录',
      cancelText: '取消',
      okButtonProps: { danger: true },
      centered: true,
      onOk: async () => {
        try {
          await clearHistory();
          message.success('清理记录已清空。');
        } catch (error) {
          message.error(getErrorMessage(error));
          throw error;
        }
      },
    });
  };

  const handleExport = async () => {
    const header = ['时间', '来源', '方式', '释放/处理字节', '项目数', '跳过数', '项目'];
    const escape = (value: string | number) =>
      `"${String(value).replace(/"/g, '""')}"`;
    const rows = history.map((entry) =>
      [
        formatDateTime(entry.timestamp),
        HISTORY_SOURCE_LABELS[entry.source] ?? entry.source,
        HISTORY_MODE_LABELS[entry.mode] ?? entry.mode,
        entry.bytes,
        entry.itemCount,
        entry.failedCount,
        entry.titles.join('；'),
      ]
        .map(escape)
        .join(','),
    );
    const csv = `\ufeff${[header.map(escape).join(','), ...rows].join('\r\n')}\r\n`;
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate(),
    ).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(
      now.getMinutes(),
    ).padStart(2, '0')}`;
    try {
      const path = await apiExportTextFile(
        `PurgePop-清理记录-${stamp}.csv`,
        csv,
      );
      message.success(`已导出到：${path}`);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <div className="app-page history-page">
      <PageIntro
        title={PAGE_TITLE}
        description="清理记录只保存在本机，最多保留 100 条；清空记录不会影响磁盘文件。"
        actions={
          <>
            <Button
              icon={<DownloadOutlined />}
              disabled={history.length === 0}
              onClick={() => {
                void handleExport();
              }}
              data-testid="export-history"
            >
              导出 CSV
            </Button>
            <Button
              danger
              icon={<DeleteOutlined />}
              disabled={history.length === 0}
              onClick={handleClear}
              data-testid="clear-history"
            >
              清空记录
            </Button>
          </>
        }
      />

      <section className="history-stats reveal">
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <HistoryOutlined />
          </span>
          <div>
            <span>累计处理</span>
            <strong>{formatBytes(totalBytes)}</strong>
          </div>
        </div>
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <SafetyCertificateOutlined />
          </span>
          <div>
            <span>清理项目</span>
            <strong>{formatCount(totalItems)} 项</strong>
          </div>
        </div>
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <WarningOutlined />
          </span>
          <div>
            <span>自动跳过</span>
            <strong>{formatCount(totalFailed)} 个</strong>
          </div>
        </div>
        <div className="history-stat panel">
          <span className="history-stat-icon">
            <RobotOutlined />
          </span>
          <div>
            <span>最近一次</span>
            <strong>{lastEntry ? formatDateTime(lastEntry.timestamp) : '还没有记录'}</strong>
          </div>
        </div>
      </section>

      {history.length === 0 ? (
        <EmptyState
          icon={<HistoryOutlined />}
          title="还没有清理记录"
          action={
            <AppLink href="/cleanup" className="action-link action-link-primary">
              查看清理建议
            </AppLink>
          }
        />
      ) : (
        <div className="history-list" data-testid="history-list">
          {history.map((entry, index) => (
            <article
              className="history-entry panel reveal"
              key={entry.id}
              style={{ animationDelay: `${Math.min(index, 5) * 40}ms` }}
            >
              <div className="history-entry-rail">
                <span className="history-entry-dot" />
                {index < history.length - 1 ? <span className="history-entry-line" /> : null}
              </div>

              <div className="history-entry-main">
                <div className="history-entry-head">
                  <div className="history-entry-title-line">
                    <span className="history-entry-icon">
                      {entry.source === 'mixed' ? (
                        <ApartmentOutlined />
                      ) : entry.source === 'ai' ? (
                        <RobotOutlined />
                      ) : (
                        <DeleteOutlined />
                      )}
                    </span>
                    <strong>{HISTORY_SOURCE_LABELS[entry.source]}</strong>
                    <span className="history-mode-chip">
                      {HISTORY_MODE_LABELS[entry.mode]}
                    </span>
                    {entry.failedCount > 0 ? (
                      <span className="history-failed">
                        <WarningOutlined /> 跳过 {formatCount(entry.failedCount)}
                      </span>
                    ) : null}
                  </div>
                  <strong className="history-entry-bytes">{formatBytes(entry.bytes)}</strong>
                </div>

                <div className="history-entry-meta">
                  <span>{formatDateTime(entry.timestamp)}</span>
                  <span className="meta-dot" />
                  <span>{formatCount(entry.itemCount)} 个项目</span>
                </div>

                {entry.titles.length > 0 ? (
                  <div className="history-entry-titles">
                    {entry.titles.slice(0, 6).map((title, titleIndex) => (
                      <span key={`${title}-${titleIndex}`}>{title}</span>
                    ))}
                    {entry.titles.length > 6 ? (
                      <span className="history-title-more">等 {entry.titles.length} 项</span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

    </div>
  );
}
